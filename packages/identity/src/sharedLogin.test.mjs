import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, verifyEvent } from 'nostr-tools';
import {
  DEFAULT_SHARED_LOGIN_ALLOWED_HTREE_APPS,
  DEFAULT_SHARED_LOGIN_BRIDGE_PATH,
  DEFAULT_SHARED_LOGIN_ORIGIN,
  SHARED_LOGIN_PROTOCOL,
  SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
  SharedLoginError,
  SharedLoginUnavailableError,
  applySharedLoginFlag,
  buildSharedLoginFramePolicy,
  createSharedLoginAppHelper,
  createSharedLoginBridgeHost,
  createSharedLoginClient,
  createSharedLoginVault,
  getSharedLoginBackupUrl,
  isDefaultSharedLoginOrigin,
  isSharedLoginEnabled,
  isSharedLoginRemoteSignerSession,
  normalizeSharedLoginName,
  normalizeSharedLoginRemoteSignerSession,
  parseLocalHtreeAppOrigin,
  parseSharedLoginParam,
  readSharedLoginSelection,
  resolveSharedLoginOrigin,
  stripSharedLoginParamFromUrl,
  verifySharedLoginSignedEvent,
  writeSharedLoginSelection,
} from './sharedLogin.ts';
import * as nip44 from 'nostr-tools/nip44';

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

