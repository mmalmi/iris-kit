import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildMissingHeadTagsHtml,
  cleanSingleLine,
  displayNameFromProfile,
  extractEventImageUrl,
  fetchNostrApiJson,
  isInteractiveBrowserNavigation,
  parseProfileContent,
  sanitizeHttpsUrl,
  serveCrawlerPreview,
  signImgProxyUrl,
  stripInlineMediaUrls,
  verifyCandidateEvent,
} from './linkPreview.mjs';

test('isInteractiveBrowserNavigation separates browsers from crawlers and unfurlers', () => {
  assert.equal(
    isInteractiveBrowserNavigation(
      new Headers({
        'sec-fetch-mode': 'navigate',
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/134.0.0.0',
      }),
    ),
    true,
  );
  for (const ua of [
    'Discordbot/2.0',
    'TelegramBot (like TwitterBot)',
    'WhatsApp/2.24',
    'Slackbot-LinkExpanding 1.0',
    'Mozilla/5.0 (compatible; Googlebot/2.1)',
    'curl/8.7.1',
  ]) {
    assert.equal(
      isInteractiveBrowserNavigation(new Headers({ 'sec-fetch-mode': 'navigate', 'user-agent': ua })),
      false,
    );
  }
  assert.equal(isInteractiveBrowserNavigation(new Headers({ 'user-agent': 'Mozilla/5.0' })), false);
});

