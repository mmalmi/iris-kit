import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fromHex, generateIdentity, toHex } from '@fips/core'
import {
  CALL_CODEC,
  CALL_PORT,
  CallAdaptation,
  CallForwarder,
  CallMediaReceiver,
  CallOpus,
  CallTopology,
  CallV4Receiver,
  FLAG_ENCRYPTED,
  FLAG_KEYFRAME,
  LAYER_PROFILES,
  OriginCommitSigner,
  OriginCommitVerifier,
  SenderKeyRing,
  TRACK_AUDIO,
  TRACK_VIDEO_HIGH,
  TRACK_VIDEO_LOW,
  aggregatePublisherDemand,
  buildCallV4Aad,
  callAudioWorklet,
  callEncoding,
  callVideoSize,
  computeRoomTag,
  computeViewportSubscriptions,
  encodeCallControl,
  encodeCallMedia,
  encodeCallV4,
  isDtxPacket,
  layerVideoGeometry,
  openCallV4Frame,
  parseCallControl,
  peekCallV4Header,
  sealCallV4Frame,
  senderTagFromPeer,
  unwrapSenderKey,
  wrapSenderKey,
} from './dist/index.js'

test('IC03 control parsing, fragmentation, reassembly, and NACK missing chunks', () => {
  const callId = '0123456789abcdef0123456789abcdef'
  assert.equal(CALL_PORT, 39511)
  assert.equal(CALL_CODEC, 'opus-h264-v3')
  const ctrl = parseCallControl(encodeCallControl({ v: 3, type: 'offer', call_id: callId, video: true, codec: CALL_CODEC }))
  assert.equal(ctrl?.type, 'offer')
  assert.equal(ctrl?.video, true)

  const payload = new Uint8Array(2500)
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 13) & 0xff
  const packets = encodeCallMedia(callId, { kind: 2, seq: 7, timestamp: 123456, key: true, bytes: payload })
  assert.equal(packets.length, 3)

  const rx = new CallMediaReceiver()
  assert.equal(rx.receive(callId, packets[0], 100), null)
  assert.equal(rx.receive(callId, packets[2], 105), null)
  const nacks = rx.missing(160)
  assert.deepEqual(nacks, [{ frame_seq: 7, missing: [1] }])
  const assembled = rx.receive(callId, packets[1], 170)
  assert.ok(assembled)
  assert.equal(assembled.seq, 7)
  assert.deepEqual(assembled.bytes, payload)
})

