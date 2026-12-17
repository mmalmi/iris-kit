import test from 'node:test';
import assert from 'node:assert/strict';
import { HashTree, MemoryStore } from '@hashtree/core';
import {
  buildLiveActivityTemplate,
  canPublishLiveGateway,
  createPlaybackBlockCache,
  extractLiveUuidFromTreeName,
  finishWebmDuration,
  indexedMp4,
  isLiveUuid,
  joinAtTime,
  LIVE_ACTIVITY_KIND,
  liveGatewayUrls,
  LiveRecordingFile,
  liveTreeName,
  liveVideoSnapshot,
  LiveVideoIndex,
  lowVideoSnapshot,
  normalizePublicRelayHints,
  readEbmlHeader,
  reserveWebmDuration,
  resolveLiveGatewayOrigin,
  selectLiveHlsMimeType,
  selectLiveSourceMimeTypes,
} from '../dist/index.js';

function ebml(idBytes, payload) {
  const size = payload.length;
  assert.ok(size < 127);
  return Uint8Array.of(...idBytes, 0x80 | size, ...payload);
}

function concat(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function makeStreamingWebm() {
  const header = ebml([0x1a, 0x45, 0xdf, 0xa3], ebml([0x42, 0x82], new TextEncoder().encode('webm')));
  const info = ebml([0x15, 0x49, 0xa9, 0x66], ebml([0x2a, 0xd7, 0xb1], Uint8Array.of(0x0f, 0x42, 0x40)));
  const trackEntry = ebml([0xae], concat(ebml([0xd7], Uint8Array.of(1)), ebml([0x83], Uint8Array.of(1))));
  const tracks = ebml([0x16, 0x54, 0xae, 0x6b], trackEntry);
  const cluster1 = concat(
    Uint8Array.of(0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff),
    ebml([0xe7], Uint8Array.of(0)),
    ebml([0xa3], Uint8Array.of(0x81, 0x00, 0x00, 0x80, 0xaa, 0xbb)),
  );
  const cluster2 = concat(
    Uint8Array.of(0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff),
    ebml([0xe7], Uint8Array.of(0x0f, 0xa0)), // 4000ms
    ebml([0xa3], Uint8Array.of(0x81, 0x00, 0x00, 0x80, 0xcc, 0xdd)),
  );
  const segment = concat(
    Uint8Array.of(0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff),
    info,
    tracks,
    cluster1,
    cluster2,
  );
  return concat(header, segment);
}

test('EBML header, WebM duration reservation and finalization preserve payload offsets', async () => {
  const original = makeStreamingWebm();
  const ebmlHead = readEbmlHeader(original, 0);
  assert.equal(ebmlHead?.id, 0x1a45dfa3);

  const reserved = reserveWebmDuration(original);
  assert.ok(reserved.duration);
  assert.equal(reserved.bytes.length, original.length + 11);

  const store = new MemoryStore();
  const tree = new HashTree({ store });
  const file = new LiveRecordingFile(tree);
  await file.append(reserved.bytes);
  const liveCid = await file.checkpoint();
  assert.ok(liveCid);

  const archivedCid = await finishWebmDuration(tree, liveCid, reserved.duration, 12_345);
  const archivedBytes = await tree.readFile(archivedCid);
  assert.ok(archivedBytes);
  assert.equal(archivedBytes.length, reserved.bytes.length);
  const durationField = readEbmlHeader(archivedBytes, reserved.duration.offset);
  assert.equal(durationField?.id, 0x4489);
  assert.equal(durationField?.size, 8);
  const view = new DataView(archivedBytes.buffer, archivedBytes.byteOffset + durationField.payload, 8);
  assert.equal(Math.round(view.getFloat64(0)), 12_345);
});

test('LiveVideoIndex tracks WebM keyframes, DVR index and join points', () => {
  const webm = makeStreamingWebm();
  const index = new LiveVideoIndex('video/webm;codecs=vp8');
  index.observe(webm.subarray(0, 20));
  index.observe(webm.subarray(20));
  const dvr = index.dvr;
  assert.ok(dvr);
  assert.equal(dvr.points.length, 2);
  assert.equal(dvr.points[0][0], 0);
  assert.equal(dvr.points[1][0], 4000);
  assert.equal(dvr.edgeMs, 4000);
  assert.ok(dvr.initBytes > 0);
  const join = joinAtTime(dvr, 4.5);
  assert.equal(join.mediaOffset, dvr.points[1][1]);
});

test('LiveRecordingFile seals append-only checkpoints with exact byte readback', async () => {
  const store = new MemoryStore();
  const tree = new HashTree({ store });
  const writer = new LiveRecordingFile(tree);
  const part1 = new Uint8Array(150_000).fill(7);
  const part2 = new Uint8Array(90_000).fill(9);
  await writer.append(part1);
  const cid1 = await writer.checkpoint();
  assert.ok(cid1);
  assert.equal(writer.stats.totalSize, part1.length);

  await writer.append(part2);
  const cid2 = await writer.checkpoint();
  assert.ok(cid2);
  assert.equal(writer.stats.totalSize, part1.length + part2.length);

  const read = await tree.readFile(cid2);
  assert.ok(read);
  assert.equal(read.length, part1.length + part2.length);
  assert.equal(read[0], 7);
  assert.equal(read[part1.length], 9);
});

test('liveVideoSnapshot, lowVideoSnapshot and playback block cache', async () => {
  const store = new MemoryStore();
  const tree = new HashTree({ store });
  const { cid, size } = await tree.putFile(new Uint8Array(1024).fill(1));
  const dvr = { initBytes: 100, edgeMs: 5000, points: [[0, 100], [4000, 600]] };
  const source = liveVideoSnapshot({
    cid,
    size,
    meta: {
      createdAt: 1700000000,
      duration: 5,
      stream: {
        id: 'stream-1',
        variant: 'source',
        bitrate: 1_500_000,
        mimeType: 'video/mp4;codecs=avc1.42E01E',
        live: true,
        checkpointAt: 1700000005000,
        join: { initBytes: 100, mediaOffset: 600 },
        dvr,
      },
    },
  });
  assert.ok(source);
  assert.equal(indexedMp4(source), true);
  assert.equal(source.join?.mediaOffset, 600);

  const low = lowVideoSnapshot(source, [{
    cid,
    size,
    meta: {
      stream: {
        id: 'stream-1',
        variant: 'low',
        mimeType: 'video/webm;codecs=vp8',
        live: true,
        checkpointAt: 1700000005000,
      },
    },
  }]);
  assert.equal(low?.variant, 'low');

  let reads = 0;
  const countingStore = {
    async get(hash) { reads++; return store.get(hash); },
    put: (hash, data) => store.put(hash, data),
    has: hash => store.has(hash),
    delete: hash => store.delete(hash),
  };
  const cached = createPlaybackBlockCache(countingStore, 1024 * 1024);
  const first = await cached.get(cid.hash);
  const second = await cached.get(cid.hash);
  assert.ok(first && second);
  assert.equal(reads, 1);
});

test('gateway config and NIP-53 live activity templates are domain-neutral', () => {
  const id = '12345678-1234-4234-8234-123456789abc';
  const pubkey = 'a'.repeat(64);
  assert.equal(isLiveUuid(id), true);
  assert.equal(liveTreeName(id), `videos/live-${id}`);
  assert.equal(extractLiveUuidFromTreeName(`videos/live-${id}`), id);
  assert.equal(extractLiveUuidFromTreeName('videos/other'), null);

  assert.equal(
    canPublishLiveGateway(['wss://relay.damus.io'], [{ url: 'https://upload.iris.to/', write: true }]),
    true,
  );
  assert.equal(
    canPublishLiveGateway(['ws://127.0.0.1:8080'], [{ url: 'https://upload.iris.to/', write: true }]),
    false,
  );
  assert.equal(
    resolveLiveGatewayOrigin(['wss://temp.iris.to'], [{ url: 'https://upload.iris.to', write: true }], 'https://games.iris.to/'),
    'https://games.iris.to',
  );
  assert.deepEqual(liveGatewayUrls('https://games.iris.to/', pubkey, id), {
    streaming: `https://games.iris.to/live/${pubkey}/${id}/index.m3u8`,
    recording: `https://games.iris.to/live/${pubkey}/${id}/recording.m3u8`,
    media: `https://games.iris.to/live/${pubkey}/${id}/media.mp4`,
  });

  assert.deepEqual(
    normalizePublicRelayHints(['ws://127.0.0.1:7777', 'wss://relay.damus.io', 'wss://temp.iris.to', 'wss://relay.damus.io']),
    ['wss://relay.damus.io/', 'wss://temp.iris.to/'],
  );

  const liveTemplate = buildLiveActivityTemplate({
    id,
    pubkey,
    title: 'Playing Doom',
    summary: 'Watch on games.iris.to',
    watchUrl: `https://games.iris.to/#watch=${pubkey}.${id}`,
    startedAtMs: 1_700_000_000_000,
    createdAtSec: 1_700_000_005,
    relayHints: ['wss://temp.iris.to/'],
    gatewayOrigin: 'https://games.iris.to',
    hashtags: ['gaming', 'iris-games'],
    client: 'iris-games',
  });
  assert.equal(liveTemplate.kind, LIVE_ACTIVITY_KIND);
  assert.ok(liveTemplate.tags.some(t => t[0] === 'status' && t[1] === 'live'));
  assert.ok(liveTemplate.tags.some(t => t[0] === 'streaming' && t[1] === `https://games.iris.to/live/${pubkey}/${id}/index.m3u8`));
  assert.ok(!liveTemplate.tags.some(t => t[0] === 'recording'));

  const endedNoReplay = buildLiveActivityTemplate({
    id,
    pubkey,
    title: 'Playing Doom',
    watchUrl: `https://games.iris.to/#watch=${pubkey}.${id}`,
    startedAtMs: 1_700_000_000_000,
    endedAtMs: 1_700_000_600_000,
    createdAtSec: 1_700_000_601,
    gatewayOrigin: 'https://games.iris.to',
    includeRecording: false,
  });
  assert.ok(endedNoReplay.tags.some(t => t[0] === 'status' && t[1] === 'ended'));
  assert.ok(!endedNoReplay.tags.some(t => t[0] === 'streaming'));
  assert.ok(!endedNoReplay.tags.some(t => t[0] === 'recording'));

  const endedWithReplay = buildLiveActivityTemplate({
    id,
    pubkey,
    title: 'Playing Doom',
    watchUrl: `https://games.iris.to/#watch=${pubkey}.${id}`,
    startedAtMs: 1_700_000_000_000,
    endedAtMs: 1_700_000_600_000,
    createdAtSec: 1_700_000_601,
    gatewayOrigin: 'https://games.iris.to',
    includeRecording: true,
  });
  assert.ok(endedWithReplay.tags.some(t => t[0] === 'recording' && t[1] === `https://games.iris.to/live/${pubkey}/${id}/recording.m3u8`));

  assert.ok(selectLiveSourceMimeTypes(true, true).includes('video/webm;codecs=vp8,opus'));
  assert.equal(selectLiveHlsMimeType(true, mime => mime === 'video/mp4'), 'video/mp4');
});
