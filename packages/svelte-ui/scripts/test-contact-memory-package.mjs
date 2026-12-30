import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fixture = mkdtempSync(join(tmpdir(), 'iris-contact-memory-package-'));
try {
  execFileSync('pnpm', ['build'], {stdio: 'inherit'});
  const packed = JSON.parse(execFileSync('pnpm', ['pack', '--json', '--pack-destination', fixture], {encoding: 'utf8'}));
  const target = join(fixture, 'node_modules/@iris/svelte-ui');
  mkdirSync(target, {recursive: true});
  execFileSync('tar', ['-xzf', packed.filename, '--strip-components=1', '-C', target]);
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { emptyContactMemory, observeContactName } from '@iris/svelte-ui/contactMemory';
    import { createContactMemoryStore } from '@iris/svelte-ui/contactMemoryStore';
    import { extractEntryModuleSrc, installChunkRecovery, reloadOnControllerChange } from '@iris/svelte-ui/chunkRecovery';
    import { normalizeHashtreeIndexRef, hashtreeIndexStatusLabel } from '@iris/svelte-ui/hashtreeIndexSettings';
    import { getPublishableWriteBlossomUrls, partitionDiscoveredBlossomServers } from '@iris/svelte-ui/blossomServersSettings';
    import { containsSecretKey, isImmediateKeyInput } from '@iris/svelte-ui/authInput';
    import { normalizeIdentityCreateRequest } from '@iris/svelte-ui/identityRecovery';
    import { htreeImageThumbBucketPx, isHtreeImageUrl, sanitizeHtreeImageUrl } from '@iris/svelte-ui/htreeImage';
    assert.equal(observeContactName(emptyContactMemory(), 'Alice').accepted_name, 'Alice');
    const data = new Map();
    const store = createContactMemoryStore({getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v)});
    store.remember('a'.repeat(64), 'b'.repeat(64), 'Bob');
    assert.equal(store.get('a'.repeat(64), 'b'.repeat(64)).accepted_name, 'Bob');
    assert.equal(extractEntryModuleSrc('<script type="module" src="/assets/index-12345678.js"></script>'), '/assets/index-12345678.js');
    assert.equal(typeof installChunkRecovery, 'function');
    assert.equal(typeof reloadOnControllerChange, 'function');
    assert.equal(
      normalizeHashtreeIndexRef('htree://npub1yscmnnadrmvape0mvgzfx9uyl267klnhzy8znsr6ysl8wtxngpqsnx6dm0/nostr-event-index'),
      'npub1yscmnnadrmvape0mvgzfx9uyl267klnhzy8znsr6ysl8wtxngpqsnx6dm0/nostr-event-index',
    );
    assert.equal(hashtreeIndexStatusLabel('available'), 'Available');
    assert.deepEqual(
      getPublishableWriteBlossomUrls([{ url: 'https://upload.iris.to/', write: true }]),
      ['https://upload.iris.to'],
    );
    assert.deepEqual(
      partitionDiscoveredBlossomServers([{ url: 'https://upload.iris.to' }], ['https://my.example.com/']).uniqueDiscovered,
      ['https://my.example.com'],
    );
    assert.equal(containsSecretKey('nsec14w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4s5l3rd9'), true);
    assert.equal(isImmediateKeyInput('nsec14w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4s5l3rd9'), true);
    assert.throws(() => normalizeIdentityCreateRequest({ name: 'nsec1test' }), /not a secret key/i);
    assert.equal(isHtreeImageUrl('htree://nhash1qqsyf9e9lzwa60evkuewc8rxygfcquv7uq2ye4ezdg8mpaq7wxff24q9yyq4u0fc9k6dmq74n2jhgfun444hjq6qn6r9eqauh32gx5zf7ppmc9gufux7q/a.png'), true);
    assert.equal(sanitizeHtreeImageUrl('htree://nhash1qqsyf9e9lzwa60evkuewc8rxygfcquv7uq2ye4ezdg8mpaq7wxff24q9yyq4u0fc9k6dmq74n2jhgfun444hjq6qn6r9eqauh32gx5zf7ppmc9gufux7q/a.svg'), '');
    assert.equal(htreeImageThumbBucketPx(48, 48, 2), 128);
    console.log('Packed svelte-ui TS subpath imports pass in Node');
  `], {cwd: fixture, stdio: 'inherit'});
} finally {
  rmSync(fixture, {recursive: true, force: true});
}
