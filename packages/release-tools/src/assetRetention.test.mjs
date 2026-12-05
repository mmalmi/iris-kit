import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ensureMissingHashedAsset404,
  isHashedAssetPath,
  stageDeployAssets,
} from './assetRetention.mjs';

function writeBuild(dir, files) {
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

test('isHashedAssetPath and ensureMissingHashedAsset404 protect hashed assets from HTML SPA fallbacks', async () => {
  assert.equal(isHashedAssetPath('/assets/SettingsPage-abc12345.js'), true);
  assert.equal(isHashedAssetPath('/assets/search/hot.worker-e_SY0L44.js?v=1'), true);
  assert.equal(isHashedAssetPath('/assets/index-DbekKO62.css'), true);
  assert.equal(isHashedAssetPath('/settings/feeds'), false);
  assert.equal(isHashedAssetPath('/index.html'), false);
  assert.equal(isHashedAssetPath('/sw.js'), false);

  const htmlFallback = new Response('<!doctype html><html></html>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
  const fixed = ensureMissingHashedAsset404('/assets/OldChunk-12345678.js', htmlFallback);
  assert.equal(fixed.status, 404);
  assert.equal(fixed.headers.get('cache-control'), 'no-store');

  // Real JS responses and normal HTML routes pass through untouched.
  const validJs = new Response('export const x = 1;', {
    status: 200,
    headers: { 'content-type': 'application/javascript' },
  });
  assert.equal(ensureMissingHashedAsset404('/assets/NewChunk-12345678.js', validJs), validJs);
  assert.equal(ensureMissingHashedAsset404('/settings/feeds', htmlFallback), htmlFallback);
});

test('stageDeployAssets retains recent hashed JS/CSS chunks, leaves distDir untouched, and prunes old generations', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'iris-asset-retention-'));
  try {
    const distDir = path.join(root, 'dist');
    const stageDir = path.join(root, 'stage');
    const historyDir = path.join(root, 'history');

    // Release 1 (includes a huge model file that must not be duplicated into history).
    writeBuild(distDir, {
      'index.html': '<script type="module" src="/assets/index-11111111.js"></script>',
      'assets/index-11111111.js': 'console.log("v1");',
      'assets/Settings-11111111.js': 'export const v = 1;',
      'assets/model-11111111.onnx': 'x'.repeat(2048),
    });
    const r1 = stageDeployAssets({ distDir, stageDir, historyDir, maxGenerations: 2, maxAssetBytes: 1024 });
    assert.equal(r1.currentCount, 2);
    assert.equal(r1.retainedCount, 0);
    assert.equal(r1.generationCount, 1);

    // Release 2 retains Release 1's hashed chunks in stageDir without touching distDir.
    writeBuild(distDir, {
      'index.html': '<script type="module" src="/assets/index-22222222.js"></script>',
      'assets/index-22222222.js': 'console.log("v2");',
      'assets/Settings-22222222.js': 'export const v = 2;',
    });
    const r2 = stageDeployAssets({ distDir, stageDir, historyDir, maxGenerations: 2, maxAssetBytes: 1024 });
    assert.equal(r2.currentCount, 2);
    assert.equal(r2.retainedCount, 2);
    assert.equal(r2.generationCount, 2);
    assert.equal(readFileSync(path.join(stageDir, 'assets/Settings-11111111.js'), 'utf8'), 'export const v = 1;');
    assert.equal(readFileSync(path.join(stageDir, 'assets/Settings-22222222.js'), 'utf8'), 'export const v = 2;');
    assert.equal(existsSync(path.join(distDir, 'assets/Settings-11111111.js')), false, 'distDir must remain pure');
    assert.equal(existsSync(path.join(stageDir, 'assets/model-11111111.onnx')), false, 'oversized non-JS/CSS skipped');

    // Release 3 keeps Release 1+2 in stage (since manifest had 2 before pruning), then prunes Release 1 from history.
    writeBuild(distDir, {
      'index.html': '<script type="module" src="/assets/index-33333333.js"></script>',
      'assets/index-33333333.js': 'console.log("v3");',
    });
    const r3 = stageDeployAssets({ distDir, stageDir, historyDir, maxGenerations: 2, maxAssetBytes: 1024 });
    assert.equal(r3.generationCount, 2);
    assert.equal(existsSync(path.join(historyDir, 'files/assets/Settings-11111111.js')), false, 'v1 pruned from history');
    assert.equal(existsSync(path.join(historyDir, 'files/assets/Settings-22222222.js')), true, 'v2 kept in history');

    // Release 4 sees only v2 and v3 (v1 is gone).
    writeBuild(distDir, {
      'index.html': '<script type="module" src="/assets/index-44444444.js"></script>',
      'assets/index-44444444.js': 'console.log("v4");',
    });
    const r4 = stageDeployAssets({ distDir, stageDir, historyDir, maxGenerations: 2, maxAssetBytes: 1024 });
    assert.equal(r4.retainedCount, 3);
    assert.equal(existsSync(path.join(stageDir, 'assets/Settings-11111111.js')), false);
    assert.equal(existsSync(path.join(stageDir, 'assets/Settings-22222222.js')), true);
    assert.equal(existsSync(path.join(stageDir, 'assets/index-33333333.js')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
