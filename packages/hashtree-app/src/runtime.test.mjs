import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSyntheticPlayableMediaFileName,
  findPlayableMediaEntry,
  isAudioMediaFileName,
  isPlayableMediaFileName,
  isVideoMediaFileName,
  sniffPlayableMediaExtension,
} from './playableMedia.ts';
import { buildImmutableFileRequest, buildMutableFileRequest } from './swFileRequest.ts';
import { createSequentialStreamWriter } from './sequentialStreamWriter.ts';
import { lookupWorkerPort, waitForWorkerPort } from './swWorkerPort.ts';
import {
  addHtreeSecurityHeaders,
  guessSafeHtreeMimeType,
  hardenHtreeResponseHeaders,
  isActiveHtreeMimeType,
} from './swResponseHeaders.ts';
import { createSwFileBridge } from './swFileBridge.ts';
import {
  TransportUsageLedger,
  createTransportUsageStore,
  getTransportUsageTotals,
  transportUsageStatesEqual,
} from './transportUsage.ts';
import { getQueryParamsFromHash, matchRoute } from './router.ts';

test('playableMedia classifies, prioritizes, and sniffs common media containers', () => {
  assert.equal(isPlayableMediaFileName('clip.mp4'), true);
  assert.equal(isVideoMediaFileName('clip.mp4'), true);
  assert.equal(isAudioMediaFileName('track.opus'), true);
  assert.equal(isPlayableMediaFileName('readme.md'), false);
  assert.equal(
    findPlayableMediaEntry([{ name: 'a.mkv' }, { name: 'video.mp4' }, { name: 'notes.txt' }])?.name,
    'video.mp4',
  );
  const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  assert.equal(sniffPlayableMediaExtension(mp4), '.mp4');
  assert.equal(buildSyntheticPlayableMediaFileName(mp4), 'video.mp4');
});

test('swFileRequest parses byte ranges for mutable and immutable file requests', () => {
  const mutable = buildMutableFileRequest({
    requestId: 'req-1',
    npub: 'npub1example',
    treeName: 'videos',
    filePath: 'video.mp4',
    rangeHeader: 'bytes=100-199',
    mimeType: 'video/mp4',
    forceDownload: false,
  });
  assert.equal(mutable.start, 100);
  assert.equal(mutable.end, 199);
  assert.equal(mutable.npub, 'npub1example');

  const immutable = buildImmutableFileRequest({
    requestId: 'req-2',
    nhash: 'nhash1example',
    filePath: 'clip.webm',
    rangeHeader: null,
    mimeType: 'video/webm',
    forceDownload: true,
  });
  assert.equal(immutable.start, 0);
  assert.equal(immutable.end, undefined);
  assert.equal(immutable.download, true);
});

