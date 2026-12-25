import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PUBLIC_RELAYS, DEFAULT_TREE_ROOT_RELAYS, DEFAULT_HISTORY_RELAYS, DEFAULT_E2E_PRODUCTION_RELAYS, EARLIER_PUBLIC_RELAY_LISTS, RETIRED_PUBLIC_RELAYS } from './defaultRelays.ts';
import { getFileIcon } from './fileIcon.ts';
import { filterByGitignore, parseGitignore } from './gitignore.ts';
import { findPlayableMediaEntry, sniffPlayableMediaExtension } from './playableMedia.ts';
import { resolvePublishLabels } from './publishLabels.ts';
import { buildRelayStatusSnapshot, summarizeConnectivityState } from './relayStatusSnapshot.ts';

test('public relay defaults prioritize Ditto and preserve the existing relay order across consumers', () => {
  const expected = [
    'wss://relay.ditto.pub',
    'wss://relay.damus.io',
    'wss://relay.primal.net',
    'wss://relay.snort.social',
    'wss://temp.iris.to',
    'wss://vault.iris.to',
    'wss://relay.nostr.net',
  ];
  for (const relays of [DEFAULT_PUBLIC_RELAYS, DEFAULT_TREE_ROOT_RELAYS, DEFAULT_HISTORY_RELAYS, DEFAULT_E2E_PRODUCTION_RELAYS]) {
    assert.deepEqual(relays, expected);
  }
  // A relay that stopped answering is not shipped, and is named so apps can recognise older saved lists.
  assert.deepEqual(RETIRED_PUBLIC_RELAYS, ['wss://relay.nostr.band']);
  for (const retired of RETIRED_PUBLIC_RELAYS) assert.equal(expected.includes(retired), false);
  // A saved copy of an earlier shipped list is still recognisable after the defaults change.
  assert.deepEqual(EARLIER_PUBLIC_RELAY_LISTS[0], expected.slice(0, 5));
  for (const earlier of EARLIER_PUBLIC_RELAY_LISTS) {
    assert.notDeepEqual([...earlier].sort(), [...expected].sort());
    assert.equal(earlier[0], 'wss://relay.ditto.pub');
  }
  // Callers may customize their own arrays without changing another consumer's defaults.
  assert.notEqual(DEFAULT_PUBLIC_RELAYS, DEFAULT_TREE_ROOT_RELAYS);
  assert.notEqual(DEFAULT_PUBLIC_RELAYS, DEFAULT_HISTORY_RELAYS);
  assert.notEqual(DEFAULT_PUBLIC_RELAYS, DEFAULT_E2E_PRODUCTION_RELAYS);
});

test('file icons match common media and source extensions', () => {
  assert.equal(getFileIcon('cover.png'), 'i-lucide-image');
  assert.equal(getFileIcon('clip.webm'), 'i-lucide-video');
  assert.equal(getFileIcon('main.ts'), 'i-lucide-file-code');
  assert.equal(getFileIcon('archive.zip'), 'i-lucide-file-archive');
  assert.equal(getFileIcon('README'), 'i-lucide-file');
  assert.equal(getFileIcon('png'), 'i-lucide-file');
  assert.equal(getFileIcon('dir/js'), 'i-lucide-file');
});

test('publish labels preserve order and remove duplicates', () => {
  assert.deepEqual(resolvePublishLabels({
    currentLabels: ['drive', 'git'],
    explicitLabels: ['docs', 'drive'],
    includeGitLabel: true,
  }), ['drive', 'git', 'docs']);
  assert.equal(resolvePublishLabels(), undefined);
});

test('gitignore filtering honors parent directories', () => {
  const patterns = parseGitignore('node_modules/\n!important.txt\n*.log\n**/*.map\nsrc/**/*.test.ts\ntmp/**\n.env*');
  const result = filterByGitignore([
    { relativePath: 'src/index.ts' },
    { relativePath: 'src/pkg/foo.test.ts' },
    { relativePath: 'node_modules/pkg/index.js' },
    { relativePath: 'debug.log' },
    { relativePath: 'dist/bundle.js.map' },
    { relativePath: 'tmp/cache/a.txt' },
    { relativePath: 'apps/.env.local' },
    { relativePath: 'apps/my.env' },
  ], patterns);
  assert.deepEqual(result.included.map((file) => file.relativePath), ['src/index.ts', 'apps/my.env']);
  assert.deepEqual(result.excluded.map((file) => file.relativePath), [
    'src/pkg/foo.test.ts',
    'node_modules/pkg/index.js',
    'debug.log',
    'dist/bundle.js.map',
    'tmp/cache/a.txt',
    'apps/.env.local',
  ]);
});

test('gitignore filtering handles pathological wildcards, invalid classes, and empty markers safely', () => {
  const patterns = parseGitignore('!\n/\n[z-a]\n[\\]\n' + 'a*'.repeat(20) + 'b');
  const start = performance.now();
  const result = filterByGitignore([
    { relativePath: 'a'.repeat(40) + 'c' },
    { relativePath: 'normal.txt' },
  ], patterns);
  assert.ok(performance.now() - start < 250, 'pathological wildcard matching should stay fast');
  assert.deepEqual(result.included.map((file) => file.relativePath), ['a'.repeat(40) + 'c', 'normal.txt']);
});

