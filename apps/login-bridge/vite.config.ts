import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { buildSharedLoginFramePolicy } from '../../packages/identity/src/sharedLogin.ts';

const appRoot = fileURLToPath(new URL('.', import.meta.url));

function sanitizePortableHtml(html: string): string {
  return html
    .replace(/^\s*<link rel="modulepreload".*$/gm, '')
    .replace(/\s+crossorigin(?=[\s>])/g, '');
}

function portableAndFramePolicyPlugin(): Plugin {
  return {
    name: 'iris-login-portable-and-frame-policy',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: sanitizePortableHtml },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'iris-frame-policy.json',
        source: `${JSON.stringify(buildSharedLoginFramePolicy(), null, 2)}\n`,
      });
    },
  };
}

export default defineConfig({
  root: appRoot,
  base: './',
  plugins: [portableAndFramePolicyPlugin()],
  build: {
    outDir: resolve(appRoot, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        index: resolve(appRoot, 'index.html'),
        bridge: resolve(appRoot, 'bridge.html'),
      },
    },
  },
});
