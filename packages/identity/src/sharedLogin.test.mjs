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

function createMockWindowPair({ appOrigin, signerOrigin, allowedOrigins, vault, blobStore, tamperResponse }) {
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
    blobStore,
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

test('URL flag defaults off, persists opt-in/opt-out, and preserves deep links, other query params, and hash routes', () => {
  const storage = createMemoryStorage();
  assert.equal(isSharedLoginEnabled(storage), false);

  let replaced = null;
  const enabled = applySharedLoginFlag({
    href: 'https://video.iris.to/watch?foo=bar&irisLogin=1&baz=2#/npub1abc/my-video?t=42',
    storage,
    replaceUrl: (next) => { replaced = next; },
  });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.flagFromUrl, true);
  assert.equal(isSharedLoginEnabled(storage), true);
  assert.equal(replaced, '/watch?foo=bar&baz=2#/npub1abc/my-video?t=42');

  // Reload without query param keeps opt-in remembered.
  const reloaded = applySharedLoginFlag({
    href: 'https://video.iris.to/watch?foo=bar&baz=2#/npub1abc/my-video?t=42',
    storage,
  });
  assert.equal(reloaded.enabled, true);
  assert.equal(reloaded.flagFromUrl, null);

  // Explicit opt-out disables it and preserves deep link/hash.
  let replacedOff = null;
  const disabled = applySharedLoginFlag({
    href: 'https://social.iris.to/npub1abc?tab=replies&irisLogin=0#section',
    storage,
    replaceUrl: (next) => { replacedOff = next; },
  });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.flagFromUrl, false);
  assert.equal(isSharedLoginEnabled(storage), false);
  assert.equal(replacedOff, '/npub1abc?tab=replies#section');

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

  // EventSigner wrapper also works identically.
  const eventSigner = client.createEventSigner(alice1.pubkey);
  const signed2 = await eventSigner.signEvent(draft);
  assert.equal(signed2.pubkey, alice1.pubkey);
  assert.equal(verifyEvent(signed2), true);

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

test('opaque shared blob store supports putBlob, metadata-first getBlobMeta, and zero-copy getBlob over the single bridge', async (t) => {
  const vault = createMemoryVault();
  const alice = await vault.createIdentity({ name: 'Alice' });
  const records = new Map();
  const blobStore = {
    async getMeta(accountPubkey, namespace) {
      return records.get(`${namespace}:${accountPubkey}`)?.meta ?? null;
    },
    async get(accountPubkey, namespace) {
      const entry = records.get(`${namespace}:${accountPubkey}`);
      if (!entry) return null;
      const copy = new Uint8Array(entry.bytes.byteLength);
      copy.set(entry.bytes);
      return { meta: entry.meta, bytes: copy.buffer };
    },
    async put(input) {
      const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const meta = {
        accountPubkey: input.accountPubkey,
        namespace: input.namespace,
        source: input.source,
        ...(input.graphRoot ? { graphRoot: input.graphRoot } : {}),
        digest: input.digest,
        bytesSha256: input.bytesSha256,
        byteLength: copy.byteLength,
        updatedAt: input.updatedAt,
      };
      records.set(`${input.namespace}:${input.accountPubkey}`, { meta, bytes: copy });
      return meta;
    },
  };

  const pair = createMockWindowPair({
    appOrigin: 'https://video.iris.to',
    signerOrigin: 'https://login.iris.to',
    allowedOrigins: ['https://social.iris.to', 'https://video.iris.to'],
    vault,
    blobStore,
  });
  t.after(() => pair.stopHost());

  const client = createSharedLoginClient({
    origin: 'https://login.iris.to',
    win: pair.appWindow,
    doc: pair.doc,
  });
  t.after(() => client.destroy());

  assert.equal(await client.getBlobMeta(alice.pubkey, 'social-graph'), null);
  assert.equal(await client.getBlob(alice.pubkey, 'social-graph'), null);

  const payload = new Uint8Array([4, 10, 20, 30, 40]);
  const root = '4523be58d395b1b196a9b8c82b038b6895cb02b683d0c253a955068dba1facd0';
  const digest = 'a'.repeat(64);
  const sha = 'b'.repeat(64);

  const stored = await client.putBlob({
    accountPubkey: alice.pubkey,
    namespace: 'social-graph',
    source: 'iris-social:worker-social-graph',
    graphRoot: root,
    digest,
    bytesSha256: sha,
    updatedAt: 1_700_000_000_000,
    bytes: payload,
  });
  assert.equal(stored.stored, true);
  assert.equal(stored.meta?.byteLength, payload.byteLength);
  assert.equal(pair.postedToBridge.at(-1)?.transfer?.length, 1);

  const meta = await client.getBlobMeta(alice.pubkey, 'social-graph');
  assert.deepEqual(meta, {
    accountPubkey: alice.pubkey,
    namespace: 'social-graph',
    source: 'iris-social:worker-social-graph',
    graphRoot: root,
    digest,
    bytesSha256: sha,
    byteLength: payload.byteLength,
    updatedAt: 1_700_000_000_000,
  });
  assert.equal(pair.postedToApp.at(-1)?.transfer, undefined);

  const read = await client.getBlob(alice.pubkey, 'social-graph');
  assert.ok(read);
  assert.equal(read.meta.digest, digest);
  assert.deepEqual(new Uint8Array(read.bytes), payload);
  assert.equal(pair.postedToApp.at(-1)?.transfer?.length, 1);
  assert.equal(pair.appendedFrames.length, 1);
});
