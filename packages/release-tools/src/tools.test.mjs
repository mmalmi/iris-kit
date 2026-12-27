import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveCloudflareEnvironment } from './cloudflare.mjs';
import {
  buildWorkerAssetsConfig,
  deployWorkerAssets,
  parseDeployWorkerAssetsArgs,
  releaseIdForIndexHtml,
} from './deployWorkerAssets.mjs';
import { createHashtreePaths } from './hashtreePaths.mjs';
import { createDenyProxy, proxyBypass } from './isolatedBrowser.mjs';
import {
  createHttpsStaticAssetsWorker,
  isFingerprintedAsset,
  shouldRedirectToHttps,
} from './staticAssetsWorker.mjs';
import { verifyDependencyLock } from './verifyDependencyLock.mjs';
import { matches } from './graphPolicyRelay.mjs';

test('resolveCloudflareEnvironment leaves env untouched without token or with existing account id', async () => {
  const unchanged = await resolveCloudflareEnvironment({ CLOUDFLARE_ACCOUNT_ID: 'acct-1' });
  assert.equal(unchanged.CLOUDFLARE_ACCOUNT_ID, 'acct-1');

  const resolved = await resolveCloudflareEnvironment(
    { CLOUDFLARE_API_TOKEN: 'tok-test' },
    async () => ({
      ok: true,
      status: 200,
      async json() {
        return { success: true, result: [{ id: 'resolved-acct' }] };
      },
    }),
  );
  assert.equal(resolved.CLOUDFLARE_ACCOUNT_ID, 'resolved-acct');

  await assert.rejects(
    resolveCloudflareEnvironment(
      { CLOUDFLARE_API_TOKEN: 'tok-test' },
      async () => ({
        ok: true,
        status: 200,
        async json() {
          return { success: true, result: [{ id: 'a' }, { id: 'b' }] };
        },
      }),
    ),
    /Set CLOUDFLARE_ACCOUNT_ID explicitly/,
  );
});