test('IC04 conformance vectors match cross-language Rust/TS specification', () => {
  const vectors = JSON.parse(readFileSync(new URL('./test-vectors.json', import.meta.url), 'utf8'))
  const roomTag = computeRoomTag(vectors.roomId)
  assert.equal(toHex(roomTag), vectors.roomTagHex)
  assert.equal(senderTagFromPeer(vectors.alicePeerHex), vectors.aliceSenderTag)

  const header = {
    roomTag,
    senderTag: vectors.header.senderTag,
    trackId: vectors.header.trackId,
    flags: vectors.header.flags,
    keyEpoch: vectors.header.keyEpoch,
    seq: vectors.header.seq,
    timestampUs: vectors.header.timestampUs,
  }
  assert.equal(toHex(buildCallV4Aad(header)), vectors.aadHex)

  const mediaKey = fromHex(vectors.mediaKeyHex)
  const plaintext = fromHex(vectors.plaintextHex)
  const ciphertext = sealCallV4Frame(mediaKey, header, plaintext)
  assert.equal(toHex(ciphertext), vectors.ciphertextHex)

  const packets = encodeCallV4({ ...header, payload: ciphertext })
  assert.deepEqual(packets.map(toHex), vectors.packetsHex)

  // Verify directional ECDH sender-key wrap/unwrap vectors (Alice -> Bob / Carol).
  const aliceSecret = fromHex(vectors.aliceSecretHex)
  const bobSecret = fromHex(vectors.bobSecretHex)
  const carolSecret = fromHex(vectors.carolSecretHex)
  const senderSecret = fromHex(vectors.senderSecretHex)
  assert.equal(wrapSenderKey(aliceSecret, vectors.bobPeerHex, roomTag, vectors.epoch, senderSecret), vectors.wrappedForBobHex)
  assert.equal(wrapSenderKey(aliceSecret, vectors.carolPeerHex, roomTag, vectors.epoch, senderSecret), vectors.wrappedForCarolHex)
  assert.deepEqual(unwrapSenderKey(bobSecret, vectors.alicePeerHex, roomTag, vectors.epoch, vectors.wrappedForBobHex), senderSecret)
  assert.deepEqual(unwrapSenderKey(carolSecret, vectors.alicePeerHex, roomTag, vectors.epoch, vectors.wrappedForCarolHex), senderSecret)
  // Reflected direction and wrong recipient must fail.
  assert.equal(unwrapSenderKey(aliceSecret, vectors.bobPeerHex, roomTag, vectors.epoch, vectors.wrappedForBobHex), null)
  assert.equal(unwrapSenderKey(carolSecret, vectors.alicePeerHex, roomTag, vectors.epoch, vectors.wrappedForBobHex), null)

  // Verify BIP-340 origin commitment vector.
  const verifier = new OriginCommitVerifier(roomTag)
  verifier.registerSender(vectors.aliceSenderTag, fromHex(vectors.aliceXOnlyHex))
  verifier.observeFrame(header, ciphertext, vectors.alicePeerHex)
  const verified = verifier.verifyCommit(vectors.originCommit)
  assert.equal(verified.ok, true)
  assert.equal(verified.verified, 1)
  assert.equal(verified.forged, 0)

  // Verify HRW topology vectors.
  const topo = new CallTopology(vectors.alicePeerHex)
  for (const peer of vectors.topology.peers) topo.updateCapability(peer)
  assert.deepEqual(topo.eligibleHelpers(), vectors.topology.eligibleHelpers)
  assert.deepEqual(topo.routeForSender(vectors.alicePeerHex, vectors.aliceSenderTag), vectors.topology.routeAlice)

  const rx = new CallV4Receiver(roomTag, true)
  let reassembled = null
  for (const pkt of packets) reassembled = rx.receive(pkt, 1000)
  assert.ok(reassembled)
  const opened = openCallV4Frame(mediaKey, reassembled, reassembled.payload)
  assert.ok(opened)
  assert.equal(toHex(opened), vectors.plaintextHex)
  assert.equal(rx.acceptVerified(reassembled, 1000), true)
  // Replay must be rejected after verified commit.
  assert.equal(rx.acceptVerified(reassembled, 1001), false)
})