function createMockWindowPair({ appOrigin, signerOrigin, allowedOrigins, vault, storeBackend, tamperResponse, onProfile }) {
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
    onProfile,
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

test('bridge supports nsec import (nsec & hex), NIP-46 remote signer (stripping secret, signing & NIP-44), and non-clobbering upgrades', async (t) => {
  const remoteSk = generateSecretKey();
  const remotePk = getPublicKey(remoteSk).toLowerCase();
  const peerSk = generateSecretKey();
  const peerPk = getPublicKey(peerSk).toLowerCase();
  const nsecSk = generateSecretKey();
  const nsecPk = getPublicKey(nsecSk).toLowerCase();
  const nsecHex = Buffer.from(nsecSk).toString('hex');
  const nsecBech32 = nip19.nsecEncode(nsecSk);

  let state = { identities: [], session: null };
  let remoteSignCalls = 0;
  const vault = createSharedLoginVault({
    async readAll() { return structuredClone(state.identities); },
    async writeAll(next) { state.identities = structuredClone(next); },
    async readState() { return structuredClone(state); },
    async writeState(next) { state = structuredClone(next); },
  }, {
    createRemoteSigner(session) {
      assert.equal(session.pubkey, remotePk);
      assert.equal(isSharedLoginRemoteSignerSession(session), true);
      assert.equal(session.connection.includes('secret='), false);
      return {
        getPublicKey: () => remotePk,
        signEvent: (draft) => {
          remoteSignCalls += 1;
          return finalizeEvent(draft, remoteSk);
        },
        nip44Encrypt: (recipient, text) => nip44.v2.encrypt(text, nip44.v2.utils.getConversationKey(remoteSk, recipient)),
        nip44Decrypt: (sender, cipher) => nip44.v2.decrypt(cipher, nip44.v2.utils.getConversationKey(remoteSk, sender)),
      };
    },
  });

  const pair = createMockWindowPair({
    appOrigin: 'https://social.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
  });
  t.after(() => pair.stopHost());

  const client = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: pair.appWindow,
    doc: pair.doc,
    nip07: null,
  });
  t.after(() => client.destroy());

  // 1. Import remote signer session even if connection still carries a single-use secret -> secret is stripped!
  const rawRemoteSession = {
    pubkey: remotePk,
    connection: `bunker://${'1'.repeat(64)}?relay=wss%3A%2F%2Frelay.example&secret=one-time-secret`,
    clientKey: '2'.repeat(64),
  };
  const normalizedRemote = normalizeSharedLoginRemoteSignerSession(rawRemoteSession);
  assert.ok(normalizedRemote);
  assert.equal(normalizedRemote.connection.includes('secret='), false);
  const importedRemote = await client.importRemoteSignerSession(rawRemoteSession, { name: 'Remote Alice' });
  assert.equal(importedRemote.pubkey, remotePk);
  assert.equal(importedRemote.method, 'nip46');
  assert.equal(importedRemote.name, 'Remote Alice');

  // Verify stored session has secret stripped and bridge never leaks clientKey or nsec.
  const storedRemote = state.identities.find((item) => item.pubkey === remotePk);
  assert.equal(storedRemote?.method, 'nip46');
  assert.equal(storedRemote?.remoteSigner?.connection.includes('secret='), false);
  for (const posted of pair.postedToApp) {
    assert.equal(JSON.stringify(posted.data).includes('one-time-secret'), false);
    assert.equal(JSON.stringify(posted.data).includes('2'.repeat(64)), false);
  }

  // Remote signer signs events and handles NIP-44 transparently via bridge!
  const remoteDraft = { kind: 1, content: 'signed via bunker', created_at: 1_700_000_100, tags: [] };
  const signedRemote = await client.signEvent(remotePk, remoteDraft);
  assert.equal(signedRemote.pubkey, remotePk);
  assert.equal(verifyEvent(signedRemote), true);
  assert.equal(remoteSignCalls, 1);

  const remoteCipher = await client.nip44Encrypt(remotePk, peerPk, 'nip46 secret');
  const peerDecrypted = nip44.v2.decrypt(remoteCipher, nip44.v2.utils.getConversationKey(peerSk, remotePk));
  assert.equal(peerDecrypted, 'nip46 secret');
  assert.equal(await client.nip44Decrypt(remotePk, peerPk, remoteCipher), 'nip46 secret');

  // 2. Import nsec via 64-char hex, then verify registering extension or remote signer for SAME pubkey NEVER clobbers nsec!
  const importedNsec = await client.importNsec(nsecHex, { name: 'Hex User' });
  assert.equal(importedNsec.pubkey, nsecPk);
  assert.equal(importedNsec.method, 'nsec');
  const storedNsec = state.identities.find((item) => item.pubkey === nsecPk);
  assert.equal(storedNsec?.nsec, nsecBech32);

  const nonClobberedByRemote = await client.importRemoteSignerSession({
    pubkey: nsecPk,
    connection: `bunker://${'3'.repeat(64)}?relay=wss%3A%2F%2Frelay.example`,
    clientKey: '4'.repeat(64),
  });
  assert.equal(nonClobberedByRemote.method, 'nsec');
  assert.equal(state.identities.find((item) => item.pubkey === nsecPk)?.nsec, nsecBech32);

  const nonClobberedByExt = await client.registerExtensionAccount(nsecPk);
  assert.equal(nonClobberedByExt.method, 'nsec');
  assert.equal(state.identities.find((item) => item.pubkey === nsecPk)?.nsec, nsecBech32);

  // 3. Importing nsec for a pubkey that previously only had nip46 upgrades cleanly to nsec!
  const upgraded = await client.importNsec(nip19.nsecEncode(remoteSk));
  assert.equal(upgraded.pubkey, remotePk);
  assert.equal(upgraded.method, 'nsec');
  assert.equal(state.identities.find((item) => item.pubkey === remotePk)?.method, 'nsec');
});

