import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

function firstExistingPath(candidates, predicate = existsSync) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (predicate(candidate)) return candidate;
  }
  return null;
}

export function createHashtreePaths(appDir, {
  cargoFallback = false,
  env = process.env,
} = {}) {
  const resolvedAppDir = path.resolve(appDir);
  const repoRoot = resolvedAppDir;
  const workspaceRoot = path.resolve(resolvedAppDir, '..');

  function resolveHashtreeRepoRoot() {
    return firstExistingPath(
      [
        env.HASHTREE_REPO_ROOT,
        path.join(repoRoot, 'hashtree'),
        path.join(workspaceRoot, 'hashtree'),
      ],
      (candidate) => existsSync(path.join(candidate, 'rust', 'Cargo.toml')),
    );
  }

  function resolveHashtreeRustDir() {
    const hashtreeRepoRoot = resolveHashtreeRepoRoot();
    return firstExistingPath(
      [
        env.HASHTREE_RUST_DIR,
        hashtreeRepoRoot ? path.join(hashtreeRepoRoot, 'rust') : null,
        path.join(repoRoot, 'rust'),
      ],
      (candidate) => existsSync(path.join(candidate, 'Cargo.toml')),
    );
  }

  function resolveHashtreeCiDir() {
    return firstExistingPath(
      [
        env.HASHTREE_CI_DIR,
        path.join(repoRoot, 'hashtree-ci'),
        path.join(workspaceRoot, 'hashtree-ci'),
      ],
      (candidate) =>
        existsSync(path.join(candidate, 'Cargo.toml'))
        || existsSync(path.join(candidate, 'package.json')),
    );
  }

  function resolveReferenceFile(...segments) {
    const directPath = path.join(repoRoot, ...segments);
    if (existsSync(directPath)) {
      return directPath;
    }

    const hashtreeRepoRoot = resolveHashtreeRepoRoot();
    if (!hashtreeRepoRoot) {
      return directPath;
    }

    return path.join(hashtreeRepoRoot, ...segments);
  }

  function resolveScreensDir() {
    return path.join(repoRoot, 'tmp', 'screens');
  }

  function resolveHtreeCommand(...args) {
    if (env.HTREE_BIN) {
      return [env.HTREE_BIN, ...args];
    }

    if (cargoFallback) {
      const rustDir = resolveHashtreeRustDir();
      if (rustDir) {
        return [
          'cargo',
          'run',
          '--manifest-path',
          path.join(rustDir, 'Cargo.toml'),
          '-p',
          'hashtree-cli',
          '--bin',
          'htree',
          '--',
          ...args,
        ];
      }
    }

    return ['htree', ...args];
  }

  function resolveNativePublishCommand(distDir, treeName, { dryRun = false, env: callEnv = env } = {}) {
    const gate = callEnv.IRIS_NATIVE_RELEASE_GATE?.trim();
    if (
      (!gate && !dryRun)
      || (gate && (!path.isAbsolute(gate) || (!dryRun && !statSync(gate, { throwIfNoEntry: false })?.isFile())))
    ) {
      throw new Error('Set IRIS_NATIVE_RELEASE_GATE to the absolute path of the pinned Iris Sites gate');
    }
    const publisher = callEnv.HTREE_BIN ? [callEnv.HTREE_BIN] : resolveHtreeCommand();
    if (publisher.length !== 1 && !dryRun) {
      throw new Error('Set HTREE_BIN to the verified standalone Hashtree publisher');
    }
    return [
      process.execPath,
      gate || '<IRIS_NATIVE_RELEASE_GATE>',
      '--dist',
      distDir,
      '--tree',
      treeName,
      '--htree',
      publisher.length === 1 ? publisher[0] : '<HTREE_BIN>',
    ];
  }

  return {
    appDir: resolvedAppDir,
    repoRoot,
    workspaceRoot,
    resolveHashtreeRepoRoot,
    resolveHashtreeRustDir,
    resolveHashtreeCiDir,
    resolveReferenceFile,
    resolveScreensDir,
    resolveHtreeCommand,
    resolveNativePublishCommand,
  };
}
