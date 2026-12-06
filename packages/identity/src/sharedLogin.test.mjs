import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, verifyEvent } from 'nostr-tools';
import {
  DEFAULT_SHARED_LOGIN_ORIGIN,
  SHARED_LOGIN_PROTOCOL,
  SharedLoginError,
  SharedLoginUnavailableError,
  applySharedLoginFlag,
  createSharedLoginBridgeHost,
  createSharedLoginClient,
  createSharedLoginVault,
  getSharedLoginBackupUrl,
  isSharedLoginEnabled,
  parseSharedLoginParam,
  readSharedLoginSelection,
  stripSharedLoginParamFromUrl,
  verifySharedLoginSignedEvent,
  writeSharedLoginSelection,
} from './sharedLogin.ts';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

function createMemoryVault() {
  let entries = [];
  return createSharedLoginVault({
    async readAll() {
      return structuredClone(entries);
    },
    async writeAll(next) {
      entries = structuredClone(next);
    },
  });
}

function createMockWindowPair({ appOrigin, signerOrigin, allowedOrigins, vault, storeBackend, tamperResponse }) {
  const appListeners = new Set();
  const bridgeListeners = new Set();
  const postedToBridge = [];
  const postedToApp = [];

  const appWindow = {
    addEventListener(type, listener) {
      if (type === 'message') appListeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'message') appListeners.delete(listener);
    },
    postMessage(data, targetOrigin, transfer) {
      postedToApp.push({ data, targetOrigin, transfer });
      if (targetOrigin !== appOrigin && targetOrigin !== '*') return;
      const delivered = tamperResponse ? tamperResponse(structuredClone(data)) : structuredClone(data);
      queueMicrotask(() => {
        for (const listener of [...appListeners]) {
          listener({ origin: signerOrigin, source: iframeWindow, data: delivered });
        }
      });
    },
  };

  const iframeWindow = {
    parent: appWindow,
    addEventListener(type, listener) {
      if (type === 'message') bridgeListeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'message') bridgeListeners.delete(listener);
    },
    postMessage(data, targetOrigin, transfer) {
      postedToBridge.push({ data, targetOrigin, transfer });
      if (targetOrigin !== signerOrigin && targetOrigin !== '*') return;
      queueMicrotask(() => {
        for (const listener of [...bridgeListeners]) {
          listener({ origin: appOrigin, source: appWindow, data: structuredClone(data) });
        }
      });
    },
  };

  const host = createSharedLoginBridgeHost({
    vault,
    storeBackend,
    allowedOrigins,
    win: iframeWindow,
  });
  const stopHost = host.start();

  const appendedFrames = [];
  const doc = {
    body: {
      appendChild(frame) {
        appendedFrames.push(frame);
        queueMicrotask(() => frame.onload?.());
      },
    },
    documentElement: null,
    createElement(tag) {
      assert.equal(tag, 'iframe');
      return {
        src: '',
        tabIndex: 0,
        title: '',
        style: {},
        attrs: {},
        contentWindow: iframeWindow,
        onload: null,
        onerror: null,
        setAttribute(k, v) { this.attrs[k] = v; },
        remove() { this.removed = true; },
      };
    },
  };

  return {
    appWindow,
    iframeWindow,
    doc,
    host,
    stopHost,
    appendedFrames,
    postedToBridge,
    postedToApp,
  };
}