test('NIP-07 extension accounts stay hidden from legacy clients, delegate signing/NIP-44 locally, and reject mismatched extension keys', async (t) => {
  const extSk = generateSecretKey();
  const extPk = getPublicKey(extSk).toLowerCase();
  const otherSk = generateSecretKey();
  const otherPk = getPublicKey(otherSk).toLowerCase();
  let activeExtSk = extSk;
  let extSignCalls = 0;

  const mockExtension = {
    async getPublicKey() {
      return getPublicKey(activeExtSk).toLowerCase();
    },
    async signEvent(draft) {
      extSignCalls += 1;
      return finalizeEvent(draft, activeExtSk);
    },
    nip44: {
      async encrypt(recipient, text) {
        return nip44.v2.encrypt(text, nip44.v2.utils.getConversationKey(activeExtSk, recipient));
      },
      async decrypt(sender, cipher) {
        return nip44.v2.decrypt(cipher, nip44.v2.utils.getConversationKey(activeExtSk, sender));
      },
    },
  };

  let state = { identities: [], session: null };
  const vault = createSharedLoginVault({
    async readAll() { return structuredClone(state.identities); },
    async writeAll(next) { state.identities = structuredClone(next); },
    async readState() { return structuredClone(state); },
    async writeState(next) { state = structuredClone(next); },
  });

  const receivedProfile = Promise.withResolvers();
  const pair = createMockWindowPair({
    onProfile: receivedProfile.resolve,
    appOrigin: 'https://social.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
  });
  t.after(() => pair.stopHost());

  const clientWithExt = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: pair.appWindow,
    doc: pair.doc,
    nip07: mockExtension,
  });
  t.after(() => clientWithExt.destroy());

  const extAccount = await clientWithExt.registerExtensionAccount({ pubkey: extPk, name: 'Alby User' });
  assert.equal(extAccount.pubkey, extPk);
  assert.equal(extAccount.method, 'extension');

  // Legacy bridge request omitting includeExtension MUST NOT receive extension accounts.
  const legacyResp = await pair.host.dispatch(
    { protocol: SHARED_LOGIN_PROTOCOL, id: 'legacy-1', method: 'listAccounts' },
    'https://social.iris.to',
  );
  assert.equal(legacyResp.ok, true);
  assert.deepEqual(legacyResp.result.accounts, []);

  // Client without local window.nostr filters out extension accounts so it never activates an unsignable account.
  const clientNoExt = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: pair.appWindow,
    doc: pair.doc,
    nip07: null,
  });
  t.after(() => clientNoExt.destroy());
  assert.deepEqual(await clientNoExt.listAccounts(), []);
  assert.equal((await clientNoExt.getSession()).activeAccount, null);

  // Fresh client (cold reload, method cache empty!) delegates signEvent & NIP-44 locally to window.nostr!
  const coldClient = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: pair.appWindow,
    doc: pair.doc,
    nip07: mockExtension,
  });
  t.after(() => coldClient.destroy());

  const draft = { kind: 1, content: 'hello via nip07', created_at: 1_700_000_200, tags: [] };
  const signed = await coldClient.signEvent(extPk, draft);
  assert.equal(signed.pubkey, extPk);
  assert.equal(verifyEvent(signed), true);
  assert.equal(extSignCalls, 1);

  const profile = await coldClient.signEvent(extPk, { ...draft, kind: 0, content: '{"name":"Ada"}' });
  assert.equal((await receivedProfile.promise).id, profile.id);

  const cipher = await coldClient.nip44Encrypt(extPk, otherPk, 'ext dm');
  assert.equal(await coldClient.nip44Decrypt(extPk, otherPk, cipher), 'ext dm');

  // If user switches active account in their browser extension, signing fails closed with ACCOUNT_NOT_FOUND.
  activeExtSk = otherSk;
  await assert.rejects(
    () => coldClient.signEvent(extPk, draft),
    (error) => error instanceof SharedLoginError && error.code === 'ACCOUNT_NOT_FOUND',
  );

  // Bridge host itself refuses direct signing for extension accounts.
  const directBridgeSign = await pair.host.dispatch(
    { protocol: SHARED_LOGIN_PROTOCOL, id: 'ext-sign-1', method: 'signEvent', params: { pubkey: extPk, event: draft } },
    'https://social.iris.to',
  );
  assert.equal(directBridgeSign.ok, false);
  assert.equal(directBridgeSign.error.code, 'SIGNING_FAILED');
});

