import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildSharedLoginFramePolicy,
  DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS,
  DEFAULT_SHARED_LOGIN_BRIDGE_PATH,
} from '../../../packages/identity/src/sharedLogin.ts';
import worker from '../scripts/https-static-assets-worker.mjs';

function createMockEnv(files, extra = {}) {
  return {
    ...extra,
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (!(pathname in files)) {
          return new Response('Not Found', { status: 404 });
        }
        return new Response(files[pathname], {
          status: 200,
          headers: { 'content-type': pathname.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/javascript' },
        });
      },
    },
  };
}

test('redirects http to https with 308', async () => {
  const env = createMockEnv({ '/bridge.html': '<!doctype html>' });
  const response = await worker.fetch(new Request('http://login.iris.to/bridge'), env);
  assert.equal(response.status, 308);
  assert.equal(response.headers.get('location'), 'https://login.iris.to/bridge');
});

test('/bridge.html (and legacy /bridge) sets explicit pilot frame-ancestors, COEP require-corp, CORP cross-origin, and no X-Frame-Options', async () => {
  assert.equal(DEFAULT_SHARED_LOGIN_BRIDGE_PATH, '/bridge.html');
  const env = createMockEnv({ '/bridge.html': '<!doctype html><script type="module" src="./assets/bridge-abcdef12.js"></script>' });
  for (const path of ['/bridge.html', '/bridge']) {
    const response = await worker.fetch(new Request(`https://login.iris.to${path}`), env);
    assert.equal(response.status, 200);
    const csp = response.headers.get('content-security-policy');
    assert.ok(csp?.includes('frame-ancestors https://social.iris.to https://video.iris.to https://chat.iris.to'));
    assert.ok(csp?.includes('https://meet.iris.to'));
    assert.ok(csp?.includes('https://market.iris.to'));
    assert.ok(csp?.includes("connect-src wss:"));
    assert.ok(csp?.includes("script-src 'self'"));
    assert.ok(csp?.includes("img-src 'self' data:;"));
    const ancestorsMatch = csp?.match(/frame-ancestors ([^;]+)/);
    const ancestors = ancestorsMatch?.[1]?.split(/\s+/).filter(Boolean);
    assert.ok(!ancestors?.includes('https://worlds.iris.to'));
    assert.ok(ancestors?.includes('https://games.iris.to'));
    assert.ok(ancestors?.includes('https://torrents.iris.to'));
    assert.ok(ancestors?.includes('https://wallet.iris.to'));
    assert.ok(!ancestors?.some((origin) => origin.includes('*') || origin.includes('pages.dev')));
    assert.deepEqual(
      ancestors,
      [...DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS],
    );
    assert.equal(response.headers.get('x-frame-options'), null);
    assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  const policy = buildSharedLoginFramePolicy();
  assert.equal(policy.default, 'none');
  assert.ok(policy.paths['/bridge.html']?.samePublisherApps.includes('torrents'));
  assert.ok(policy.paths['/bridge.html']?.samePublisherApps.includes('wallet'));
});

test('/ backup page forbids framing completely and sets COOP same-origin', async () => {
  const env = createMockEnv({ '/index.html': '<!doctype html>' });
  const response = await worker.fetch(new Request('https://login.iris.to/'), env);
  assert.equal(response.status, 200);
  const csp = response.headers.get('content-security-policy');
  assert.ok(csp?.includes("frame-ancestors 'none'"));
  assert.ok(csp?.includes("img-src 'self' data: https://imgproxy.iris.to;"));
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
});

test('assets are immutable same-origin and unknown paths return 404', async () => {
  const env = createMockEnv({ '/assets/bridge-12345678.js': 'console.log(1);' });
  const ok = await worker.fetch(new Request('https://login.iris.to/assets/bridge-12345678.js'), env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(ok.headers.get('cross-origin-resource-policy'), 'same-origin');

  const missingAsset = await worker.fetch(new Request('https://login.iris.to/assets/missing-12345678.js'), env);
  assert.equal(missingAsset.status, 404);

  const faviconEnv = createMockEnv({ '/favicon.svg': '<svg></svg>' });
  const favicon = await worker.fetch(new Request('https://login.iris.to/favicon.svg'), faviconEnv);
  assert.equal(favicon.status, 200);
  assert.equal(favicon.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(favicon.headers.get('cache-control'), 'public, max-age=86400');

  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('href="./favicon.svg"'));

  const unknown = await worker.fetch(new Request('https://login.iris.to/anything-else'), env);
  assert.equal(unknown.status, 404);
});

test('recovery form on login.iris.to does not ask for a display name', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="import-nsec"'));
  assert.equal(html.includes('Display name'), false);
  assert.equal(html.includes('id="import-name"'), false);
});

test('each login method has a separate masked field with its own error message', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const [formId, fieldId, errorId] of [
    ['import-form', 'import-nsec', 'import-error'],
    ['remote-signer-form', 'remote-bunker', 'remote-error'],
  ]) {
    assert.ok(html.includes(`aria-controls="${formId}"`));
    const form = html.split(`<form id="${formId}"`)[1]?.split('</form>')[0];
    assert.ok(form);
    const fields = form.match(/<input\b[^>]*>/g) ?? [];
    assert.equal(fields.length, 1);
    assert.ok(fields[0].includes(`id="${fieldId}"`));
    assert.ok(fields[0].includes('type="password"'));
    assert.ok(fields[0].includes('autocomplete="off"'));
    assert.ok(fields[0].includes(`aria-describedby="${errorId}"`));
    assert.ok(form.includes(`id="${errorId}"`));
  }
});

test('backup page avoids raw npub/nsec jargon, decorative fluff, reveal toggles, and ambiguous header sign-out', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../src/backup.ts', import.meta.url), 'utf8');
  const visibleHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ');

  assert.equal(/\b(npub1?|nsec1?|nip-46|bunker:\/\/)\b/i.test(visibleHtml), false);
  assert.equal(html.includes('class="badge"'), false);
  assert.equal(html.includes('class="subtitle"'), false);
  assert.equal(html.includes('id="sign-out-all"'), false);
  assert.equal(html.includes('placeholder="nsec1'), false);
  assert.equal(html.includes('placeholder="bunker://'), false);

  assert.equal(script.includes('reveal-secret-key'), false);
  assert.equal(script.includes('hide-secret-key'), false);
  assert.equal(script.includes('shared-identity-npub'), false);
  assert.equal(script.includes('shared-identity-nsec'), false);
  assert.equal(script.includes('download-secret-key'), false);
  assert.equal(script.includes('Copy npub'), false);
  assert.equal(script.includes('Copy nsec'), false);

  assert.ok(script.includes("label: 'Copy ID'"));
  assert.ok(script.includes("testId: 'copy-id'"));
  assert.ok(script.includes("label: 'Copy secret key'"));
  assert.ok(script.includes("testId: 'copy-secret-key'"));
  assert.ok(script.includes("'Activate'"));
  assert.equal(script.includes("'Sign in'"), false);
  assert.ok(script.includes("'Sign out of apps'"));
  assert.equal(script.includes('a.pubkey === activePubkey'), false);
  assert.ok(script.includes('btn-session'));
  assert.ok(script.includes('coolName(identity.pubkey)'));
  assert.ok(script.includes('getMinidenticonUri('));
  assert.ok(script.includes('isImmediateKeyInput('));
  assert.equal(script.includes("identity.name || 'Account'"), false);
});