test('enabled by default on allowed *.iris.to origins, off on non-allowed origins, persists opt-out/opt-in, and preserves URLs', () => {
  const storage = createMemoryStorage();
  // Allowed *.iris.to origins default ON with no query flag
  assert.equal(isSharedLoginEnabled(storage, { origin: 'https://social.iris.to' }), true);
  assert.equal(isSharedLoginEnabled(storage, { origin: 'https://chat.iris.to' }), true);
  assert.equal(isSharedLoginEnabled(storage, { origin: 'https://video.iris.to' }), true);
  // Non-allowed origins (localhost / htree / unknown) default OFF unless opted in
  assert.equal(isSharedLoginEnabled(storage, { origin: 'http://127.0.0.1:4173' }), false);
  assert.equal(isSharedLoginEnabled(storage), false);

  // Explicit opt-out on an allowed origin persists '0' across reloads
  let replacedOff = null;
  const disabled = applySharedLoginFlag({
    href: 'https://social.iris.to/npub1abc?tab=replies&irisLogin=0#section',
    storage,
    replaceUrl: (next) => { replacedOff = next; },
  });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.flagFromUrl, false);
  assert.equal(isSharedLoginEnabled(storage, { origin: 'https://social.iris.to' }), false);
  assert.equal(replacedOff, '/npub1abc?tab=replies#section');

  // Reload without query param keeps opt-out remembered even on an allowed origin
  const reloadedOff = applySharedLoginFlag({
    href: 'https://social.iris.to/npub1abc?tab=replies#section',
    storage,
  });
  assert.equal(reloadedOff.enabled, false);
  assert.equal(reloadedOff.flagFromUrl, null);

  // Explicit opt-in re-enables and preserves deep links, other query params, and hash routes
  let replaced = null;
  const enabled = applySharedLoginFlag({
    href: 'https://video.iris.to/watch?foo=bar&irisLogin=1&baz=2#/npub1abc/my-video?t=42',
    storage,
    replaceUrl: (next) => { replaced = next; },
  });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.flagFromUrl, true);
  assert.equal(isSharedLoginEnabled(storage, { origin: 'https://video.iris.to' }), true);
  assert.equal(replaced, '/watch?foo=bar&baz=2#/npub1abc/my-video?t=42');

  // Reload without query param keeps opt-in remembered.
  const reloaded = applySharedLoginFlag({
    href: 'https://video.iris.to/watch?foo=bar&baz=2#/npub1abc/my-video?t=42',
    storage,
  });
  assert.equal(reloaded.enabled, true);
  assert.equal(reloaded.flagFromUrl, null);

  // Also supports hash query parameter form.
  assert.equal(parseSharedLoginParam('https://video.iris.to/#/users?foo=1&irisLogin=1'), true);
  assert.equal(stripSharedLoginParamFromUrl('https://video.iris.to/#/users?foo=1&irisLogin=1'), '/#/users?foo=1');
  assert.equal(
    getSharedLoginBackupUrl('npub1example'),
    `${DEFAULT_SHARED_LOGIN_ORIGIN}/#backup=npub1example`,
  );
});

test('selection storage round-trips shared, local, and signed_out choices cleanly', () => {
  const storage = createMemoryStorage();
  const pubkey = 'a'.repeat(64);
  assert.equal(readSharedLoginSelection(storage), null);

  writeSharedLoginSelection({ kind: 'shared', pubkey, name: 'Alice' }, storage);
  assert.deepEqual(readSharedLoginSelection(storage), { kind: 'shared', pubkey, name: 'Alice' });

  writeSharedLoginSelection({ kind: 'local', pubkey }, storage);
  assert.deepEqual(readSharedLoginSelection(storage), { kind: 'local', pubkey });

  writeSharedLoginSelection({ kind: 'signed_out' }, storage);
  assert.deepEqual(readSharedLoginSelection(storage), { kind: 'signed_out' });
});

