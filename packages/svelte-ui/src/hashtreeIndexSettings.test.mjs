import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compile } from 'svelte/compiler';
import {
  areHashtreeIndexersDefault,
  areHashtreeIndexRefsDefault,
  DEFAULT_HASHTREE_EXPLORER_BASE_URL,
  formatHashtreeIndexAge,
  formatHashtreeIndexCompactNumber,
  formatHashtreeIndexCount,
  formatHashtreeIndexerShort,
  formatHashtreeIndexRefShort,
  hashtreeIndexExplorerUrl,
  hashtreeIndexSourceLabel,
  hashtreeIndexStatusLabel,
  normalizeHashtreeIndexerList,
  normalizeHashtreeIndexerNpub,
  normalizeHashtreeIndexRef,
  normalizeHashtreeIndexRefList,
  parseHashtreeIndexRef,
} from './hashtreeIndexSettings.ts';

const sampleNpub = 'npub1yscmnnadrmvape0mvgzfx9uyl267klnhzy8znsr6ysl8wtxngpqsnx6dm0';
const secondNpub = 'npub1g53mukxnjkcmr94fhryzkqutdz2ukq4ks0gvy5af25rgmwsl4ngq43drvk';
const sampleNhash = 'nhash1qqsxuw5pvyautrqxwp5famxvz9k77mw303seesy39tlske23fw490cc9yyqmqnycdaj74tak6ztgxe2xelclx8fxypx9qxt2rhl2a4vf9yx0lygsgvrny';

test('normalizes valid mutable and immutable Hashtree index refs and rejects invalid inputs', () => {
  assert.equal(
    normalizeHashtreeIndexRef(` ${sampleNpub.toUpperCase()}/nostr-event-index `),
    `${sampleNpub}/nostr-event-index`,
  );
  assert.equal(
    normalizeHashtreeIndexRef(`htree://${sampleNpub}/profile-search/`),
    `${sampleNpub}/profile-search`,
  );
  assert.equal(
    normalizeHashtreeIndexRef(sampleNhash.toUpperCase()),
    sampleNhash,
  );
  assert.equal(
    normalizeHashtreeIndexRef(`htree://${sampleNhash}/sub/index`),
    `htree://${sampleNhash}/sub/index`,
  );

  assert.equal(normalizeHashtreeIndexRef(''), null);
  assert.equal(normalizeHashtreeIndexRef(sampleNpub), null);
  assert.equal(normalizeHashtreeIndexRef(`${sampleNpub}/../secret`), null);
  assert.equal(normalizeHashtreeIndexRef('https://example.com/index'), null);
  assert.equal(normalizeHashtreeIndexRef('npub1invalid/tree'), null);

  const parsedMutable = parseHashtreeIndexRef(`${sampleNpub}/nostr-event-index`);
  assert.deepEqual(parsedMutable, {
    kind: 'mutable',
    raw: `${sampleNpub}/nostr-event-index`,
    npub: sampleNpub,
    path: 'nostr-event-index',
  });

  const parsedImmutable = parseHashtreeIndexRef(`htree://${sampleNhash}/events`);
  assert.deepEqual(parsedImmutable, {
    kind: 'immutable',
    raw: `htree://${sampleNhash}/events`,
    nhash: sampleNhash,
    path: 'events',
  });
});

