import { readFileSync } from 'node:fs';
import { basename, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { buildId } from './scripts/buildId.mjs';
import { isopolisMultiplayerPlugin } from './server/vite';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Model files are imported as `./models/x.glb?gz` and resolve to a URL. The production build
 * ships each one gzip-compressed as its own `x.glb-<hash>.gz` file and the game inflates it after
 * the fetch (core/render/assets.ts), so the download is the small size on every web server: most
 * static hosts do not compress `model/gltf-binary` themselves, and the files are six to ten times
 * larger raw. The dev server and the tests get the plain `.glb` from the source tree.
 */
function compressedModels(): Plugin {
  let build = false;
  let root = '';
  return {
    name: 'isopolis:compressed-models',
    enforce: 'pre',
    configResolved(config) {
      build = config.command === 'build';
      root = config.root;
    },
    load(id) {
      if (!id.endsWith('.glb?gz')) return null;
      const file = id.slice(0, -'?gz'.length);
      if (!build) return `export default ${JSON.stringify(`/${relative(root, file).split(sep).join('/')}`)};`;
      const ref = this.emitFile({ type: 'asset', name: `${basename(file)}.gz`, source: gzipSync(readFileSync(file), { level: 9 }) });
      return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
    },
  };
}

export default defineConfig({
  base: './',
  // The multiplayer version check (docs/MULTIPLAYER_SERVER_PLAN.md): a hash of every source file.
  define: { __ISOPOLIS_BUILD__: JSON.stringify(buildId(r('.'))) },
  plugins: [compressedModels(), isopolisMultiplayerPlugin()],
  resolve: { alias: { '@core': r('./src/core'), '@features': r('./src/features') } },
  worker: { format: 'es' },
  // Assets are fetched as files, never inlined into the script bundle.
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    sourcemap: false,
    assetsInlineLimit: 0,
    // sim.html: the simulation worker without the renderer (cross-browser determinism test).
    rollupOptions: { input: { main: r('./index.html'), sim: r('./sim.html') } },
  },
  server: { host: '127.0.0.1' },
  test: {
    include: ['src/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    // Child processes, not worker threads: node-datachannel (the WebRTC tests) aborts natively
    // inside a worker thread.
    pool: 'forks',
    // The city server's tests run the bundled simulation worker (dist-server/simWorker.mjs).
    globalSetup: ['./tests/setup/buildServer.ts'],
  },
});