test('createSharedLoginAppHelper coordinates multi-account, per-app identity selection, global sign-out without key loss, and re-login', async (t) => {
  let state = { identities: [], session: null };
  const vault = createSharedLoginVault({
    async readAll() { return structuredClone(state.identities); },
    async writeAll(next) { state.identities = structuredClone(next); },
    async readState() { return structuredClone(state); },
    async writeState(next) { state = structuredClone(next); },
  });

  const socialPair = createMockWindowPair({
    appOrigin: 'https://social.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
  });
  t.after(() => socialPair.stopHost());

  const videoPair = createMockWindowPair({
    appOrigin: 'https://video.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
  });
  t.after(() => videoPair.stopHost());

  const socialStorage = createMemoryStorage();
  const videoStorage = createMemoryStorage();

  const socialApp = createSharedLoginAppHelper({
    origin: 'https://login.iris.to',
    storage: socialStorage,
    defaultEnabled: true,
    nip07: null,
    createClient: (opts) => createSharedLoginClient({ ...opts, win: socialPair.appWindow, doc: socialPair.doc }),
  });
  t.after(() => socialApp.destroy());

  const videoApp = createSharedLoginAppHelper({
    origin: 'https://login.iris.to',
    storage: videoStorage,
    defaultEnabled: true,
    nip07: null,
    createClient: (opts) => createSharedLoginClient({ ...opts, win: videoPair.appWindow, doc: videoPair.doc }),
  });
  t.after(() => videoApp.destroy());

  // 1. User creates Alice on Social -> Video (fresh) automatically activates Alice.
  const alice = await socialApp.createAccount({ name: 'Alice' });
  assert.ok(alice);
  const videoBoot1 = await videoApp.resolveStartupSession({ currentAccountKind: 'none' });
  assert.equal(videoBoot1.action, 'activate');
  assert.equal(videoBoot1.account.pubkey, alice.pubkey);

  // 2. User imports Bob on Video -> Video switches to Bob, while Social keeps its per-app choice (Alice) AND sees both accounts!
  const bobSk = generateSecretKey();
  const bob = await videoApp.importNsec(nip19.nsecEncode(bobSk), { name: 'Bob' });
  assert.ok(bob);

  const socialBoot2 = await socialApp.resolveStartupSession({ currentAccountKind: 'shared', currentPubkey: alice.pubkey });
  assert.equal(socialBoot2.action, 'keep');
  assert.equal(socialBoot2.accounts.length, 2);
  assert.equal(socialApp.readSelection()?.kind, 'shared');
  assert.equal(socialApp.readSelection()?.pubkey, alice.pubkey);

  // 3. User switches Social explicitly to Bob (per-app) -> Social remembers Bob while Video stays on Bob.
  await socialApp.selectSharedAccount(bob.pubkey, { name: 'Bob' });
  await videoApp.selectSharedAccount(alice.pubkey, { name: 'Alice' });
  assert.equal(socialApp.readSelection()?.pubkey, bob.pubkey);
  assert.equal(videoApp.readSelection()?.pubkey, alice.pubkey);

  // 4. User signs out on Social -> global sign-out propagates to Video WITHOUT deleting stored nsecs in login.iris.to!
  await socialApp.signOut();
  assert.deepEqual(socialApp.readSelection(), { kind: 'signed_out' });
  assert.equal(state.identities.length, 2); // Keys preserved in vault!

  const videoBootAfterSignOut = await videoApp.resolveStartupSession({
    currentAccountKind: 'shared',
    currentPubkey: alice.pubkey,
  });
  assert.equal(videoBootAfterSignOut.action, 'sign_out');
  assert.equal(videoBootAfterSignOut.reason, 'global_signed_out');
  assert.deepEqual(videoApp.readSelection(), { kind: 'signed_out' });

  // 5. User signs back in on Social (creates Carol) -> Video automatically activates Carol on next load!
  const carol = await socialApp.createAccount({ name: 'Carol' });
  assert.ok(carol);
  const videoBootAfterRelogin = await videoApp.resolveStartupSession({ currentAccountKind: 'none' });
  assert.equal(videoBootAfterRelogin.action, 'activate');
  assert.equal(videoBootAfterRelogin.account.pubkey, carol.pubkey);
  assert.equal(SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS, 'sign_event,nip44_encrypt,nip44_decrypt');

  // 6. Removing a shared account via bridge deletes it from the vault and clears local selection if active.
  assert.equal(await socialApp.removeAccount(bob.pubkey), true);
  assert.equal(state.identities.some((entry) => entry.pubkey === bob.pubkey), false);
  const afterBobRemoval = await socialApp.getSession();
  assert.equal(afterBobRemoval.accounts.some((entry) => entry.pubkey === bob.pubkey), false);

  await socialApp.selectSharedAccount(carol.pubkey, { name: 'Carol' });
  assert.equal(socialApp.readSelection()?.pubkey, carol.pubkey);
  assert.equal(await socialApp.removeAccount(carol.pubkey), true);
  assert.equal(socialApp.readSelection(), null);
  assert.equal(state.identities.some((entry) => entry.pubkey === carol.pubkey), false);
});

