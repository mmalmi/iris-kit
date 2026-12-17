import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compile } from 'svelte/compiler';
import {
  areBlossomServersDefault,
  BLOSSOM_SERVER_LIST_KIND,
  buildBlossomServerListTemplate,
  formatBlossomBytes,
  formatBlossomFailureSummary,
  formatBlossomHostLabel,
  formatBlossomPublishStatusMessage,
  getBlossomServerHealth,
  getPublishableWriteBlossomUrls,
  mergeBlossomServersForPublish,
  normalizeBlossomServerUrl,
  partitionDiscoveredBlossomServers,
  sanitizePublishableBlossomUrl,
} from './blossomServersSettings.ts';

test('normalizes local Blossom URLs and strictly sanitizes publishable BUD-03 URLs', () => {
  assert.equal(normalizeBlossomServerUrl('upload.iris.to/'), 'https://upload.iris.to');
  assert.equal(normalizeBlossomServerUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080');
  assert.equal(normalizeBlossomServerUrl('https://user:pass@upload.iris.to'), null);
  assert.equal(normalizeBlossomServerUrl('https://upload.iris.to?a=1'), null);

  assert.equal(sanitizePublishableBlossomUrl('https://blossom.primal.net///'), 'https://blossom.primal.net');
  assert.equal(sanitizePublishableBlossomUrl('http://blossom.primal.net'), null);
  assert.equal(sanitizePublishableBlossomUrl('https://127.0.0.1:8080'), null);
  assert.equal(sanitizePublishableBlossomUrl('https://192.168.1.10'), null);
  assert.equal(sanitizePublishableBlossomUrl('https://intranet'), null);
  assert.equal(
    sanitizePublishableBlossomUrl('http://127.0.0.1:18780/', { allowLoopbackHttp: true }),
    'http://127.0.0.1:18780',
  );
});

test('selects write servers, merges safely for publish, builds kind 10063 template, and partitions discovered servers', () => {
  const configured = [
    { url: 'https://cdn.iris.to', read: true, write: false },
    { url: 'https://upload.iris.to/', read: false, write: true },
    { url: 'http://127.0.0.1:8080', read: true, write: true },
  ];

  assert.deepEqual(getPublishableWriteBlossomUrls(configured), ['https://upload.iris.to']);
  assert.deepEqual(
    getPublishableWriteBlossomUrls(configured, { includeReadOnly: true }),
    ['https://cdn.iris.to', 'https://upload.iris.to'],
  );

  const merged = mergeBlossomServersForPublish(
    ['https://blossom.primal.net/', 'http://127.0.0.1:8080'],
    ['https://upload.iris.to/', 'https://blossom.primal.net'],
  );
  assert.deepEqual(merged, ['https://blossom.primal.net', 'https://upload.iris.to']);

  const template = buildBlossomServerListTemplate(merged, {
    createdAt: 1000,
    latestExistingCreatedAt: 1050,
  });
  assert.deepEqual(template, {
    kind: BLOSSOM_SERVER_LIST_KIND,
    created_at: 1051,
    tags: [
      ['alt', 'File servers used by the user'],
      ['server', 'https://blossom.primal.net'],
      ['server', 'https://upload.iris.to'],
    ],
    content: '',
  });

  const partition = partitionDiscoveredBlossomServers(configured, [
    'https://upload.iris.to/',
    'https://my-blossom.example.com/',
    'http://127.0.0.1:9999',
  ]);
  assert.deepEqual(partition.uniqueDiscovered, ['https://my-blossom.example.com']);
  assert.deepEqual([...partition.matchedConfiguredUrls], ['https://upload.iris.to']);

  assert.equal(areBlossomServersDefault(configured, configured), true);
  assert.equal(areBlossomServersDefault(configured, configured.slice(0, 1)), false);
});

test('formats server labels, byte counters, health/failure summaries, and publish messages', () => {
  assert.equal(formatBlossomHostLabel('https://upload.iris.to/'), 'upload.iris.to');
  assert.equal(formatBlossomHostLabel('https://example.com/blossom/'), 'example.com/blossom');
  assert.equal(formatBlossomBytes(0), '0 B');
  assert.equal(formatBlossomBytes(1536), '1.5 KB');
  assert.equal(formatBlossomBytes(2 * 1024 * 1024), '2 MB');

  assert.equal(getBlossomServerHealth(undefined), 'idle');
  assert.equal(getBlossomServerHealth({ url: 'https://a.example', bytesSent: 500 }), 'ok');
  assert.equal(getBlossomServerHealth({ url: 'https://a.example', failed: 2, lastError: '403 Forbidden' }), 'error');
  assert.equal(
    formatBlossomFailureSummary({ url: 'https://a.example', failed: 2, lastError: '403 Forbidden' }),
    '2 failed · 403 Forbidden',
  );
  assert.equal(
    formatBlossomPublishStatusMessage({ servers: ['https://a.example', 'https://b.example'], preservedExistingCount: 1 }),
    'Published 2 servers to Nostr (kind 10063) (kept 1 existing).',
  );
});

test('exports BlossomServersSettings component and pure helper module cleanly', () => {
  const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const indexSource = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  const componentSource = readFileSync(new URL('./BlossomServersSettings.svelte', import.meta.url), 'utf8');

  assert.deepEqual(packageJson.exports['./BlossomServersSettings.svelte'], {
    svelte: './src/BlossomServersSettings.svelte',
    default: './src/BlossomServersSettings.svelte',
  });
  assert.deepEqual(packageJson.exports['./blossomServersSettings'], {
    types: './src/blossomServersSettings.ts',
    default: './dist/blossomServersSettings.js',
  });
  assert.match(indexSource, /BlossomServersSettings\.svelte/);
  assert.match(indexSource, /blossomServersSettings/);
  assert.match(componentSource, /settings-blossom-discovered-row/);
  assert.match(componentSource, /publish-blossom-list-button/);

  for (const generate of ['client', 'server']) {
    const { warnings } = compile(componentSource, {
      filename: 'BlossomServersSettings.svelte',
      generate,
    });
    assert.deepEqual(warnings.map((warning) => warning.code), []);
  }
});
