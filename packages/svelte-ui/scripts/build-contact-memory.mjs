import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
for (const name of ['authInput', 'contactMemory', 'contactMemoryStore', 'chunkRecovery', 'hashtreeIndexSettings', 'blossomServersSettings', 'exchangeRates', 'htreeImage', 'identityRecovery', 'profile', 'qrSvg', 'safeHref', 'tips']) {
  const source = readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  const rewritten = outputText.replace(/from\s+(['"])(\.[^'"]+)\.ts\1/g, 'from $1$2.js$1');
  writeFileSync(new URL(`../dist/${name}.js`, import.meta.url), rewritten);
}