test('bridge enforces exact origin and sending window in both directions, keeps nsec at signer, and supports idempotent signup retry', async (t) => {
  const vault = createMemoryVault();
  const pair = createMockWindowPair({
    appOrigin: 'https://video.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
  });
  t.after(() => pair.stopHost());

  const client = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: pair.appWindow,
    doc: pair.doc,
  });
  t.after(() => client.destroy());

  // Fresh vault starts empty.
  assert.deepEqual(await client.listAccounts(), []);

  // Create Alice with signupRequestId; interrupted retry with same id returns exact same identity.
  const alice1 = await client.createAccount({ name: 'Alice', signupRequestId: 'signup-123' });
  const alice2 = await client.createAccount({ name: 'Alice', signupRequestId: 'signup-123' });
  assert.equal(alice1.pubkey, alice2.pubkey);
  assert.equal(alice1.npub, nip19.npubEncode(alice1.pubkey));
  assert.equal(alice1.name, 'Alice');
  assert.equal('nsec' in alice1, false);

  // Verify no postMessage response ever leaks nsec.
  for (const posted of pair.postedToApp) {
    assert.equal(JSON.stringify(posted.data).includes('nsec1'), false);
    assert.equal(posted.targetOrigin, 'https://login.iris.to' === posted.targetOrigin ? 'BAD' : 'https://video.iris.to');
  }

  // NIP-07-shaped signer binds getPublicKey() and signEvent() to Alice and verifies signature.
  const nip07 = client.createNip07Signer(alice1.pubkey);
  assert.equal(await nip07.getPublicKey(), alice1.pubkey);
  const draft = {
    kind: 1,
    content: 'Hello from Alice via shared login',
    created_at: 1_700_000_000,
    tags: [['t', 'pilot']],
  };
  const signed = await nip07.signEvent(draft);
  assert.equal(signed.pubkey, alice1.pubkey);
  assert.equal(verifyEvent(signed), true);
  assert.equal(signed.content, draft.content);

  // EventSigner wrapper also works identically, including NIP-44 encrypt/decrypt.
  const eventSigner = client.createEventSigner(alice1.pubkey);
  const signed2 = await eventSigner.signEvent(draft);
  assert.equal(signed2.pubkey, alice1.pubkey);
  assert.equal(verifyEvent(signed2), true);

  const bob = await client.createAccount({ name: 'Bob' });
  const ciphertext = await nip07.nip44.encrypt(bob.pubkey, 'secret hello via shared login');
  assert.notEqual(ciphertext, 'secret hello via shared login');
  const decryptedByBob = await client.nip44Decrypt(bob.pubkey, alice1.pubkey, ciphertext);
  assert.equal(decryptedByBob, 'secret hello via shared login');
  const selfCiphertext = await eventSigner.nip44Encrypt(alice1.pubkey, 'self-note');
  assert.equal(await eventSigner.nip44Decrypt(alice1.pubkey, selfCiphertext), 'self-note');

  // Unlisted origin is ignored by the bridge host even if it sends valid protocol messages.
  const rogueReplies = [];
  pair.host.onMessage({
    origin: 'https://evil.iris.to',
    source: pair.appWindow,
    data: { protocol: SHARED_LOGIN_PROTOCOL, id: 'rogue-1', method: 'listAccounts' },
  });
  // Wrong source window (not parent) from an allowed origin is also ignored.
  pair.host.onMessage({
    origin: 'https://social.iris.to',
    source: { postMessage: (msg) => rogueReplies.push(msg) },
    data: { protocol: SHARED_LOGIN_PROTOCOL, id: 'rogue-2', method: 'listAccounts' },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(rogueReplies.length, 0);
});

test('client rejects tampered events, wrong pubkey responses, and fails fast when bridge is blocked or unauthorized', async (t) => {
  const vault = createMemoryVault();
  const alice = await vault.createIdentity({ name: 'Alice' });
  const otherKey = generateSecretKey();

  // Case 1: Bridge returns event signed by a different key -> client rejects!
  const tamperedPair = createMockWindowPair({
    appOrigin: 'https://social.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
    tamperResponse(resp) {
      if (resp.ok && resp.result?.event) {
        resp.result.event = finalizeEvent({
          kind: resp.result.event.kind,
          content: resp.result.event.content,
          created_at: resp.result.event.created_at,
          tags: resp.result.event.tags,
        }, otherKey);
      }
      return resp;
    },
  });
  t.after(() => tamperedPair.stopHost());
  const tamperedClient = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: tamperedPair.appWindow,
    doc: tamperedPair.doc,
  });
  t.after(() => tamperedClient.destroy());

  await assert.rejects(
    () => tamperedClient.signEvent(alice.pubkey, {
      kind: 1,
      content: 'test',
      created_at: 1_700_000_000,
      tags: [],
    }),
    (error) => error instanceof SharedLoginError && error.code === 'INVALID_EVENT',
  );

  // Case 2: Signing for an unknown pubkey fails closed.
  const unknownPubkey = getPublicKey(otherKey);
  await assert.rejects(
    () => tamperedClient.getPublicKey(unknownPubkey),
    (error) => error instanceof SharedLoginError && error.code === 'ACCOUNT_NOT_FOUND',
  );

  // Case 3: Unauthorized app origin receives no answer and times out cleanly.
  const blockedPair = createMockWindowPair({
    appOrigin: 'https://untrusted.example',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
  });
  t.after(() => blockedPair.stopHost());
  const blockedClient = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: blockedPair.appWindow,
    doc: blockedPair.doc,
    connectTimeoutMs: 220,
    requestTimeoutMs: 220,
  });
  t.after(() => blockedClient.destroy());

  await assert.rejects(
    () => blockedClient.listAccounts(),
    (error) => error instanceof SharedLoginUnavailableError || (error instanceof SharedLoginError && error.code === 'BRIDGE_TIMEOUT'),
  );
});