test('IC04 directional ECDH sender key wrap rejects reflected direction and verifies origin commits', async () => {
  const alice = await generateIdentity()
  const bob = await generateIdentity()
  const alicePeer = toHex(alice.publicKey)
  const bobPeer = toHex(bob.publicKey)
  const roomTag = computeRoomTag('iris-calls-pkg-room')

  const ring = new SenderKeyRing(roomTag)
  const { epoch, secret } = ring.rotateLocalEpoch()
  const wrapped = wrapSenderKey(alice.secretKey, bobPeer, roomTag, epoch, secret)

  // Intended recipient unwraps successfully.
  const unwrapped = unwrapSenderKey(bob.secretKey, alicePeer, roomTag, epoch, wrapped)
  assert.ok(unwrapped)
  assert.deepEqual(unwrapped, secret)

  // Directional binding: Alice cannot unwrap her own ciphertext as if sent by Bob.
  assert.equal(unwrapSenderKey(alice.secretKey, bobPeer, roomTag, epoch, wrapped), null)

  // Origin commitments verify genuine SFrame ciphertext and detect forgery.
  const tag = senderTagFromPeer(alicePeer)
  const signer = new OriginCommitSigner(alice, roomTag, tag)
  const verifier = new OriginCommitVerifier(roomTag)
  verifier.registerSender(tag, alice.publicKey.slice(1))

  const header = { roomTag, senderTag: tag, trackId: TRACK_VIDEO_HIGH, flags: FLAG_KEYFRAME | FLAG_ENCRYPTED, keyEpoch: epoch, seq: 1, timestampUs: 33333 }
  const ct = sealCallV4Frame(ring.localMediaKey(), header, new Uint8Array([0, 0, 0, 1, 0x65, 9]))
  signer.record(header, ct)
  verifier.observeFrame(header, ct, alicePeer)
  const commit = signer.flush()
  assert.ok(commit)
  const verified = verifier.verifyCommit(commit)
  assert.equal(verified.ok, true)
  assert.equal(verified.verified, 1)
  assert.equal(verified.forged, 0)

  // Reordered or dropped earlier origin commits must not cause false forgery alerts.
  const h2 = { ...header, seq: 2, timestampUs: 66666 }
  const h3 = { ...header, seq: 3, timestampUs: 99999 }
  const ct2 = sealCallV4Frame(ring.localMediaKey(), h2, new Uint8Array([0, 0, 0, 1, 0x41, 2]))
  const ct3 = sealCallV4Frame(ring.localMediaKey(), h3, new Uint8Array([0, 0, 0, 1, 0x41, 3]))
  signer.record(h2, ct2)
  const commit2 = signer.flush()
  signer.record(h3, ct3)
  const commit3 = signer.flush()
  verifier.observeFrame(h2, ct2, alicePeer)
  verifier.observeFrame(h3, ct3, alicePeer)
  // Deliver commit3 before commit2 (out-of-order unreliable datagrams).
  const v3 = verifier.verifyCommit(commit3)
  assert.deepEqual(v3, { ok: true, verified: 1, forged: 0 })
  const v2 = verifier.verifyCommit(commit2)
  assert.deepEqual(v2, { ok: true, verified: 1, forged: 0 })

  // Uncommitted frame injected strictly inside a signed batch span is flagged with exact ingress peer.
  const h10 = { ...header, seq: 10, timestampUs: 100000 }
  const h11Fake = { ...header, seq: 11, timestampUs: 110000 }
  const h12 = { ...header, seq: 12, timestampUs: 120000 }
  const ct10 = sealCallV4Frame(ring.localMediaKey(), h10, new Uint8Array([0, 0, 0, 1, 0x41, 10]))
  const ct11Fake = sealCallV4Frame(ring.localMediaKey(), h11Fake, new Uint8Array([0, 0, 0, 1, 0x41, 99]))
  const ct12 = sealCallV4Frame(ring.localMediaKey(), h12, new Uint8Array([0, 0, 0, 1, 0x41, 12]))
  signer.record(h10, ct10)
  signer.record(h12, ct12)
  verifier.observeFrame(h10, ct10, alicePeer)
  verifier.observeFrame(h11Fake, ct11Fake, bobPeer)
  verifier.observeFrame(h12, ct12, alicePeer)
  const forgedRes = verifier.verifyCommit(signer.flush())
  assert.equal(forgedRes.ok, false)
  assert.equal(forgedRes.verified, 2)
  assert.equal(forgedRes.forged, 1)
  assert.deepEqual(forgedRes.forgedPeers, [bobPeer])
})