test('deployWorkerAssets parses args, builds config, stages assets, and runs wrangler cleanly', async () => {
  const options = parseDeployWorkerAssetsArgs([
    '--script', 'scripts/https-static-assets-worker.mjs',
    '--assets', 'dist',
    '--name', 'iris-test-worker',
    '--compatibility-date', '2026-04-01',
    '--wrangler-version', '4.112.0',
    '--domain', 'example.invalid',
  ]);
  assert.equal(options.name, 'iris-test-worker');
  assert.deepEqual(options.domains, ['example.invalid']);

  const tmp = mkdtempSync(path.join(tmpdir(), 'iris-deploy-worker-test-'));
  try {
    mkdirSync(path.join(tmp, 'dist', 'assets'), { recursive: true });
    writeFileSync(path.join(tmp, 'dist', 'index.html'), '<!doctype html><script src="/assets/app-12345678.js"></script>');
    writeFileSync(path.join(tmp, 'dist', 'assets', 'app-12345678.js'), 'console.log(1);');

    const releaseId = releaseIdForIndexHtml('<!doctype html>');
    assert.equal(releaseId.length, 16);

    const cfg = buildWorkerAssetsConfig(tmp, { ...options, assetReleaseId: releaseId }, {
      htmlHandling: 'none',
      notFoundHandling: 'single-page-application',
    });
    assert.equal(cfg.assets.run_worker_first, undefined);
    assert.equal(cfg.assets.html_handling, 'none');
    assert.equal(cfg.assets.not_found_handling, 'single-page-application');
    assert.equal(cfg.vars.IRIS_ASSET_RELEASE_ID, releaseId);

    const scopedCfg = buildWorkerAssetsConfig(tmp, options, {
      runWorkerFirst: ['/*', '!/assets/*'],
    });
    assert.deepEqual(scopedCfg.assets.run_worker_first, ['/*', '!/assets/*']);

    const calls = [];
    const result = await deployWorkerAssets({
      appDir: tmp,
      options,
      htmlHandling: 'none',
      includeAssetReleaseId: true,
      runner: async (cmd, args) => {
        calls.push([cmd, ...args]);
        return 0;
      },
    });
    assert.equal(result.status, 0);
    assert.equal(result.staged.currentCount, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'npx');
    assert.equal(calls[0][1], 'wrangler@4.112.0');
    assert.ok(calls[0].includes('--domain'));
    assert.ok(calls[0].includes('example.invalid'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('staticAssetsWorker redirects HTTP to HTTPS, rewrites root, and applies security/cache headers', async () => {
  const httpReq = new Request('http://app.example.invalid/foo');
  assert.equal(shouldRedirectToHttps(httpReq, new URL(httpReq.url)), true);
  assert.equal(isFingerprintedAsset('/assets/index-abcd1234.js'), true);
  assert.equal(isFingerprintedAsset('/index.html'), false);

  const seenUrls = [];
  const worker = createHttpsStaticAssetsWorker({
    rewriteRootToIndexHtml: true,
    immutableFingerprintedAssets: true,
    securityHeaders: [['x-content-type-options', 'nosniff']],
    releaseIdVar: 'IRIS_ASSET_RELEASE_ID',
    spaRoutePredicate: (pathname) => pathname === '/npub1example',
  });
  const env = {
    IRIS_ASSET_RELEASE_ID: 'rel-123',
    ASSETS: {
      async fetch(req) {
        seenUrls.push(req.url);
        return new Response('ok', { status: 200 });
      },
    },
  };

  const redirectResp = await worker.fetch(new Request('http://app.example.invalid/'), env);
  assert.equal(redirectResp.status, 308);
  assert.equal(redirectResp.headers.get('location'), 'https://app.example.invalid/');

  const rootResp = await worker.fetch(new Request('https://app.example.invalid/'), env);
  assert.equal(rootResp.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(seenUrls[0], 'https://app.example.invalid/index.html?__iris_release=rel-123');

  const assetResp = await worker.fetch(new Request('https://app.example.invalid/assets/index-abcd1234.js'), env);
  assert.equal(assetResp.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  const defaultWorker = createHttpsStaticAssetsWorker();
  const defaultResp = await defaultWorker.fetch(new Request('https://app.example.invalid/'), env);
  assert.equal(defaultResp.headers.get('x-content-type-options'), 'nosniff');
});

test('createDenyProxy refuses CONNECT and UPGRADE and survives abrupt socket resets', async () => {
  const proxy = await createDenyProxy();
  try {
    const port = Number(new URL(proxy.url).port);
    for (const reqLine of [
      'CONNECT blocked.invalid:443 HTTP/1.1\r\nHost: blocked.invalid:443\r\n\r\n',
      'GET /ws HTTP/1.1\r\nHost: blocked.invalid\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
    ]) {
      const responseText = await new Promise((resolve, reject) => {
        const socket = net.connect(port, '127.0.0.1', () => {
          socket.write(reqLine);
        });
        let data = '';
        socket.on('data', (chunk) => {
          data += chunk.toString('utf8');
        });
        socket.on('end', () => resolve(data));
        socket.on('error', reject);
      });
      assert.match(responseText, /^HTTP\/1\.1 403 Forbidden/);
    }
    assert.equal(proxy.rejected.length, 2);
    assert.equal(proxyBypass('https://social.iris.to'), '127.0.0.1,localhost,[::1],https://social.iris.to:443');
    assert.throws(() => proxyBypass('http://social.iris.to'), /exact HTTPS origin/);
  } finally {
    await proxy.close();
  }
});

test('hashtreePaths resolves commands and native release gates', () => {
  const paths = createHashtreePaths('/tmp/example-app', { env: { HTREE_BIN: '/usr/local/bin/htree' } });
  assert.deepEqual(paths.resolveHtreeCommand('add', '.'), ['/usr/local/bin/htree', 'add', '.']);
  assert.deepEqual(
    paths.resolveNativePublishCommand('/tmp/dist', 'example', { dryRun: true, env: { HTREE_BIN: '/usr/local/bin/htree' } }),
    [process.execPath, '<IRIS_NATIVE_RELEASE_GATE>', '--dist', '/tmp/dist', '--tree', 'example', '--htree', '/usr/local/bin/htree'],
  );
  assert.equal(matches({ kind: 3, pubkey: 'a', id: '1' }, { kinds: [3], authors: ['a'] }), true);
  assert.equal(matches({ kind: 1, pubkey: 'a', id: '1' }, { kinds: [3] }), false);
});

test('verifyDependencyLock validates pinned tarballs and detects tampered hashes', async () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'iris-lock-verify-'));
  try {
    const url = 'https://example.invalid/pkg-1.0.0.tgz';
    const integrity = 'sha512-TESTHASH==';
    writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ dependencies: { '@iris/test': url } }));
    writeFileSync(
      path.join(tmp, 'pnpm-lock.yaml'),
      `lockfileVersion: '9.0'\n\npackages:\n\n  '@iris/test@${url}':\n    resolution: {integrity: ${integrity}, tarball: ${url}}\n\nsnapshots:\n`,
    );

    await verifyDependencyLock({
      rootDir: tmp,
      releases: { '@iris/test': { url, integrity } },
      label: 'test release',
    });

    await assert.rejects(
      verifyDependencyLock({
        rootDir: tmp,
        releases: { '@iris/test': [url, 'sha512-WRONG=='] },
        label: 'test release',
      }),
      /Integrity mismatch/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