test('verifySharedLoginSignedEvent rejects mutated content and invalid signatures', () => {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const draft = { kind: 1, content: 'hello', created_at: 1_700_000_001, tags: [['t', 'a']] };
  const signed = finalizeEvent(draft, sk);
  assert.equal(verifySharedLoginSignedEvent(signed, pk, draft).id, signed.id);

  assert.throws(
    () => verifySharedLoginSignedEvent({ ...signed, content: 'mutated' }, pk, draft),
    SharedLoginError,
  );
  assert.throws(
    () => verifySharedLoginSignedEvent({ ...signed, sig: '0'.repeat(128) }, pk, draft),
    SharedLoginError,
  );
});

test('generic shared Hashtree block store and per-writer refs support PostMessageStore dedupe, zero-copy transfers, and concurrent writers', async (t) => {
  const vault = createMemoryVault();
  const alice = await vault.createIdentity({ name: 'Alice' });
  const blocks = new Map();
  const refs = new Map();

  const storeBackend = {
    async blockHas(hash) {
      return blocks.has(hash);
    },
    async blockGet(hash) {
      const existing = blocks.get(hash);
      if (!existing) return null;
      const copy = new Uint8Array(existing.byteLength);
      copy.set(existing);
      return copy.buffer;
    },
    async blockPut(hash, bytes) {
      if (blocks.has(hash)) return false;
      const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const copy = new Uint8Array(view.byteLength);
      copy.set(view);
      blocks.set(hash, copy);
      return true;
    },
    async blockDelete(hash) {
      return blocks.delete(hash);
    },
    async listRefs(accountPubkey, namespace) {
      const prefix = `${namespace}:${accountPubkey}:`;
      return [...refs.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([, ref]) => ref)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async putRef(input) {
      const ref = {
        accountPubkey: input.accountPubkey,
        namespace: input.namespace,
        writerOrigin: input.writerOrigin,
        rootHash: input.rootHash,
        source: input.source,
        ...(input.graphRoot ? { graphRoot: input.graphRoot } : {}),
        digest: input.digest,
        bytesSha256: input.bytesSha256,
        byteLength: input.byteLength,
        chunkCount: input.chunkCount,
        updatedAt: input.updatedAt,
      };
      refs.set(`${input.namespace}:${input.accountPubkey}:${input.writerOrigin}`, ref);
      return ref;
    },
  };

  const socialPair = createMockWindowPair({
    appOrigin: 'https://social.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
    storeBackend,
  });
  t.after(() => socialPair.stopHost());
  const socialClient = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: socialPair.appWindow,
    doc: socialPair.doc,
  });
  t.after(() => socialClient.destroy());

  const videoPair = createMockWindowPair({
    appOrigin: 'https://video.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
    storeBackend,
  });
  t.after(() => videoPair.stopHost());
  const videoClient = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: videoPair.appWindow,
    doc: videoPair.doc,
  });
  t.after(() => videoClient.destroy());

  assert.deepEqual(await videoClient.listRefs(alice.pubkey, 'social-graph'), []);

  // Write two chunks via PostMessageStore and verify zero-copy transfer + dedupe skip.
  const socialStore = socialClient.createPostMessageStore();
  const hash1Bytes = new Uint8Array(32).fill(0x11);
  const hash2Bytes = new Uint8Array(32).fill(0x22);
  const chunk1 = new Uint8Array([1, 2, 3, 4, 5]);
  const chunk2 = new Uint8Array([6, 7, 8, 9, 10, 11]);

  assert.equal(await socialStore.has(hash1Bytes), false);
  assert.equal(await socialStore.put(hash1Bytes, chunk1), true);
  assert.equal(socialPair.postedToBridge.at(-1)?.transfer?.length, 1);
  assert.equal(await socialStore.put(hash2Bytes, chunk2), true);
  // Second put of chunk1 must short-circuit on blockHas and skip sending bytes!
  assert.equal(await socialStore.put(hash1Bytes, chunk1), false);
  assert.equal(socialStore.stats.blocksPut, 2);
  assert.equal(socialStore.stats.blocksSkipped, 1);
  assert.equal(socialStore.stats.bytesSent, chunk1.byteLength + chunk2.byteLength);
  assert.equal(socialStore.writtenHashes.size, 2);

  const root = '4523be58d395b1b196a9b8c82b038b6895cb02b683d0c253a955068dba1facd0';
  const socialRefRes = await socialClient.putRef({
    accountPubkey: alice.pubkey,
    namespace: 'social-graph',
    rootHash: '11'.repeat(32),
    source: 'iris-social:worker-social-graph',
    graphRoot: root,
    digest: 'a'.repeat(64),
    bytesSha256: 'b'.repeat(64),
    byteLength: chunk1.byteLength + chunk2.byteLength,
    chunkCount: 2,
    updatedAt: 1_700_000_000_000,
    blockHashes: [...socialStore.writtenHashes],
  });
  assert.equal(socialRefRes.stored, true);
  assert.equal(socialRefRes.ref?.writerOrigin, 'https://social.iris.to');

  // Video writes its own ref concurrently: per-writer-origin keying prevents clobbering Social's ref!
  const videoRefRes = await videoClient.putRef({
    accountPubkey: alice.pubkey,
    namespace: 'social-graph',
    rootHash: '22'.repeat(32),
    source: 'iris-video:worker-social-graph',
    graphRoot: alice.pubkey,
    digest: 'c'.repeat(64),
    bytesSha256: 'd'.repeat(64),
    byteLength: chunk2.byteLength,
    chunkCount: 1,
    updatedAt: 1_700_000_001_000,
    blockHashes: ['22'.repeat(32)],
  });
  assert.equal(videoRefRes.stored, true);
  assert.equal(videoRefRes.ref?.writerOrigin, 'https://video.iris.to');

  const allRefs = await videoClient.listRefs(alice.pubkey, 'social-graph');
  assert.equal(allRefs.length, 2);
  assert.equal(allRefs[0]?.writerOrigin, 'https://video.iris.to');
  assert.equal(allRefs[1]?.writerOrigin, 'https://social.iris.to');
  assert.equal(videoPair.postedToApp.at(-1)?.transfer, undefined);

  // Video reads Social's chunks via PostMessageStore with zero-copy transfer.
  const videoStore = videoClient.createPostMessageStore();
  const read1 = await videoStore.get(hash1Bytes);
  assert.deepEqual(read1, chunk1);
  assert.equal(videoPair.postedToApp.at(-1)?.transfer?.length, 1);
  const read2 = await videoStore.get(hash2Bytes);
  assert.deepEqual(read2, chunk2);
  assert.equal(videoStore.stats.blocksGet, 2);
  assert.equal(videoStore.stats.bytesReceived, chunk1.byteLength + chunk2.byteLength);
  assert.equal(await videoStore.delete(hash2Bytes), true);
  assert.equal(await videoStore.get(hash2Bytes), null);
  assert.equal(socialPair.appendedFrames.length, 1);
  assert.equal(videoPair.appendedFrames.length, 1);
});

