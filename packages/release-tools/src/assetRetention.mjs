// @ts-nocheck
/**
 * Deploy-side hashed asset retention and Worker 404 helpers.
 *
 * Keeps recent Vite hashed JS/CSS chunks alongside the current release when
 * deploying static assets (without mutating `distDir`), so open tabs on a
 * previous build rarely hit 404s on lazy-loaded routes or modals.
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

export const HASHED_ASSET_PATTERN = /^\/?assets\/(?:.+\/)?[a-z0-9][a-z0-9_.-]*-[a-z0-9_-]{8,}\.(?:js|mjs|css|wasm|woff2?)$/i;
const RETAINABLE_ASSET_PATTERN = /^assets\/(?:.+\/)?[a-z0-9][a-z0-9_.-]*-[a-z0-9_-]{8,}\.(?:js|mjs|css)$/i;
const DEFAULT_MAX_GENERATIONS = 4;
const DEFAULT_MAX_ASSET_BYTES = 512 * 1024;

/** Return true if a request pathname points to a content-hashed Vite asset. */
export function isHashedAssetPath(pathname) {
  if (typeof pathname !== 'string' || !pathname) return false;
  const clean = pathname.split('?')[0].split('#')[0];
  return HASHED_ASSET_PATTERN.test(clean);
}

/**
 * Prevent SPA fallbacks from returning `200 text/html` for missing hashed
 * assets, and ensure missing hashed asset 404s are never cached.
 */
export function ensureMissingHashedAsset404(pathname, response) {
  if (!isHashedAssetPath(pathname)) return response;
  const contentType = response.headers?.get('content-type')?.toLowerCase() ?? '';
  const isHtmlFallback = response.status === 200 && contentType.includes('text/html');
  if (response.status !== 404 && !isHtmlFallback) return response;
  return new Response('Not found', {
    status: 404,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
}

function toPosixRelative(rootDir, fullPath) {
  return path.relative(rootDir, fullPath).split(path.sep).join('/');
}

function isSafeRelativeAsset(rel) {
  return typeof rel === 'string'
    && !rel.startsWith('/')
    && !rel.includes('..')
    && !rel.includes('\\')
    && RETAINABLE_ASSET_PATTERN.test(rel);
}

function listFilesRecursive(dir, rootDir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFilesRecursive(full, rootDir, out);
    else if (entry.isFile()) out.push(toPosixRelative(rootDir, full));
  }
  return out;
}

function readManifest(manifestPath) {
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.generations)) return { generations: [] };
    return {
      generations: parsed.generations
        .filter((g) => g && typeof g.id === 'string' && Array.isArray(g.files))
        .map((g) => ({
          id: g.id,
          at: typeof g.at === 'number' && Number.isFinite(g.at) ? g.at : 0,
          files: g.files.filter(isSafeRelativeAsset),
        })),
    };
  } catch {
    return { generations: [] };
  }
}

/**
 * Copy `distDir` into `stageDir`, merge non-colliding hashed JS/CSS assets
 * from previous releases stored in `historyDir`, and record the current build
 * into `historyDir` while pruning generations older than `maxGenerations`.
 */
export function stageDeployAssets({
  distDir,
  stageDir,
  historyDir,
  maxGenerations = DEFAULT_MAX_GENERATIONS,
  maxAssetBytes = DEFAULT_MAX_ASSET_BYTES,
  now = Date.now(),
}) {
  if (!distDir || !stageDir || !historyDir) {
    throw new Error('stageDeployAssets requires distDir, stageDir, and historyDir');
  }
  const absDist = path.resolve(distDir);
  const absStage = path.resolve(stageDir);
  const absHistory = path.resolve(historyDir);
  if (absStage === absDist) {
    throw new Error('stageDir must be separate from distDir so distDir stays untouched');
  }
  if (!existsSync(absDist)) {
    throw new Error(`Build output directory not found: ${absDist}`);
  }

  rmSync(absStage, { recursive: true, force: true });
  cpSync(absDist, absStage, { recursive: true });

  const filesDir = path.join(absHistory, 'files');
  const manifestPath = path.join(absHistory, 'manifest.json');
  const manifest = readManifest(manifestPath);

  const currentAssets = listFilesRecursive(path.join(absDist, 'assets'), absDist)
    .filter((rel) => {
      if (!isSafeRelativeAsset(rel)) return false;
      try {
        return statSync(path.join(absDist, rel)).size <= maxAssetBytes;
      } catch {
        return false;
      }
    })
    .sort();
  const currentSet = new Set(currentAssets);

  // Merge non-colliding hashed JS/CSS chunks from previous generations into stageDir.
  let retainedCount = 0;
  const stagedPrevious = new Set();
  for (const generation of manifest.generations.slice(0, maxGenerations)) {
    for (const rel of generation.files) {
      if (currentSet.has(rel) || stagedPrevious.has(rel)) continue;
      const src = path.join(filesDir, rel);
      const dest = path.join(absStage, rel);
      if (!existsSync(src) || existsSync(dest)) continue;
      mkdirSync(path.dirname(dest), { recursive: true });
      copyFileSync(src, dest);
      stagedPrevious.add(rel);
      retainedCount += 1;
    }
  }

  // Record current generation into historyDir and prune expired files.
  mkdirSync(filesDir, { recursive: true });
  for (const rel of currentAssets) {
    const dest = path.join(filesDir, rel);
    if (!existsSync(dest)) {
      mkdirSync(path.dirname(dest), { recursive: true });
      copyFileSync(path.join(absDist, rel), dest);
    }
  }

  const genId = createHash('sha256').update(currentAssets.join('\n')).digest('hex').slice(0, 16);
  const nextGenerations = [
    { id: genId, at: now, files: currentAssets },
    ...manifest.generations.filter((g) => g.id !== genId),
  ].slice(0, Math.max(1, maxGenerations));

  const keptFiles = new Set(nextGenerations.flatMap((g) => g.files));
  for (const storedRel of listFilesRecursive(filesDir, filesDir)) {
    if (!keptFiles.has(storedRel)) {
      rmSync(path.join(filesDir, storedRel), { force: true });
    }
  }

  mkdirSync(absHistory, { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify({ generations: nextGenerations }, null, 2)}\n`);

  return {
    stageDir: absStage,
    currentCount: currentAssets.length,
    retainedCount,
    generationCount: nextGenerations.length,
  };
}