test('uses /bridge.html without rewrites and scopes same-publisher iris.localhost bridges to whitelisted apps', async () => {
  assert.equal(DEFAULT_SHARED_LOGIN_BRIDGE_PATH, '/bridge.html');

  const pubA = 'npub1xdhnr9mrv47kkrn95k6cwecearydeh8e895990n3acntwvmgk2dsdeeycm';
  const pubB = 'npub1yscmnnadrmvape0mvgzfx9uyl267klnhzy8znsr6ysl8wtxngpqsnx6dm0';
  const torrentsA = `http://torrents.${pubA}.iris.localhost:17321`;
  const walletA = `http://wallet.${pubA}.iris.localhost:17321`;
  const loginA = `http://login.${pubA}.iris.localhost:17321`;
  const untrustedA = `http://untrusted.${pubA}.iris.localhost:17321`;
  const torrentsB = `http://torrents.${pubB}.iris.localhost:17321`;
  const torrentsWrongPort = `http://torrents.${pubA}.iris.localhost:9999`;

  assert.deepEqual(parseLocalHtreeAppOrigin(torrentsA), {
    protocol: 'http:',
    app: 'torrents',
    npub: pubA,
    port: '17321',
    origin: torrentsA,
  });
  assert.equal(parseLocalHtreeAppOrigin('http://a.b.npub1abc.iris.localhost:17321'), null);
  assert.equal(parseLocalHtreeAppOrigin('https://torrents.iris.to'), null);

  assert.equal(resolveSharedLoginOrigin(torrentsA), loginA);
  assert.equal(resolveSharedLoginOrigin(walletA), loginA);
  assert.equal(resolveSharedLoginOrigin(untrustedA), DEFAULT_SHARED_LOGIN_ORIGIN);
  assert.equal(resolveSharedLoginOrigin(loginA), DEFAULT_SHARED_LOGIN_ORIGIN);
  assert.equal(resolveSharedLoginOrigin('https://torrents.iris.to'), DEFAULT_SHARED_LOGIN_ORIGIN);

  assert.equal(isDefaultSharedLoginOrigin(torrentsA), true);
  assert.equal(isDefaultSharedLoginOrigin(walletA), true);
  assert.equal(isDefaultSharedLoginOrigin(untrustedA), false);
  assert.equal(isDefaultSharedLoginOrigin(loginA), false);
  assert.equal(isDefaultSharedLoginOrigin('http://localhost:5173'), false);

  const policy = buildSharedLoginFramePolicy();
  assert.equal(policy.version, 1);
  assert.equal(policy.default, 'none');
  assert.deepEqual(policy.paths['/bridge.html']?.samePublisherApps, [...DEFAULT_SHARED_LOGIN_ALLOWED_HTREE_APPS]);

  // Verify local htree login host accepts exact same-publisher + exact port whitelisted apps only.
  const vault = createMemoryVault();
  const replies = [];
  const parentWin = {
    postMessage(data, targetOrigin) {
      replies.push({ data, targetOrigin });
    },
  };
  let listener = null;
  const hostWin = {
    parent: parentWin,
    addEventListener(_t, fn) { listener = fn; },
    removeEventListener() { listener = null; },
  };
  const localHost = createSharedLoginBridgeHost({
    vault,
    hostOrigin: loginA,
    win: hostWin,
  });
  localHost.start();

  const sendPing = (origin, id) => listener({
    origin,
    source: parentWin,
    data: { protocol: SHARED_LOGIN_PROTOCOL, id, method: 'ping' },
  });

  sendPing(torrentsA, 'ok-torrents');
  sendPing(walletA, 'ok-wallet');
  sendPing(untrustedA, 'deny-untrusted');
  sendPing(torrentsB, 'deny-other-npub');
  sendPing(torrentsWrongPort, 'deny-wrong-port');
  sendPing(loginA, 'deny-self');
  sendPing('https://torrents.iris.to', 'deny-https-on-local');
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(
    replies.map((entry) => [entry.data.id, entry.targetOrigin, entry.data.ok]),
    [
      ['ok-torrents', torrentsA, true],
      ['ok-wallet', walletA, true],
    ],
  );

  // Verify production https://login.iris.to host NEVER accepts *.iris.localhost callers.
  replies.length = 0;
  const prodHost = createSharedLoginBridgeHost({
    vault,
    hostOrigin: DEFAULT_SHARED_LOGIN_ORIGIN,
    win: hostWin,
  });
  prodHost.start();
  sendPing(torrentsA, 'deny-local-on-prod');
  sendPing('https://torrents.iris.to', 'ok-prod');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    replies.map((entry) => [entry.data.id, entry.targetOrigin, entry.data.ok]),
    [['ok-prod', 'https://torrents.iris.to', true]],
  );
});