test('vault key and NIP-44 conversation caches stay accurate across repeated calls, removal, and external store changes', async () => {
  let entries = [];
  const vault = createSharedLoginVault({
    async readAll() { return structuredClone(entries); },
    async writeAll(next) { entries = structuredClone(next); },
  });
  const alice = await vault.createIdentity({ name: 'Alice' });
  const bob = await vault.createIdentity({ name: 'Bob' });
  const carol = await vault.createIdentity({ name: 'Carol' });

  // Repeated encrypt/decrypt hits cached keys and conversation keys for multiple peers.
  for (let i = 0; i < 5; i += 1) {
    const c1 = await vault.nip44EncryptForPubkey(alice.pubkey, bob.pubkey, `ab-${i}`);
    assert.equal(await vault.nip44DecryptForPubkey(bob.pubkey, alice.pubkey, c1), `ab-${i}`);
    const c2 = await vault.nip44EncryptForPubkey(alice.pubkey, carol.pubkey, `ac-${i}`);
    assert.equal(await vault.nip44DecryptForPubkey(carol.pubkey, alice.pubkey, c2), `ac-${i}`);
  }

  // Removing an identity prevents further signing/NIP-44 calls.
  assert.equal(await vault.removeIdentity(carol.pubkey), true);
  await assert.rejects(
    () => vault.nip44EncryptForPubkey(carol.pubkey, alice.pubkey, 'nope'),
    (error) => error instanceof SharedLoginError && error.code === 'ACCOUNT_NOT_FOUND',
  );

  // External storage removal (e.g. another tab) is also honored immediately.
  entries = entries.filter((entry) => entry.pubkey !== bob.pubkey);
  assert.deepEqual((await vault.listPublicAccounts()).map((a) => a.pubkey), [alice.pubkey]);
  await assert.rejects(
    () => vault.nip44DecryptForPubkey(bob.pubkey, alice.pubkey, 'x'.repeat(140)),
    (error) => error instanceof SharedLoginError && error.code === 'ACCOUNT_NOT_FOUND',
  );
});
