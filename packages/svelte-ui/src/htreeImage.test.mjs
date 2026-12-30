import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearHtreeImageCache,
  formatHtreeImageUrl,
  getCachedHtreeImageUrl,
  htreeImageThumbBucketPx,
  isHtreeImageUrl,
  parseHtreeImageRef,
  resolveHtreeImageUrl,
  sanitizeHtreeImageUrl,
  setHtreeImageLoader,
  sniffRasterImageMime,
  subscribeHtreeImageLoader,
} from '../dist/htreeImage.js';

const SAMPLE_NHASH = 'nhash1qqsyf9e9lzwa60evkuewc8rxygfcquv7uq2ye4ezdg8mpaq7wxff24q9yyq4u0fc9k6dmq74n2jhgfun444hjq6qn6r9eqauh32gx5zf7ppmc9gufux7q';
const TINY_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

test('parseHtreeImageRef and sanitizeHtreeImageUrl accept raster htree/nhash links and reject SVG/unsafe inputs', () => {
  assert.equal(isHtreeImageUrl(`htree://${SAMPLE_NHASH}/face.png`), true);
  assert.equal(isHtreeImageUrl(`nhash://${SAMPLE_NHASH}/face.jpg`), true);
  assert.equal(isHtreeImageUrl('https://cdn.iris.to/a.png'), false);

  const parsed = parseHtreeImageRef(`nhash://${SAMPLE_NHASH}/my%20avatar.webp`);
  assert.deepEqual(parsed, {
    nhash: SAMPLE_NHASH,
    filename: 'my avatar.webp',
    mimeType: 'image/webp',
    canonical: `htree://${SAMPLE_NHASH}/my%20avatar.webp`,
  });
  assert.equal(sanitizeHtreeImageUrl(`htree://${SAMPLE_NHASH}`), `htree://${SAMPLE_NHASH}`);
  assert.equal(sanitizeHtreeImageUrl(`htree://${SAMPLE_NHASH}/evil.svg`), '');
  assert.equal(sanitizeHtreeImageUrl(`htree://${SAMPLE_NHASH}/../a.png`), '');
  assert.equal(sanitizeHtreeImageUrl('htree://not-an-nhash/a.png'), '');
  assert.equal(formatHtreeImageUrl(SAMPLE_NHASH, 'dir/pic.png', 'image/png'), `htree://${SAMPLE_NHASH}/pic.png`);
  assert.equal(formatHtreeImageUrl(SAMPLE_NHASH, 'bad.svg', 'image/webp'), `htree://${SAMPLE_NHASH}/bad.webp`);
});

test('sniffRasterImageMime detects safe raster images and rejects SVG/text', () => {
  assert.equal(sniffRasterImageMime(TINY_PNG), 'image/png');
  assert.equal(sniffRasterImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffRasterImageMime(new TextEncoder().encode('<svg></svg>')), '');
});

test('htreeImageThumbBucketPx quantizes display sizes into 128/256/512px buckets', () => {
  assert.equal(htreeImageThumbBucketPx(40, 40, 2), 128);
  assert.equal(htreeImageThumbBucketPx(96, 96, 2), 256);
  assert.equal(htreeImageThumbBucketPx(200, 200, 2), 512);
});

test('resolveHtreeImageUrl invokes registered loader, caches blob URL per bucket, and notifies subscribers', async () => {
  clearHtreeImageCache();
  setHtreeImageLoader(null);
  let notifications = 0;
  const unsub = subscribeHtreeImageLoader(() => {
    notifications += 1;
  });

  try {
    const uri = `htree://${SAMPLE_NHASH}/avatar.png`;
    assert.equal(await resolveHtreeImageUrl(uri, { width: 48, height: 48, useIndexedDb: false }), null);

    let loads = 0;
    setHtreeImageLoader(async (req) => {
      loads += 1;
      assert.equal(req.nhash, SAMPLE_NHASH);
      assert.equal(req.filename, 'avatar.png');
      assert.equal(req.authorPubkey, 'a'.repeat(64));
      return TINY_PNG;
    });
    assert.equal(notifications, 1);

    const first = await resolveHtreeImageUrl(uri, {
      width: 48,
      height: 48,
      authorPubkey: 'a'.repeat(64),
      useIndexedDb: false,
    });
    assert.ok(first && first.startsWith('blob:'));
    assert.equal(loads, 1);
    assert.equal(getCachedHtreeImageUrl(uri, { width: 40, height: 40 }), first);

    const second = await resolveHtreeImageUrl(uri, {
      width: 64,
      height: 64,
      useIndexedDb: false,
    });
    assert.equal(second, first);
    assert.equal(loads, 1, 'same 128px bucket must hit RAM LRU cache');

    // Rejects non-image payloads even when extension claims .png
    const badUri = `htree://${SAMPLE_NHASH}/fake.png`;
    setHtreeImageLoader(async () => new TextEncoder().encode('<svg onload=alert(1)>'));
    assert.equal(
      await resolveHtreeImageUrl(badUri, { width: 48, height: 48, useIndexedDb: false }),
      null,
    );
  } finally {
    unsub();
    setHtreeImageLoader(null);
    clearHtreeImageCache();
  }
});