test('guest apps can contribute signed account profiles without changing the session or sharing cached data', async t => {
  const vault = createMemoryVault();
  const profiles = [];
  const pair = createMockWindowPair({
    appOrigin: 'https://social.iris.to',
    signerOrigin: 'https://login.iris.to',
    vault,
    onProfile: event => profiles.push(event),
  });
  const client = createSharedLoginClient({ win: pair.appWindow, doc: pair.doc });
  t.after(() => { client.destroy(); pair.stopHost(); });
  const { pubkey } = await client.createAccount({ name: 'Local label' });
  const draft = { kind: 0, content: '{"display_name":"Iris","picture":"https://example.org/avatar.png"}',
    created_at: 1700000000, tags: [] };
  const signed = await client.signEvent(pubkey, draft);
  assert.equal(profiles[0].id, signed.id);
  await client.signEvent(pubkey, { ...draft, kind: 1 });
  assert.equal(profiles.length, 1);
  await client.signOut();
  const before = await client.getSession();
  const event = await vault.signEventForPubkey(pubkey, { ...draft, created_at: draft.created_at + 1 });
  await client.updateAccountMetadata(pubkey, { profileEvent: { ...event, extra: 'private' } });
  assert.equal(profiles[1].id, event.id);
  assert.equal('extra' in pair.postedToBridge.at(-1).data.params.profileEvent, false);
  assert.deepEqual(await client.getSession(), before);
  const tampered = { ...event, content: '{}' };
  await assert.rejects(client.updateAccountMetadata(pubkey, { profileEvent: tampered }), { code: 'INVALID_EVENT' });
  const different = await client.createAccount();
  for (const [key, profileEvent] of [[pubkey, tampered], [different.pubkey, event], [pubkey, { ...event, kind: 1 }]]) {
    const reply = await pair.host.dispatch({
      protocol: SHARED_LOGIN_PROTOCOL, id: 'bad-profile', method: 'updateAccountMetadata',
      params: { pubkey: key, profileEvent },
    }, 'https://social.iris.to');
    assert.equal(reply.error?.code, 'INVALID_EVENT');
  }
  assert.equal(profiles.length, 2);
  assert.equal((await client.updateAccountMetadata(pubkey, { name: 'Local alias' })).name, 'Local alias');
});

test('shared login rejects secret keys passed as profile names', async (t) => {
  const vault = createMemoryVault();
  const pair = createMockWindowPair({
    appOrigin: 'https://social.iris.to',
    signerOrigin: 'https://login.iris.to',
    vault,
  });
  const client = createSharedLoginClient({ win: pair.appWindow, doc: pair.doc });
  t.after(() => { client.destroy(); pair.stopHost(); });

  const sk = generateSecretKey();
  const nsec = nip19.nsecEncode(sk);
  const skHex = Buffer.from(sk).toString('hex');

  assert.equal(normalizeSharedLoginName(nsec), undefined);
  assert.equal(normalizeSharedLoginName(`nostr:${nsec}`), undefined);
  assert.equal(normalizeSharedLoginName('ncryptsec1example'), undefined);
  assert.equal(normalizeSharedLoginName(skHex), undefined);
  assert.equal(normalizeSharedLoginName('Alice'), 'Alice');

  await assert.rejects(client.createAccount({ name: nsec }), { code: 'INVALID_REQUEST' });
  await assert.rejects(client.createAccount({ name: 'nsec1partial' }), { code: 'INVALID_REQUEST' });
  await assert.rejects(client.createAccount({ name: skHex }), { code: 'INVALID_REQUEST' });
  await assert.rejects(vault.createIdentity({ name: nsec }), { code: 'INVALID_REQUEST' });
  assert.equal((await vault.listStoredIdentities()).length, 0);
});
