import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const srcDir = new URL('../src/', import.meta.url);
const distDir = new URL('../dist/', import.meta.url);
mkdirSync(distDir, { recursive: true });

for (const file of readdirSync(srcDir)) {
  if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
  const source = readFileSync(new URL(file, srcDir), 'utf8');
  const transformed = stripTypeScriptTypes(source, { mode: 'strip' })
    .replace(/from\s+(['"])(\.[^'"]+)\.ts\1/g, 'from $1$2.js$1');
  writeFileSync(new URL(file.replace(/\.ts$/, '.js'), distDir), transformed);
}
