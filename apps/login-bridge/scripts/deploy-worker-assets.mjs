import { rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { stageDeployAssets } from '../../../packages/release-tools/src/assetRetention.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appDir = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const options = {
    script: 'scripts/https-static-assets-worker.mjs',
    assets: 'dist',
    name: 'iris-login',
    compatibilityDate: '2026-04-01',
    wranglerVersion: '4.112.0',
    domains: [],
    routes: [],
  };
  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === '--script') options.script = args.shift();
    else if (arg === '--assets') options.assets = args.shift();
    else if (arg === '--name') options.name = args.shift();
    else if (arg === '--compatibility-date') options.compatibilityDate = args.shift();
    else if (arg === '--wrangler-version') options.wranglerVersion = args.shift();
    else if (arg === '--domain') options.domains.push(args.shift());
    else if (arg === '--route') options.routes.push(args.shift());
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.domains.length === 0 && options.routes.length === 0) {
    options.domains.push('login.iris.to');
  }
  return options;
}

function run(command, args, cwd) {
  console.log(`$ ${[command, ...args].join(' ')}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit' });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (signal) reject(new Error(`deploy interrupted by ${signal}`));
      else resolve(code ?? 1);
    });
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const configPath = path.join(appDir, `.wrangler-assets-${process.pid}-${Date.now()}.json`);
  const stageDir = path.join(appDir, `.wrangler-assets-stage-${process.pid}-${Date.now()}`);
  const historyDir = path.join(os.homedir(), '.cache', 'iris-deploy-assets', options.name);
  try {
    const staged = stageDeployAssets({
      distDir: path.resolve(appDir, options.assets),
      stageDir,
      historyDir,
      maxGenerations: 4,
    });
    console.log(
      `Staged ${staged.currentCount} current and ${staged.retainedCount} previous hashed assets (${staged.generationCount} generation${staged.generationCount === 1 ? '' : 's'} kept)`,
    );
    const config = {
      name: options.name,
      compatibility_date: options.compatibilityDate,
      main: path.relative(appDir, path.resolve(appDir, options.script)),
      assets: {
        directory: path.relative(appDir, stageDir),
        binding: 'ASSETS',
        run_worker_first: ['/', '/index.html', '/bridge', '/bridge.html'],
        html_handling: 'none',
      },
    };
    await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
    const args = [`wrangler@${options.wranglerVersion}`, 'deploy', '--config', configPath, '--keep-vars'];
    for (const route of options.routes) args.push('--route', route);
    for (const domain of options.domains) args.push('--domain', domain);
    const code = await run('npx', args, appDir);
    if (code !== 0) process.exitCode = code;
  } finally {
    await rm(configPath, { force: true });
    await rm(stageDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
