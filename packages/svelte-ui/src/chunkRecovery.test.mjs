import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractEntryModuleSrc,
  installChunkRecovery,
  loadWithChunkRecovery,
  reloadIfAppUpdated,
  reloadOnControllerChange,
} from './chunkRecovery.ts';

function makeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
  };
}

function htmlResponse(html, headers = { 'content-type': 'text/html; charset=utf-8' }) {
  return new Response(html, { status: 200, headers });
}

test('extractEntryModuleSrc locates the entry module script regardless of attribute order', () => {
  assert.equal(
    extractEntryModuleSrc('<html><head><script type="module" crossorigin src="/assets/index-AAA11111.js"></script></head></html>'),
    '/assets/index-AAA11111.js',
  );
  assert.equal(
    extractEntryModuleSrc('<script src="./assets/app-BBB22222.js" type="module"></script>'),
    './assets/app-BBB22222.js',
  );
  assert.equal(extractEntryModuleSrc('<script src="/legacy.js"></script>'), null);
});

test('reloadIfAppUpdated reloads once when server entry hash changed and blocks loops for the same pair', async () => {
  const storage = makeStorage();
  let reloads = 0;
  let seenHeader = '';
  const fetchImpl = async (_url, init) => {
    seenHeader = init?.headers?.['X-Iris-Refresh-Shell'] ?? '';
    return htmlResponse('<!doctype html><script type="module" src="/assets/index-NEW22222.js"></script>');
  };

  const first = await reloadIfAppUpdated({
    documentUrl: 'https://app.iris.to/settings',
    runningEntry: 'https://app.iris.to/assets/index-OLD11111.js',
    fetchImpl,
    storage,
    reload: () => { reloads += 1; },
  });
  assert.equal(first, true);
  assert.equal(reloads, 1);
  assert.equal(seenHeader, '1');

  // Same (old, new) pair must not loop if the browser/SW failed to switch.
  const second = await reloadIfAppUpdated({
    documentUrl: 'https://app.iris.to/settings',
    runningEntry: 'https://app.iris.to/assets/index-OLD11111.js',
    fetchImpl,
    storage,
    reload: () => { reloads += 1; },
  });
  assert.equal(second, false);
  assert.equal(reloads, 1);

  // A subsequent release (NEW2 -> NEW3) reloads cleanly again.
  const third = await reloadIfAppUpdated({
    documentUrl: 'https://app.iris.to/settings',
    runningEntry: 'https://app.iris.to/assets/index-NEW22222.js',
    fetchImpl: async () => htmlResponse('<script type="module" src="/assets/index-NEW33333.js"></script>'),
    storage,
    reload: () => { reloads += 1; },
  });
  assert.equal(third, true);
  assert.equal(reloads, 2);
});

test('reloadIfAppUpdated does not reload when entry hash is unchanged, non-HTML, cross-origin, or canReload is false', async () => {
  const storage = makeStorage();
  let reloads = 0;

  assert.equal(
    await reloadIfAppUpdated({
      documentUrl: 'https://app.iris.to/',
      runningEntry: 'https://app.iris.to/assets/index-SAME1111.js',
      fetchImpl: async () => htmlResponse('<script type="module" src="/assets/index-SAME1111.js"></script>'),
      storage,
      reload: () => { reloads += 1; },
    }),
    false,
  );
  assert.equal(
    await reloadIfAppUpdated({
      documentUrl: 'https://app.iris.to/',
      runningEntry: 'https://app.iris.to/assets/index-OLD11111.js',
      fetchImpl: async () => htmlResponse('<script type="module" src="https://evil.example/index-NEW.js"></script>'),
      storage,
      reload: () => { reloads += 1; },
    }),
    false,
  );
  assert.equal(
    await reloadIfAppUpdated({
      documentUrl: 'https://app.iris.to/',
      runningEntry: 'https://app.iris.to/assets/index-OLD11111.js',
      fetchImpl: async () => htmlResponse('{"ok":true}', { 'content-type': 'application/json' }),
      storage,
      reload: () => { reloads += 1; },
    }),
    false,
  );
  assert.equal(
    await reloadIfAppUpdated({
      documentUrl: 'https://app.iris.to/',
      runningEntry: 'https://app.iris.to/assets/index-OLD11111.js',
      fetchImpl: async () => htmlResponse('<script type="module" src="/assets/index-NEW22222.js"></script>'),
      storage,
      canReload: () => false,
      reload: () => { reloads += 1; },
    }),
    false,
  );
  assert.equal(reloads, 0);
});

test('loadWithChunkRecovery retries transient failures before checking for a newer shell', async () => {
  let attempts = 0;
  let fetches = 0;
  const mod = await loadWithChunkRecovery(
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('transient network blip');
      return { ok: true };
    },
    {
      documentUrl: 'https://app.iris.to/',
      runningEntry: 'https://app.iris.to/assets/index-OLD11111.js',
      fetchImpl: async () => { fetches += 1; return htmlResponse(''); },
    },
  );
  assert.deepEqual(mod, { ok: true });
  assert.equal(attempts, 2);
  assert.equal(fetches, 0);

  // Persistent failure + newer deploy -> reloads and resolves null.
  let reloads = 0;
  const storage = makeStorage();
  const recovered = await loadWithChunkRecovery(
    async () => { throw new Error('404 old chunk'); },
    {
      documentUrl: 'https://app.iris.to/t/nostr',
      runningEntry: 'https://app.iris.to/assets/index-OLD11111.js',
      fetchImpl: async () => htmlResponse('<script type="module" src="/assets/index-NEW99999.js"></script>'),
      storage,
      reload: () => { reloads += 1; },
    },
  );
  assert.equal(recovered, null);
  assert.equal(reloads, 1);
});

test('installChunkRecovery reacts to vite:preloadError and cleans up cleanly', async () => {
  const target = new EventTarget();
  const storage = makeStorage();
  let notified = '';
  const cleanup = installChunkRecovery({
    target,
    documentUrl: 'https://app.iris.to/',
    runningEntry: 'https://app.iris.to/assets/index-OLD11111.js',
    fetchImpl: async () => htmlResponse('<script type="module" src="/assets/index-NEW55555.js"></script>'),
    storage,
    onUpdateAvailable: (next) => { notified = next; },
  });

  target.dispatchEvent(new Event('vite:preloadError'));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(notified, 'https://app.iris.to/assets/index-NEW55555.js');

  notified = '';
  cleanup();
  target.dispatchEvent(new Event('vite:preloadError'));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(notified, '');
});

test('reloadOnControllerChange rate-limits loops while allowing later deploys in long-lived tabs', () => {
  const sw = new EventTarget();
  const storage = makeStorage();
  let clock = 100_000;
  let reloads = 0;
  const stop = reloadOnControllerChange({
    serviceWorker: sw,
    storage,
    cooldownMs: 10_000,
    now: () => clock,
    reload: () => { reloads += 1; },
  });

  sw.dispatchEvent(new Event('controllerchange'));
  assert.equal(reloads, 1);

  // Immediate repeat within cooldown is suppressed.
  clock += 2_000;
  sw.dispatchEvent(new Event('controllerchange'));
  assert.equal(reloads, 1);

  // A later deploy in the same long-lived tab reloads cleanly.
  clock += 20_000;
  sw.dispatchEvent(new Event('controllerchange'));
  assert.equal(reloads, 2);

  stop();
  clock += 20_000;
  sw.dispatchEvent(new Event('controllerchange'));
  assert.equal(reloads, 2);
});
