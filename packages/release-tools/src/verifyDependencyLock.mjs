import { readFile } from 'node:fs/promises';
import path from 'node:path';

function normalizeReleaseEntry(entry) {
  if (Array.isArray(entry)) {
    return { url: entry[0], integrity: entry[1] };
  }
  return entry;
}

/**
 * Verifies that every pinned immutable tarball dependency in `releases` appears
 * in `package.json` (if checked) and `pnpm-lock.yaml` with the exact URL and
 * SHA-512 integrity hash.
 */
export async function verifyDependencyLock({
  rootDir,
  releases,
  label = 'runtime release',
  checkPackageJson = true,
  lockfileName = 'pnpm-lock.yaml',
  packageJsonName = 'package.json',
}) {
  const lockfilePath = path.join(rootDir, lockfileName);
  const lockfile = await readFile(lockfilePath, 'utf8');
  const packagesSection = lockfile.split('\npackages:\n')[1]?.split('\nsnapshots:\n')[0] ?? '';

  let pkgDeps = null;
  if (checkPackageJson) {
    const pkg = JSON.parse(await readFile(path.join(rootDir, packageJsonName), 'utf8'));
    pkgDeps = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
      ...(pkg.optionalDependencies ?? {}),
    };
  }

  for (const [name, rawEntry] of Object.entries(releases)) {
    const { url, integrity } = normalizeReleaseEntry(rawEntry);
    if (pkgDeps && name in pkgDeps && pkgDeps[name] !== url) {
      throw new Error(`Expected ${name} in ${packageJsonName} to pin ${url}, found ${pkgDeps[name]}`);
    }
    const header = `  '${name}@${url}':\n`;
    const start = packagesSection.indexOf(header);
    if (start === -1) {
      throw new Error(`Missing pinned package entry for ${name} (${url}) in ${lockfileName}`);
    }
    const blockEnd = packagesSection.indexOf('\n\n', start);
    const block = blockEnd === -1 ? packagesSection.slice(start) : packagesSection.slice(start, blockEnd);
    const expectedResolution = `resolution: {integrity: ${integrity}, tarball: ${url}}`;
    if (!block.includes(expectedResolution) && !(block.includes(`integrity: ${integrity}`) && block.includes(`tarball: ${url}`))) {
      throw new Error(`Integrity mismatch for ${name} (${url}) in ${lockfileName}`);
    }
  }

  console.log(`Verified immutable ${label} integrity`);
}
