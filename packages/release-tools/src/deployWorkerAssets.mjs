import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { stageDeployAssets } from './assetRetention.mjs';
import { resolveCloudflareEnvironment } from './cloudflare.mjs';

function takeFlagValue(args, flag) {
  const value = args.shift();
  if (!value) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

export function releaseIdForIndexHtml(indexHtml) {
  return createHash('sha256').update(indexHtml).digest('hex').slice(0, 16);
}

export function parseDeployWorkerAssetsArgs(argv, defaults = {}, extraFlagHandlers = {}) {
  const options = {
    routes: [],
    domains: [],
    wranglerVersion: defaults.wranglerVersion ?? '4',
    ...(defaults.script ? { script: defaults.script } : {}),
    ...(defaults.assets ? { assets: defaults.assets } : {}),
    ...(defaults.name ? { name: defaults.name } : {}),
    ...(defaults.compatibilityDate ? { compatibilityDate: defaults.compatibilityDate } : {}),
  };

  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === '--script') {
      options.script = takeFlagValue(args, arg);
      continue;
    }
    if (arg === '--assets') {
      options.assets = takeFlagValue(args, arg);
      continue;
    }
    if (arg === '--name') {
      options.name = takeFlagValue(args, arg);
      continue;
    }
    if (arg === '--compatibility-date') {
      options.compatibilityDate = takeFlagValue(args, arg);
      continue;
    }
    if (arg === '--wrangler-version') {
      options.wranglerVersion = takeFlagValue(args, arg);
      continue;
    }
    if (arg === '--route') {
      options.routes.push(takeFlagValue(args, arg));
      continue;
    }
    if (arg === '--domain') {
      options.domains.push(takeFlagValue(args, arg));
      continue;
    }
    if (typeof extraFlagHandlers[arg] === 'function') {
      extraFlagHandlers[arg](options, () => takeFlagValue(args, arg));
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  for (const key of ['script', 'assets', 'name', 'compatibilityDate']) {
    if (!options[key]) {
      throw new Error(
        `Missing required option: --${key.replace(/[A-Z]/g, (match) => `-${match.toLowerCase()}`)}`,
      );
    }
  }

  return options;
}

export function buildWorkerAssetsConfig(appDir, options, configOptions = {}) {
  const runWorkerFirst = configOptions.runWorkerFirst;
  const assets = {
    directory: path.relative(appDir, path.resolve(appDir, options.assets)),
    binding: 'ASSETS',
    ...(runWorkerFirst ? { run_worker_first: runWorkerFirst } : {}),
    ...(configOptions.htmlHandling ? { html_handling: configOptions.htmlHandling } : {}),
    ...(configOptions.notFoundHandling ? { not_found_handling: configOptions.notFoundHandling } : {}),
  };

  const config = {
    name: options.name,
    compatibility_date: options.compatibilityDate,
    main: path.relative(appDir, path.resolve(appDir, options.script)),
    assets,
  };

  const vars = {
    ...(configOptions.vars ?? {}),
    ...(options.assetReleaseId ? { [configOptions.assetReleaseIdVar ?? 'IRIS_ASSET_RELEASE_ID']: options.assetReleaseId } : {}),
  };
  if (Object.keys(vars).length > 0) {
    config.vars = vars;
  }

  if (typeof configOptions.extendConfig === 'function') {
    return configOptions.extendConfig(config, options);
  }
  return config;
}

function runProcess(command, args, cwd, env = process.env) {
  console.log(`$ ${[command, ...args].join(' ')}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (signal) {
        reject(new Error(`deploy interrupted by ${signal}`));
        return;
      }
      resolve(code ?? 1);
    });
  });
}

export async function deployWorkerAssets({
  appDir,
  options,
  runWorkerFirst,
  htmlHandling,
  notFoundHandling,
  includeAssetReleaseId = false,
  assetReleaseIdVar = 'IRIS_ASSET_RELEASE_ID',
  vars,
  extendConfig,
  maxGenerations = 4,
  resolveCloudflareEnv = false,
  usePnpmWrangler = false,
  env = process.env,
  runner = runProcess,
}) {
  const resolvedOptions = { ...options };
  if (includeAssetReleaseId && !resolvedOptions.assetReleaseId) {
    resolvedOptions.assetReleaseId = releaseIdForIndexHtml(
      await readFile(path.join(path.resolve(appDir, resolvedOptions.assets), 'index.html')),
    );
  }

  const configPath = path.join(appDir, `.wrangler-assets-${process.pid}-${Date.now()}.json`);
  const stageDir = path.join(appDir, `.wrangler-assets-stage-${process.pid}-${Date.now()}`);
  const historyDir = path.join(os.homedir(), '.cache', 'iris-deploy-assets', resolvedOptions.name);

  try {
    const staged = stageDeployAssets({
      distDir: path.resolve(appDir, resolvedOptions.assets),
      stageDir,
      historyDir,
      maxGenerations,
    });
    console.log(
      `Staged ${staged.currentCount} current and ${staged.retainedCount} previous hashed assets (${staged.generationCount} generation${staged.generationCount === 1 ? '' : 's'} kept)`,
    );

    const config = buildWorkerAssetsConfig(
      appDir,
      { ...resolvedOptions, assets: stageDir },
      { runWorkerFirst, htmlHandling, notFoundHandling, assetReleaseIdVar, vars, extendConfig },
    );
    await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);

    const deployArgs = ['deploy', '--config', configPath, '--keep-vars'];
    for (const route of resolvedOptions.routes ?? []) {
      deployArgs.push('--route', route);
    }
    for (const domain of resolvedOptions.domains ?? []) {
      deployArgs.push('--domain', domain);
    }

    const deployEnv = resolveCloudflareEnv
      ? await resolveCloudflareEnvironment(env)
      : env;

    const status = usePnpmWrangler
      ? await runner('pnpm', ['exec', 'wrangler', ...deployArgs], appDir, deployEnv)
      : await runner('npx', [`wrangler@${resolvedOptions.wranglerVersion}`, ...deployArgs], appDir, deployEnv);

    return { status, staged, config };
  } finally {
    await rm(configPath, { force: true });
    await rm(stageDir, { recursive: true, force: true });
  }
}

export async function runDeployWorkerAssetsCli({
  appDir,
  argv = process.argv.slice(2),
  defaults,
  extraFlagHandlers,
  validateOptions,
  ...deployOptions
}) {
  const options = parseDeployWorkerAssetsArgs(argv, defaults, extraFlagHandlers);
  if (typeof validateOptions === 'function') {
    await validateOptions(options);
  }
  const { status } = await deployWorkerAssets({
    appDir,
    options,
    ...deployOptions,
  });
  if (status !== 0) {
    process.exitCode = status;
  }
  return status;
}