test('signImgProxyUrl signs valid https URLs and rejects unsafe schemes or credentials', async () => {
  const signed = await signImgProxyUrl('https://cdn.iris.to/sample.png', { width: 1200 });
  assert.match(signed, /^https:\/\/imgproxy\.iris\.to\/[A-Za-z0-9_-]+\/rs:fit:1200:0\/[A-Za-z0-9_-]+\.jpg$/);
  const square = await signImgProxyUrl('https://cdn.iris.to/avatar.png', { width: 512, height: 512, square: true });
  assert.match(square, /\/rs:fill:512:512\//);
  assert.equal(await signImgProxyUrl('http://example.com/a.png'), '');
  assert.equal(await signImgProxyUrl('javascript:alert(1)'), '');
  assert.equal(await signImgProxyUrl('https://user:pass@example.com/a.png'), '');
  assert.equal(sanitizeHttpsUrl('https://example.com/ok.png'), 'https://example.com/ok.png');
  assert.equal(sanitizeHttpsUrl('https://example.com/ok.png\n'), '');
  assert.equal(sanitizeHttpsUrl('https://example.com/\tok.png'), '');
});

test('profile, image extraction, text sanitization, and missing head tags helpers work cleanly', () => {
  const profile = parseProfileContent({
    kind: 0,
    content: JSON.stringify({
      display_name: 'Alice\u202e\nStudio',
      name: 'alice',
      about: 'Hello\t\nworld',
      picture: 'https://example.com/pic.png',
    }),
  });
  assert.equal(displayNameFromProfile(profile), 'Alice Studio');
  assert.equal(profile?.about, 'Hello world');
  assert.equal(profile?.picture, 'https://example.com/pic.png');

  assert.equal(
    extractEventImageUrl({ tags: [['imeta', 'm image/jpeg', 'url https://cdn.example/photo.jpg']], content: '' }),
    'https://cdn.example/photo.jpg',
  );
  assert.equal(
    extractEventImageUrl({ tags: [['imeta', 'm video/mp4', 'url https://cdn.example/v.mp4']], content: 'check https://cdn.example/pic.webp' }),
    'https://cdn.example/pic.webp',
  );
  assert.equal(cleanSingleLine(stripInlineMediaUrls('Look! https://cdn.example/pic.png cool'), 100), 'Look! cool');

  const html = buildMissingHeadTagsHtml(
    {
      siteName: 'Iris Social',
      title: 'Alice "A" <tag>',
      description: 'Hi & bye',
      ogType: 'article',
      canonical: 'https://social.iris.to/note1abc',
      image: 'https://imgproxy.iris.to/sig/rs:fit:1200:0/abc',
      imageAlt: 'Post image',
      twitterCard: 'summary_large_image',
      robots: 'index, follow',
    },
    new Set(['name:description']),
  );
  assert.ok(!html.includes('name="description"'));
  assert.ok(html.includes('property="og:title" content="Alice &quot;A&quot; &lt;tag&gt;"'));
  assert.ok(html.includes('property="og:description" content="Hi &amp; bye"'));
  assert.ok(html.includes('rel="canonical" href="https://social.iris.to/note1abc"'));
});

test('verifyCandidateEvent and fetchNostrApiJson validate structure and handle failures', async () => {
  const validEvent = {
    id: 'a'.repeat(64),
    pubkey: 'b'.repeat(64),
    created_at: 1_700_000_000,
    kind: 1,
    tags: [['t', 'nostr']],
    content: 'hello',
    sig: 'c'.repeat(128),
  };
  assert.ok(verifyCandidateEvent(validEvent, { expectedKind: 1, verifyEvent: () => true }));
  assert.equal(verifyCandidateEvent(validEvent, { expectedKind: 0, verifyEvent: () => true }), null);
  assert.equal(verifyCandidateEvent(validEvent, { verifyEvent: () => false }), null);

  const ok = await fetchNostrApiJson('/v1/profile/test', {
    fetchImpl: async () => new Response(JSON.stringify({ allowed: true }), { status: 200 }),
  });
  assert.deepEqual(ok, { allowed: true });
  const fail = await fetchNostrApiJson('/v1/profile/test', {
    fetchImpl: async () => new Response('err', { status: 500 }),
  });
  assert.equal(fail, null);
});

test('serveCrawlerPreview skips API for browsers and caches crawler responses', async () => {
  let apiCalls = 0;
  let browserCalls = 0;
  const browserRes = await serveCrawlerPreview({
    request: new Request('https://social.iris.to/npub1test', {
      headers: { 'sec-fetch-mode': 'navigate', 'user-agent': 'Mozilla/5.0 Chrome/134.0.0.0' },
    }),
    cacheKeyUrl: 'https://social.iris.to/npub1test',
    fetchShell: async () => new Response('<head><title>App</title></head>'),
    resolveMeta: async () => {
      apiCalls++;
      return { title: 'Should not run' };
    },
    buildBrowserResponse: async () => {
      browserCalls++;
      return new Response('<html>spa</html>', { status: 200 });
    },
  });
  assert.equal(browserRes.status, 200);
  assert.equal(await browserRes.text(), '<html>spa</html>');
  assert.equal(browserCalls, 1);
  assert.equal(apiCalls, 0);

  // Crawler path uses cache and avoids duplicate API fetches.
  const store = new Map();
  const cache = {
    async match(req) {
      return store.get(req.url)?.clone();
    },
    async put(req, res) {
      store.set(req.url, res.clone());
    },
  };
  class FakeHTMLRewriter {
    on() { return this; }
    transform(res) { return res; }
  }
  const waitPromises = [];
  const crawlerReq = () =>
    new Request('https://social.iris.to/npub1test', { headers: { 'user-agent': 'Discordbot/2.0' } });

  const first = await serveCrawlerPreview({
    request: crawlerReq(),
    cacheKeyUrl: 'https://social.iris.to/npub1test',
    fetchShell: async () => new Response('<html><head><title>App</title></head></html>'),
    resolveMeta: async () => {
      apiCalls++;
      return { title: 'Alice', cacheMaxAge: 300 };
    },
    buildBrowserResponse: async () => new Response('spa'),
    cache,
    waitUntil: (p) => waitPromises.push(p),
    rewriteOptions: { HTMLRewriterImpl: FakeHTMLRewriter },
  });
  await Promise.all(waitPromises);
  assert.equal(first.status, 200);
  assert.equal(apiCalls, 1);

  const second = await serveCrawlerPreview({
    request: crawlerReq(),
    cacheKeyUrl: 'https://social.iris.to/npub1test',
    fetchShell: async () => new Response('unused'),
    resolveMeta: async () => {
      apiCalls++;
      return { title: 'Should come from cache' };
    },
    buildBrowserResponse: async () => new Response('spa'),
    cache,
    rewriteOptions: { HTMLRewriterImpl: FakeHTMLRewriter },
  });
  assert.equal(second.status, 200);
  assert.equal(apiCalls, 1);
});
