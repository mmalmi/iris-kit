import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_IMGPROXY_CONFIG,
  IMGPROXY_SETTINGS_STORAGE_KEY,
  generateProxyUrl,
  getCachedImgProxyUrl,
  loadImgProxySettings,
  normalizeImgProxySettings,
  resolveImgProxyUrl,
  saveImgProxySettings,
} from './imgproxy.ts';

test('generateProxyUrl signs and sizes remote image URLs', async () => {
  const url = await generateProxyUrl('https://m.primal.net/LwhG.jpg', {
    width: 40,
    height: 40,
    square: true,
  });

  assert.match(url, /^https:\/\/imgproxy\.iris\.to\//);
  assert.match(url, /\/rs:fill:40:40\/dpr:2\//);
  assert.ok(!url.includes('m.primal.net/LwhG.jpg'));
});

test('generateProxyUrl leaves local and already proxied URLs alone', async () => {
  assert.equal(await generateProxyUrl('/avatar.png'), '/avatar.png');
  assert.equal(await generateProxyUrl('data:image/png;base64,abc'), 'data:image/png;base64,abc');
  assert.equal(await generateProxyUrl(`${DEFAULT_IMGPROXY_CONFIG.url}/sig/path`), `${DEFAULT_IMGPROXY_CONFIG.url}/sig/path`);
});

test('resolveImgProxyUrl respects disabled settings', async () => {
  assert.equal(
    await resolveImgProxyUrl('https://example.com/avatar.png', { width: 32 }, { enabled: false }),
    'https://example.com/avatar.png',
  );
});

test('imgproxy settings normalize and persist defaults', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };

  const saved = saveImgProxySettings({ url: ' https://proxy.example ', enabled: false }, storage);
  assert.equal(saved.url, 'https://proxy.example');
  assert.equal(saved.key, DEFAULT_IMGPROXY_CONFIG.key);
  assert.equal(saved.enabled, false);
  assert.equal(JSON.parse(values.get(IMGPROXY_SETTINGS_STORAGE_KEY)).url, 'https://proxy.example');
  assert.deepEqual(loadImgProxySettings(storage), saved);
  assert.equal(normalizeImgProxySettings({ fallbackToOriginal: true }).fallbackToOriginal, true);
});

test('imgproxy rejects unsafe schemes, protocol-relative URLs, and origin-prefix lookalikes', async () => {
  assert.equal(await generateProxyUrl('javascript:alert(1)'), '');
  assert.equal(await generateProxyUrl('file:///etc/passwd'), '');
  assert.equal(await generateProxyUrl('//evil.example/a.png'), '');
  assert.equal(await generateProxyUrl('/\\evil.example/a.png'), '');
  assert.equal(await generateProxyUrl('https://user:pass@example.com/a.png'), '');
  assert.equal(await generateProxyUrl('https://example.com/a.png\n'), '');
  assert.equal(await resolveImgProxyUrl('javascript:alert(1)', {}, { enabled: false }), '');
  assert.equal(await resolveImgProxyUrl('/\\evil.example/a.png', {}, { enabled: false }), '');
  assert.equal(await resolveImgProxyUrl('https://user:pass@example.com/a.png', {}, { enabled: false }), '');
  assert.equal(await resolveImgProxyUrl('https://example.com/a.png\n', {}, { enabled: false }), '');

  const lookalike = 'https://imgproxy.iris.to.evil.example/avatar.png';
  const proxied = await generateProxyUrl(lookalike, { width: 32 });
  assert.match(proxied, /^https:\/\/imgproxy\.iris\.to\//);
  assert.notEqual(proxied, lookalike);

  assert.equal(
    normalizeImgProxySettings({ url: 'javascript:alert(1)', key: 'not-hex', salt: 'abc' }).url,
    DEFAULT_IMGPROXY_CONFIG.url,
  );
});

test('getCachedImgProxyUrl returns pass-through and cached signed URLs synchronously', async () => {
  const freshUrl = 'https://cdn.example/sync-cache-check.png';
  assert.equal(getCachedImgProxyUrl('/local.png'), '/local.png');
  assert.equal(getCachedImgProxyUrl('data:image/png;base64,abc'), 'data:image/png;base64,abc');
  assert.equal(getCachedImgProxyUrl('javascript:alert(1)'), '');
  assert.equal(getCachedImgProxyUrl(freshUrl, { width: 48 }, { enabled: false }), freshUrl);
  assert.equal(getCachedImgProxyUrl(freshUrl, { width: 48 }), null);

  const signed = await resolveImgProxyUrl(freshUrl, { width: 48 });
  assert.equal(getCachedImgProxyUrl(freshUrl, { width: 48 }), signed);
});

test('loadImgProxySettings cache invalidates when underlying storage changes externally', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };

  saveImgProxySettings({ url: 'https://proxy-one.example', enabled: true }, storage);
  const first = loadImgProxySettings(storage);
  assert.equal(first.url, 'https://proxy-one.example');
  // Mutating the returned object must not corrupt the cached settings.
  first.url = 'https://mutated.example';
  assert.equal(loadImgProxySettings(storage).url, 'https://proxy-one.example');

  // External write directly to storage invalidates the cache immediately.
  values.set(IMGPROXY_SETTINGS_STORAGE_KEY, JSON.stringify({ url: 'https://proxy-two.example', enabled: false }));
  const updated = loadImgProxySettings(storage);
  assert.equal(updated.url, 'https://proxy-two.example');
  assert.equal(updated.enabled, false);
});