test('sequentialStreamWriter preserves chunk order and propagates reader cancellation via writer.closed', async () => {
  const written = [];
  let rejectClosed;
  const closedPromise = new Promise((_resolve, reject) => {
    rejectClosed = reject;
  });
  const errors = [];
  let closedCount = 0;

  const streamWriter = createSequentialStreamWriter({
    writer: {
      async write(chunk) {
        written.push(chunk[0]);
      },
      async close() {},
      async abort() {},
      closed: closedPromise,
    },
    onError: (error) => errors.push(error),
    onClosed: () => {
      closedCount += 1;
    },
  });

  streamWriter.enqueue(new Uint8Array([1]));
  streamWriter.enqueue(new Uint8Array([2]));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(written, [1, 2]);

  rejectClosed(new Error('reader cancelled'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  streamWriter.enqueue(new Uint8Array([3]));
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.deepEqual(written, [1, 2]);
  assert.equal(errors.length, 1);
  assert.equal(closedCount, 1);
});

test('swWorkerPort resolves immediately on event-driven subscription wakeup', async () => {
  let registered = null;
  let listener = null;

  const waitPromise = waitForWorkerPort(
    () => lookupWorkerPort({ byClientId: new Map(), byClientKey: new Map(), defaultPort: registered }),
    {
      timeoutMs: 2000,
      intervalMs: 500,
      subscribe(onUpdate) {
        listener = onUpdate;
        return () => {
          listener = null;
        };
      },
    },
  );

  registered = 'port-1';
  listener?.();

  assert.equal(await waitPromise, 'port-1');
  assert.equal(listener, null);
});

test('swResponseHeaders downgrades active document MIME types, guards SVG by destination, and sanitizes Content-Disposition', () => {
  for (const activeType of [
    'text/html; charset=utf-8',
    'application/xhtml+xml',
    'application/xml',
    'text/xml',
    'text/xsl',
    'application/xslt+xml',
    'application/javascript',
    'text/javascript',
    'text/cache-manifest',
  ]) {
    const raw = new Response('<script>alert(1)</script>', {
      status: 200,
      headers: {
        'Content-Type': activeType,
        'Access-Control-Allow-Origin': '*',
        'Content-Disposition': 'attachment; filename="bad\\"/name;evil.html"',
      },
    });
    const hardened = addHtreeSecurityHeaders(raw);
    assert.equal(isActiveHtreeMimeType(activeType), true);
    assert.equal(hardened.headers.get('Content-Type'), 'application/octet-stream');
    assert.equal(hardened.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(hardened.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
    assert.equal(hardened.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(hardened.headers.get('Content-Security-Policy'), "sandbox; default-src 'none'");
    assert.equal(hardened.headers.get('Content-Disposition'), 'attachment; filename="bad___name_evil.html"');
  }

  const inlineSvg = addHtreeSecurityHeaders(new Response('<svg/>', {
    status: 200,
    headers: { 'Content-Type': 'image/svg+xml' },
  }), { requestDestination: 'image', requestMode: 'no-cors' });
  assert.equal(inlineSvg.headers.get('Content-Type'), 'image/svg+xml');
  assert.match(inlineSvg.headers.get('Content-Security-Policy') ?? '', /^sandbox; default-src 'none'/);
  assert.equal(inlineSvg.headers.get('Content-Disposition'), null);

  const navigatedSvg = addHtreeSecurityHeaders(new Response('<svg/>', {
    status: 200,
    headers: { 'Content-Type': 'image/svg+xml' },
  }), { requestDestination: 'document', requestMode: 'navigate' });
  assert.equal(navigatedSvg.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(navigatedSvg.headers.get('Content-Disposition'), 'attachment');

  const binaryHeaders = new Headers({ 'Content-Type': 'application/octet-stream' });
  hardenHtreeResponseHeaders(binaryHeaders);
  assert.equal(binaryHeaders.get('Content-Security-Policy'), "script-src 'none'; frame-ancestors 'self'");

  assert.equal(guessSafeHtreeMimeType('index.html'), 'application/octet-stream');
  assert.equal(guessSafeHtreeMimeType('vector.svg'), 'application/octet-stream');
  assert.equal(guessSafeHtreeMimeType('app.js'), 'application/octet-stream');
  assert.equal(guessSafeHtreeMimeType('feed.xml'), 'application/octet-stream');
  assert.equal(guessSafeHtreeMimeType('photo.png?v=1'), 'image/png');
  assert.equal(guessSafeHtreeMimeType('doc.pdf'), 'application/pdf');
});

test('swFileBridge registers worker ports, notifies waiters immediately, and serves streamed responses', async () => {
  let messageHandler = null;
  const selfScope = {
    clients: {
      async get() {
        return undefined;
      },
      async matchAll() {
        return [];
      },
    },
    addEventListener(type, listener) {
      if (type === 'message') messageHandler = listener;
    },
  };

  const bridge = createSwFileBridge({
    selfScope,
    portTimeoutMs: 2000,
    streamInactivityTimeoutMs: 2000,
    portRegistrationWaitMs: 1000,
    portRegistrationRetryWaitMs: 500,
    portRegistrationIntervalMs: 50,
  });
  bridge.registerMessageHandler();

  const { port1, port2 } = new MessageChannel();
  port2.onmessage = (event) => {
    const req = event.data;
    port2.postMessage({
      type: 'headers',
      requestId: req.requestId,
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
    port2.postMessage({
      type: 'chunk',
      requestId: req.requestId,
      data: new TextEncoder().encode('hello world'),
    });
    port2.postMessage({ type: 'done', requestId: req.requestId });
  };

  const servePromise = bridge.serveFile(
    buildImmutableFileRequest({
      requestId: 'r-stream',
      nhash: 'nhash1test',
      filePath: 'hello.txt',
      rangeHeader: null,
      mimeType: 'text/plain',
      forceDownload: false,
    }),
    'client-1',
    'key-1',
  );

  // Register port asynchronously after serveFile starts waiting.
  queueMicrotask(() => {
    messageHandler?.({
      data: { type: 'REGISTER_WORKER_PORT', clientId: 'client-1', clientKey: 'key-1', port: port1 },
      ports: [port1],
      source: null,
    });
  });

  const response = await servePromise;
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
  assert.equal(await response.text(), 'hello world');
  port1.close();
  port2.close();
});

test('TransportUsageLedger supports custom storageKey, batched writes, and skips idle rewrites', () => {
  const backing = new Map();
  let writes = 0;
  const storage = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => {
      writes += 1;
      backing.set(k, v);
    },
    removeItem: (k) => backing.delete(k),
  };

  const ledger = new TransportUsageLedger(storage, 'test-app:transport-usage:v1');
  assert.equal(
    ledger.recordSources([
      { sourceKey: 'relay:a', transport: 'relay', bytesSent: 100, bytesReceived: 250 },
      { sourceKey: 'blossom:total', transport: 'blossom', bytesSent: 50, bytesReceived: 500 },
    ], 1000),
    true,
  );
  assert.equal(writes, 1);
  assert.equal(backing.has('test-app:transport-usage:v1'), true);

  // Identical poll should not rewrite storage or bump revision within 1 hour.
  const revBefore = ledger.revision;
  assert.equal(
    ledger.recordSources([
      { sourceKey: 'relay:a', transport: 'relay', bytesSent: 100, bytesReceived: 250 },
    ], 2000),
    false,
  );
  assert.equal(writes, 1);
  assert.equal(ledger.revision, revBefore);

  // Retention refresh after 1 hour writes updated timestamp without changing byte totals.
  const refreshAt = 1000 + 60 * 60 * 1000;
  ledger.recordSource('relay:a', 'relay', 100, 250, refreshAt);
  assert.equal(writes, 2);

  // Delta updates both session and lifetime.
  ledger.recordSource('relay:a', 'relay', 140, 350, refreshAt + 1000);
  const totals = getTransportUsageTotals(ledger.snapshot());
  assert.equal(totals.session.bytesSent, 40);
  assert.equal(totals.session.bytesReceived, 100);
  assert.equal(totals.lifetime.bytesSent, 190);
  assert.equal(totals.lifetime.bytesReceived, 850);

  // skipZeroInitialSample skips unseen 0-byte polls and still counts subsequent session growth.
  let idleWrites = 0;
  const idleLedger = new TransportUsageLedger(
    { getItem: () => null, setItem: () => { idleWrites += 1; }, removeItem: () => {} },
    { skipZeroInitialSample: true, sourceRefreshIntervalMs: Number.POSITIVE_INFINITY },
  );
  assert.equal(idleLedger.recordSources([{ sourceKey: 'peer:1', transport: 'webrtc', bytesSent: 0, bytesReceived: 0 }], 1000), false);
  assert.equal(idleWrites, 0);
  assert.equal(idleLedger.recordSources([{ sourceKey: 'peer:1', transport: 'webrtc', bytesSent: 50, bytesReceived: 75 }], 2000), true);
  assert.equal(idleWrites, 1);
  assert.equal(idleLedger.snapshot().session.webrtc.bytesSent, 50);
  assert.equal(idleLedger.snapshot().lifetime.webrtc.bytesReceived, 75);
});

test('createTransportUsageStore skips redundant notifications on idle peer snapshots and retention refreshes', () => {
  const backing = new Map();
  let writes = 0;
  const storage = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => {
      writes += 1;
      backing.set(k, v);
    },
    removeItem: (k) => backing.delete(k),
  };

  const store = createTransportUsageStore({
    storage,
    storageKey: 'test-store:transport-usage:v1',
    sourceRefreshIntervalMs: 1000,
  });

  const notifications = [];
  const unsubscribe = store.subscribe((state) => {
    notifications.push(state);
  });
  // Initial Svelte subscribe invocation.
  assert.equal(notifications.length, 1);

  // Unseen zero-byte idle peers must not notify subscribers.
  store.syncPeers([{ id: 'peer-a', transport: 'webrtc', bytesSent: 0, bytesReceived: 0 }], 100);
  assert.equal(notifications.length, 1);

  // Repeated identical peer snapshot skips storage writes and notifications.
  const writesAfterIdle = writes;
  store.syncPeers([{ id: 'peer-a', transport: 'webrtc', bytesSent: 0, bytesReceived: 0 }], 200);
  assert.equal(writes, writesAfterIdle);
  assert.equal(notifications.length, 1);

  // Non-zero transfer notifies once and updates both session and lifetime.
  store.syncPeers([{ id: 'peer-a', transport: 'webrtc', bytesSent: 120, bytesReceived: 340 }], 300);
  assert.equal(notifications.length, 2);
  assert.equal(store.getState().session.webrtc.bytesSent, 120);
  assert.equal(store.getState().lifetime.webrtc.bytesReceived, 340);

  // Unchanged non-zero snapshot within refresh interval does not write or notify.
  const writesAfterTransfer = writes;
  store.syncPeers([{ id: 'peer-a', transport: 'webrtc', bytesSent: 120, bytesReceived: 340 }], 500);
  assert.equal(writes, writesAfterTransfer);
  assert.equal(notifications.length, 2);

  // Retention refresh after interval refreshes storage without notifying subscribers (0 delta).
  store.syncPeers([{ id: 'peer-a', transport: 'webrtc', bytesSent: 120, bytesReceived: 340 }], 1400);
  assert.equal(writes, writesAfterTransfer + 1);
  assert.equal(notifications.length, 2);

  // Reloading a second store from persisted storage with unchanged peer stats does not notify.
  const reloaded = createTransportUsageStore({
    storage,
    storageKey: 'test-store:transport-usage:v1',
    sourceRefreshIntervalMs: 1000,
  });
  let reloadedNotifies = 0;
  const unsubReloaded = reloaded.subscribe(() => {
    reloadedNotifies += 1;
  });
  assert.equal(reloadedNotifies, 1);
  reloaded.syncPeers([{ id: 'peer-a', transport: 'webrtc', bytesSent: 120, bytesReceived: 340 }], 1500);
  assert.equal(reloadedNotifies, 1);
  assert.equal(transportUsageStatesEqual(reloaded.getState(), reloaded.getState()), true);
  unsubReloaded();

  // clearLifetime resets state and notifies once; repeating clearLifetime while already zero does not re-notify.
  store.clearLifetime();
  assert.equal(notifications.length, 3);
  assert.equal(store.getState().lifetime.webrtc.bytesSent, 0);
  store.clearLifetime();
  assert.equal(notifications.length, 3);

  // After clearLifetime, syncing the same peer bytes again is treated as fresh and notifies.
  store.syncPeers([{ id: 'peer-a', transport: 'webrtc', bytesSent: 120, bytesReceived: 340 }], 1600);
  assert.equal(notifications.length, 4);
  assert.equal(store.getState().lifetime.webrtc.bytesSent, 120);

  unsubscribe();
});

test('router helpers match params, optional segments, wildcards, and hash query strings', () => {
  assert.deepEqual(matchRoute('/:npub/:tree/:path*', '/npub1abc/my%20tree/dir/file%201.txt'), {
    npub: 'npub1abc',
    tree: 'my tree',
    path: 'dir/file 1.txt',
  });
  assert.deepEqual(matchRoute('/users/:npub?', '/users'), {});
  assert.equal(matchRoute('/users/:npub', '/other/1'), null);
  assert.equal(getQueryParamsFromHash('#/repo?tab=issues&page=2').get('tab'), 'issues');
});