test('IC04 blind forwarder, HRW topology, viewport subscriptions, adaptation, and quality', async () => {
  const roomTag = computeRoomTag('forwarder-room')
  const senderPeer = '02' + 'aa'.repeat(32)
  const subPeer = '02' + 'bb'.repeat(32)
  const senderTag = senderTagFromPeer(senderPeer)
  const forwarded = []
  const fwd = new CallForwarder({
    roomTag,
    sendDatagram: async (peer, pkt) => {
      forwarded.push({ peer, len: pkt.length })
    },
  })
  fwd.setSubscriptions(subPeer, [{ senderTag, tracks: [TRACK_AUDIO, TRACK_VIDEO_LOW] }])
  const pkts = encodeCallV4({
    roomTag,
    senderTag,
    trackId: TRACK_VIDEO_LOW,
    flags: FLAG_ENCRYPTED | FLAG_KEYFRAME,
    keyEpoch: 1,
    seq: 42,
    timestampUs: 1000,
    payload: new Uint8Array(64),
  })
  assert.equal(peekCallV4Header(pkts[0])?.seq, 42)
  assert.equal(await fwd.ingestDatagram(senderPeer, pkts[0], 1000), 1)
  assert.equal(forwarded.length, 1)
  assert.equal(forwarded[0].peer, subPeer)

  const subs = computeViewportSubscriptions({
    peers: [
      { peer: senderPeer, videoEnabled: true, screenSharing: false },
      { peer: subPeer, videoEnabled: true, screenSharing: false },
    ],
    focusedPeer: senderPeer,
    maxVideoDecoders: 4,
  })
  const demand = aggregatePublisherDemand(subs)
  assert.equal(demand.wantHigh, true)

  const adapt = new CallAdaptation(2_000_000, 0, 150_000)
  adapt.sentFrame(10)
  adapt.feedback({ feedback_seq: 1, video_seq: 10, received_frames: 1, received_bytes: 5000, interval_ms: 1000 }, 1000)
  assert.ok(adapt.target > 1_200_000)
  assert.equal(callEncoding({ quality: 'auto' }).maxBitrate, 2_000_000)
  assert.ok(callVideoSize({ quality: 'auto' }, { width: 1280, height: 720 }, 1_500_000).width <= 1280)
  assert.equal(LAYER_PROFILES.low.maxWidth, 480)
  assert.equal(layerVideoGeometry('high', { width: 1280, height: 720 }, 1_200_000).width, 1280)
  assert.ok(callAudioWorklet.includes("registerProcessor('iris-call-audio'") && callAudioWorklet.includes('event.data.stop'))
  // Exercise worklet timing across non-128 quantum sizes.
  let Proc
  globalThis.currentTime = 0
  globalThis.sampleRate = 48000
  new Function('AudioWorkletProcessor', 'registerProcessor', callAudioWorklet)(
    class {
      port = { onmessage: null, postMessage: m => this._msgs.push(m) }
      _msgs = []
    },
    (_name, cls) => { Proc = cls },
  )
  const proc = new Proc()
  proc.port.onmessage({ data: { active: true } })
  for (const len of [128, 2048, 704]) {
    const out = new Float32Array(len)
    proc.process([[new Float32Array(len)]], [[out]])
    globalThis.currentTime += len / 48000
    proc.port.onmessage({ data: { played: true, captured: true } })
  }
  const playouts = proc._msgs.filter(m => m.playout !== undefined)
  assert.equal(playouts.length, 3)
  assert.ok(Math.abs(playouts[0].playout - 0.02) < 1e-6)
  delete globalThis.currentTime
  delete globalThis.sampleRate
})

test('CallOpus encodes, decodes, and detects DTX stubs using pinned libopus WASM', async () => {
  const opus = await CallOpus.open()
  try {
    const pcm = new Float32Array(960)
    for (let i = 0; i < 960; i++) pcm[i] = Math.sin((i * 2 * Math.PI * 440) / 48000) * 0.25
    const encoded = opus.encode(pcm)
    assert.ok(encoded.length > 2 && encoded.length <= 1275)
    assert.equal(isDtxPacket(encoded), false)
    assert.equal(isDtxPacket(new Uint8Array([0xf8])), true)
    const decoded = opus.decode(encoded)
    assert.ok(decoded && decoded.length === 960)
  } finally {
    opus.close()
  }
})