test('deduplicates ref lists, checks defaults, and formats compact labels and ages', () => {
  const defaults = [`${sampleNpub}/profile-search`];
  assert.deepEqual(
    normalizeHashtreeIndexRefList([
      `${sampleNpub}/profile-search`,
      `htree://${sampleNpub.toUpperCase()}/profile-search`,
      'invalid-ref',
      sampleNhash,
    ], defaults),
    [`${sampleNpub}/profile-search`, sampleNhash],
  );
  assert.deepEqual(normalizeHashtreeIndexRefList(['invalid'], defaults), defaults);
  assert.equal(areHashtreeIndexRefsDefault([`htree://${sampleNpub}/profile-search`], defaults), true);
  assert.equal(areHashtreeIndexRefsDefault([sampleNhash], defaults), false);

  assert.equal(
    formatHashtreeIndexRefShort(`${sampleNpub}/nostr-event-index`),
    'npub1yscmnna…nx6dm0/nostr-event-index',
  );
  assert.equal(formatHashtreeIndexRefShort(sampleNhash), 'nhash1qqsxuw5p…ygsgvrny');

  const nowMs = 1_700_000_000_000;
  assert.equal(formatHashtreeIndexAge(1_700_000_000 - 20, nowMs), 'Just now');
  assert.equal(formatHashtreeIndexAge(1_700_000_000 - 600, nowMs), '10m ago');
  assert.equal(formatHashtreeIndexAge(1_700_000_000 - 7_200, nowMs), '2h ago');
  assert.equal(formatHashtreeIndexAge(1_700_000_000 - 3 * 86_400, nowMs), '3d ago');
  assert.equal(formatHashtreeIndexAge(null, nowMs), 'Unknown');
  assert.equal(formatHashtreeIndexCompactNumber(0), '0');
  assert.equal(formatHashtreeIndexCompactNumber(942), '942');
  assert.equal(formatHashtreeIndexCompactNumber(9_792), '9.8K');
  assert.equal(formatHashtreeIndexCompactNumber(125_400), '125K');
  assert.equal(formatHashtreeIndexCompactNumber(30_578_053), '30.6M');
  assert.equal(formatHashtreeIndexCount(1, 'event'), '1 event');
  assert.equal(formatHashtreeIndexCount(30_578_053, 'event'), '30.6M events');
  assert.equal(formatHashtreeIndexCount(84_237, 'entry', 'entries'), '84.2K entries');
  assert.equal(formatHashtreeIndexCount(null, 'event'), null);

  assert.equal(hashtreeIndexStatusLabel('available'), 'Available');
  assert.equal(hashtreeIndexStatusLabel('cached'), 'Cached');
  assert.equal(hashtreeIndexStatusLabel('resolving'), 'Resolving');
  assert.equal(hashtreeIndexStatusLabel('unavailable'), 'Unavailable');
  assert.equal(hashtreeIndexSourceLabel('fips'), 'Root via FIPS peer');
  assert.equal(hashtreeIndexSourceLabel('relay'), 'Root via relay');
  assert.equal(hashtreeIndexSourceLabel('cache'), 'Cached root');
  assert.equal(hashtreeIndexSourceLabel('bundled'), 'Bundled root');
  assert.equal(hashtreeIndexSourceLabel('pinned'), 'Pinned root');
  assert.equal(hashtreeIndexSourceLabel('none'), '');

  assert.equal(
    hashtreeIndexExplorerUrl(sampleNpub),
    `${DEFAULT_HASHTREE_EXPLORER_BASE_URL}/#/${sampleNpub}`,
  );
  assert.equal(
    hashtreeIndexExplorerUrl(`nostr:${sampleNpub.toUpperCase()}`),
    `${DEFAULT_HASHTREE_EXPLORER_BASE_URL}/#/${sampleNpub}`,
  );
  assert.equal(
    hashtreeIndexExplorerUrl(sampleNhash),
    `${DEFAULT_HASHTREE_EXPLORER_BASE_URL}/#/${sampleNhash}`,
  );
  assert.equal(
    hashtreeIndexExplorerUrl(`htree://${sampleNpub}/nostr-event-index`),
    `${DEFAULT_HASHTREE_EXPLORER_BASE_URL}/#/${sampleNpub}/nostr-event-index`,
  );
  assert.equal(
    hashtreeIndexExplorerUrl(`htree://${sampleNhash}/events`, 'https://drive.example/'),
    `https://drive.example/#/${sampleNhash}/events`,
  );
  assert.equal(hashtreeIndexExplorerUrl('javascript:alert(1)'), null);
  assert.equal(hashtreeIndexExplorerUrl(sampleNhash, 'javascript:alert(1)'), null);
  assert.equal(hashtreeIndexExplorerUrl(sampleNhash, 'https://user:pass@drive.example/'), null);
  assert.equal(hashtreeIndexExplorerUrl(sampleNhash, 'https://drive.example/\n'), null);
});

test('normalizes indexer npubs, deduplicates lists, and checks defaults', () => {
  assert.equal(normalizeHashtreeIndexerNpub(` ${sampleNpub.toUpperCase()} `), sampleNpub);
  assert.equal(normalizeHashtreeIndexerNpub(`nostr:${sampleNpub}`), sampleNpub);
  assert.equal(normalizeHashtreeIndexerNpub(`htree://${sampleNpub}/nostr-event-index`), sampleNpub);
  assert.equal(normalizeHashtreeIndexerNpub(`${sampleNpub}/profile-search`), sampleNpub);
  assert.equal(
    normalizeHashtreeIndexerNpub(`https://drive.iris.to/#/${sampleNpub}/nostr-event-index`),
    sampleNpub,
  );
  assert.equal(normalizeHashtreeIndexerNpub(sampleNhash), null);
  assert.equal(normalizeHashtreeIndexerNpub(`${sampleNpub}/../secret`), null);
  assert.equal(normalizeHashtreeIndexerNpub('https://drive.iris.to/no-hash'), null);

  assert.deepEqual(
    normalizeHashtreeIndexerList([
      sampleNpub.toUpperCase(),
      `htree://${sampleNpub}/nostr-event-index`,
      'invalid',
      secondNpub,
    ], [sampleNpub]),
    [sampleNpub, secondNpub],
  );
  assert.deepEqual(normalizeHashtreeIndexerList(['invalid'], [sampleNpub]), [sampleNpub]);
  assert.equal(areHashtreeIndexersDefault([`nostr:${sampleNpub}`], [sampleNpub]), true);
  assert.equal(areHashtreeIndexersDefault([sampleNpub, secondNpub], [sampleNpub]), false);
  assert.equal(formatHashtreeIndexerShort(sampleNpub), 'npub1yscmnna…nx6dm0');
});

test('exports HashtreeIndexSettings component and pure helper module cleanly', () => {
  const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const indexSource = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  const componentSource = readFileSync(new URL('./HashtreeIndexSettings.svelte', import.meta.url), 'utf8');

  assert.deepEqual(packageJson.exports['./HashtreeIndexSettings.svelte'], {
    svelte: './src/HashtreeIndexSettings.svelte',
    default: './src/HashtreeIndexSettings.svelte',
  });
  assert.deepEqual(packageJson.exports['./hashtreeIndexSettings'], {
    types: './src/hashtreeIndexSettings.ts',
    default: './dist/hashtreeIndexSettings.js',
  });
  assert.match(indexSource, /HashtreeIndexSettings\.svelte/);
  assert.match(indexSource, /hashtreeIndexSettings/);
  assert.match(componentSource, /SettingsGroup/);
  assert.match(componentSource, /hashtree-index-explore-root/);
  assert.match(componentSource, /hashtree-index-row/);

  for (const generate of ['client', 'server']) {
    const { warnings } = compile(componentSource, {
      filename: 'HashtreeIndexSettings.svelte',
      generate,
    });
    assert.deepEqual(warnings.map((warning) => warning.code), []);
  }
});
