/**
 * The Vite plugin of the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 1.2), registered in
 * vite.config.ts. It only loads the bundled server (dist-server/server.mjs, built by
 * server/build.mjs) and attaches it to Vite's HTTP server:
 *  - `vite dev`: builds the bundle first and keeps rebuilding it (esbuild watch); restart the dev
 *    server to run changed server code;
 *  - `vite preview`: uses the bundle `npm run build` wrote next to dist/.
 * This file is bundled into the Vite config, so it imports nothing from src/ (no aliases there).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';

interface ServerModule {
  attachToVite(server: unknown, allowedHosts: readonly string[] | true | undefined, opts: { workerFile: string }): unknown;
}

async function load(root: string): Promise<ServerModule | null> {
  const bundle = join(root, 'dist-server', 'server.mjs');
  if (!existsSync(bundle)) return null;
  return (await import(pathToFileURL(bundle).href)) as ServerModule;
}

export function isopolisMultiplayerPlugin(): Plugin {
  return {
    name: 'isopolis-multiplayer',
    configureServer(server: ViteDevServer) {
      // Vitest and vite-node run a Vite server too, one that never listens: nothing to attach there.
      const http = server.httpServer;
      if (process.env['VITEST'] || server.config.server.middlewareMode || !http) return;
      const root = server.config.root;
      // Requests that arrive before the bundle is loaded fall through to Vite (a 404 for /mp/*).
      type Handler = (req: unknown, res: unknown, next: () => void) => void;
      let handler: Handler | null = null;
      server.middlewares.use((req, res, next) => (handler ? handler(req, res, next) : next()));
      http.once('listening', () => {
        void (async () => {
          const { buildServer } = (await import(pathToFileURL(join(root, 'server', 'build.mjs')).href)) as { buildServer(o: { watch: boolean }): Promise<unknown> };
          await buildServer({ watch: true });
          const mod = await load(root);
          const viteClose = server.close.bind(server);
          const proxy = {
            httpServer: http,
            config: server.config,
            middlewares: { use: (fn: Handler) => (handler = fn) },
            // Vite awaits server.close() before it exits: the city server saves its cities there.
            get close() {
              return viteClose;
            },
            set close(fn: () => Promise<void>) {
              server.close = fn;
            },
          };
          mod?.attachToVite(proxy, server.config.server.allowedHosts, { workerFile: join(root, 'dist-server', 'simWorker.mjs') });
        })().catch((err: unknown) => server.config.logger.error(`[mp] the city server did not start: ${err instanceof Error ? err.message : String(err)}`));
      });
    },
    async configurePreviewServer(server: PreviewServer) {
      const root = server.config.root;
      const mod = await load(root);
      if (!mod) {
        server.config.logger.warn('[mp] dist-server/ is missing: run `npm run build` for the city server (single player works without it)');
        return;
      }
      mod.attachToVite(server, server.config.preview.allowedHosts, { workerFile: join(root, 'dist-server', 'simWorker.mjs') });
    },
  };
}
