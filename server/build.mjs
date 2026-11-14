// Bundles the city server for Node with the esbuild that Vite brings
// (docs/MULTIPLAYER_SERVER_PLAN.md step 1.1):
//   dist-server/simWorker.mjs  the simulation worker_thread (server/simWorker.ts)
//   dist-server/server.mjs     the endpoint, cities and connections (server/plugin.ts)
// The `@core` and `@features` aliases resolve as in vite.config.ts; packages stay external (ws,
// geckos.io and node-datachannel load from node_modules). The bundle fails on DOM globals: the
// simulation must never reach browser code.
//
//   node server/build.mjs            build once
//   node server/build.mjs --watch    rebuild on changes (npm run dev)
import { build, context } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildId } from '../scripts/buildId.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist-server');

/** Fails the worker bundle when anything in it reaches the DOM or Three.js. */
const noBrowser = {
  name: 'isopolis-no-browser',
  setup(b) {
    b.onResolve({ filter: /^three(\/|$)/ }, (args) => ({ errors: [{ text: `The server bundle may not import Three.js (${args.path} from ${args.importer})` }] }));
    b.onResolve({ filter: /\/(render|ui|audio)(\/|$)/ }, (args) => {
      if (args.kind === 'entry-point') return undefined;
      return { errors: [{ text: `The server bundle may not import client code (${args.path} from ${args.importer})` }] };
    });
  },
};

function options() {
  return {
    entryPoints: { simWorker: join(root, 'server/simWorker.ts'), server: join(root, 'server/plugin.ts') },
    outdir: out,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    packages: 'external',
    sourcemap: 'linked',
    logLevel: 'warning',
    alias: { '@core': join(root, 'src/core'), '@features': join(root, 'src/features') },
    define: { __ISOPOLIS_BUILD__: JSON.stringify(buildId(root)), 'import.meta.env': '{}' },
    plugins: [noBrowser],
  };
}

/** Builds once, or (watch) keeps rebuilding; resolves after the first build. */
export async function buildServer({ watch = false } = {}) {
  if (!watch) {
    await build(options());
    return null;
  }
  const ctx = await context(options());
  await ctx.rebuild();
  await ctx.watch();
  return ctx;
}

export const SERVER_BUNDLE = join(out, 'server.mjs');
export const WORKER_BUNDLE = join(out, 'simWorker.mjs');

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const watch = process.argv.includes('--watch');
  await buildServer({ watch });
  if (!watch) console.log(`City server built: ${out}`);
}