test('relay snapshot merges configured and discovered relays', () => {
  const snapshot = buildRelayStatusSnapshot(
    ['wss://relay.example/', 'wss://backup.example'],
    [
      { url: 'wss://relay.example', connected: true },
      { url: 'ws://127.0.0.1:7777', connected: true },
      { url: 'wss://other.example', connected: false },
    ],
  );

  assert.equal(snapshot.connectedRelays, 2);
  assert.equal(snapshot.relayStatuses.get('wss://relay.example'), 'connected');
  assert.equal(snapshot.relayStatuses.get('wss://backup.example'), 'disconnected');
  assert.deepEqual(snapshot.discoveredRelays, [{ url: 'wss://other.example', status: 'disconnected' }]);
  assert.equal(snapshot.transportRelays.length, 3);
});

test('summarizeConnectivityState reports connected for relay-free P2P peers and handles connecting/offline states', () => {
  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 0, configuredRelays: 0, connectedPeers: 2 }),
    {
      status: 'connected',
      label: '2 peers (P2P)',
      totalConnections: 2,
      connectedRelays: 0,
      configuredRelays: 0,
      connectedPeers: 2,
      followsPeers: 0,
    },
  );

  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 0, configuredRelays: 0, connectedPeers: 3, followsPeers: 1 }),
    {
      status: 'connected',
      label: '1 follow, 2 other (P2P)',
      totalConnections: 3,
      connectedRelays: 0,
      configuredRelays: 0,
      connectedPeers: 3,
      followsPeers: 1,
    },
  );

  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 0, configuredRelays: 2, connectedPeers: 1, followsPeers: 5 }),
    {
      status: 'connected',
      label: '1 follow, 0 relays',
      totalConnections: 1,
      connectedRelays: 0,
      configuredRelays: 2,
      connectedPeers: 1,
      followsPeers: 1,
    },
  );

  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 2, configuredRelays: 3, connectedPeers: 1 }),
    {
      status: 'connected',
      label: '1 peer, 2 relays',
      totalConnections: 3,
      connectedRelays: 2,
      configuredRelays: 3,
      connectedPeers: 1,
      followsPeers: 0,
    },
  );

  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 1, configuredRelays: 3, connectedPeers: 0 }),
    {
      status: 'connected',
      label: '1 relay, no peers',
      totalConnections: 1,
      connectedRelays: 1,
      configuredRelays: 3,
      connectedPeers: 0,
      followsPeers: 0,
    },
  );

  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 0, configuredRelays: 3, connectedPeers: 0 }),
    {
      status: 'connecting',
      label: 'Connecting to 3 relays',
      totalConnections: 0,
      connectedRelays: 0,
      configuredRelays: 3,
      connectedPeers: 0,
      followsPeers: 0,
    },
  );

  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 0, configuredRelays: 0, connectedPeers: 0, p2pEnabled: true }),
    {
      status: 'connecting',
      label: 'Connecting to peers',
      totalConnections: 0,
      connectedRelays: 0,
      configuredRelays: 0,
      connectedPeers: 0,
      followsPeers: 0,
    },
  );

  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 0, configuredRelays: 0, connectedPeers: 0 }),
    {
      status: 'disconnected',
      label: 'No relays configured',
      totalConnections: 0,
      connectedRelays: 0,
      configuredRelays: 0,
      connectedPeers: 0,
      followsPeers: 0,
    },
  );

  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: 0, configuredRelays: 2, connectedPeers: 0, online: false }),
    {
      status: 'disconnected',
      label: 'Offline',
      totalConnections: 0,
      connectedRelays: 0,
      configuredRelays: 2,
      connectedPeers: 0,
      followsPeers: 0,
    },
  );

  // Clamps negative and non-finite inputs safely.
  assert.deepEqual(
    summarizeConnectivityState({ connectedRelays: -1, configuredRelays: Number.NaN, connectedPeers: -2 }),
    {
      status: 'disconnected',
      label: 'No relays configured',
      totalConnections: 0,
      connectedRelays: 0,
      configuredRelays: 0,
      connectedPeers: 0,
      followsPeers: 0,
    },
  );
});

test('playableMedia prefers ranked video filenames, breaks ties consistently, and sniffs containers', () => {
  assert.equal(
    findPlayableMediaEntry([
      { name: 'README.md' },
      { name: 'clip-b.mp4' },
      { name: 'clip-a.mp4' },
      { name: 'video.webm' },
    ])?.name,
    'video.webm',
  );
  assert.equal(
    findPlayableMediaEntry([
      { name: 'clip-b.mp4' },
      { name: 'clip-a.mp4' },
    ])?.name,
    'clip-a.mp4',
  );
  assert.equal(findPlayableMediaEntry([{ name: 'video.custom' }])?.name, 'video.custom');
  assert.equal(findPlayableMediaEntry([{ name: 'notes.txt' }]), undefined);

  const enc = (s) => new TextEncoder().encode(s);
  assert.equal(sniffPlayableMediaExtension(enc('\x00\x00\x00\x18ftypisom')), '.mp4');
  assert.equal(sniffPlayableMediaExtension(enc('\x00\x00\x00\x18ftypM4A ')), '.m4a');
  assert.equal(sniffPlayableMediaExtension(enc('\x00\x00\x00\x18ftypqt  ')), '.mov');
  assert.equal(sniffPlayableMediaExtension(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x77, 0x65, 0x62, 0x6d])), '.webm');
  assert.equal(sniffPlayableMediaExtension(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x6d, 0x6b, 0x76])), '.mkv');
  assert.equal(sniffPlayableMediaExtension(enc('OggS')), '.ogg');
  assert.equal(sniffPlayableMediaExtension(enc('fLaC')), '.flac');
  assert.equal(sniffPlayableMediaExtension(enc('RIFF\x00\x00\x00\x00WAVE')), '.wav');
  assert.equal(sniffPlayableMediaExtension(enc('ID3')), '.mp3');
});
