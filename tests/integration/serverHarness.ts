/**
 * Test harness of the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 1.6): the real endpoint
 * on an ephemeral port of a real http.Server, in this process, with the bundled simulation worker
 * (dist-server/simWorker.mjs, built by tests/setup/buildServer.ts). Clients are the browser's own
 * `ServerSession` + `SimClient` over a `ws` WebSocket, so nothing about the client is faked.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import WebSocket from 'ws';
import { SimClient } from '@core/client/simClient';
import { serverSocketUrl, WebSocketLink, type ServerLink, type SocketLike } from '@core/net/link';
import { ServerSession, type TokenStorage } from '@core/net/serverSession';
import { saveToJson } from '@core/persistence';
import { attachMultiplayer, type Multiplayer, type MultiplayerOptions } from '../../server/plugin';
import { MemoryCityStore } from '../../server/store';

export const WORKER_FILE = join(process.cwd(), 'dist-server', 'simWorker.mjs');

export interface TestServer {
  http: Server;
  mp: Multiplayer;
  port: number;
  base: string;
  store: MemoryCityStore;
  close(): Promise<void>;
}

export async function startServer(opts: Partial<MultiplayerOptions> = {}): Promise<TestServer> {
  const http = createServer();
  const store = (opts.store as MemoryCityStore | undefined) ?? new MemoryCityStore();
  const mp = attachMultiplayer(http, {
    workerFile: WORKER_FILE,
    dataDir: null,
    env: { ISOPOLIS_MP_GECKOS: '0' },
    store,
    // A flat map, so tests can build anywhere.
    cities: { city: { newGame: { size: 64, seed: 7, terrain: { flat: true }, difficulty: 0 } } },
    ...opts,
  });
  http.on('request', (req, res) => mp.middleware(req, res, () => {
    res.statusCode = 404;
    res.end();
  }));
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const port = (http.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/`;
  return {
    http,
    mp,
    port,
    base,
    store,
    close: async () => {
      await mp.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
      http.closeAllConnections?.();
    },
  };
}

/** A `ws` socket that says it comes from a page of `origin` (as a browser would). */
export function socketFactory(origin: string) {
  return (url: string): SocketLike => new WebSocket(url, { origin }) as unknown as SocketLike;
}

export function memoryStorage(): TokenStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

export interface TestPlayer {
  session: ServerSession;
  client: SimClient;
  links: ServerLink[];
}

/** A browser playing in `city`: its own ServerSession and SimClient (no DOM). */
export async function joinPlayer(
  server: TestServer,
  name: string,
  o: { city?: string; local?: TokenStorage; session?: TokenStorage; build?: string; connect?: boolean } = {},
): Promise<TestPlayer> {
  const links: ServerLink[] = [];
  const session = new ServerSession({
    city: o.city ?? 'main',
    name,
    local: o.local ?? memoryStorage(),
    session: o.session ?? memoryStorage(),
    build: o.build,
    reconnectMs: 20000,
    encodeSave: saveToJson,
    upload: async (path, body, owner) => {
      const res = await fetch(new URL(path, server.base), { method: 'POST', body, headers: { Origin: server.base.slice(0, -1), 'X-Isopolis-Owner': owner, 'Content-Type': 'application/json' } });
      const json = (await res.json()) as { ok: boolean; error?: string };
      return json;
    },
    open: async () => {
      const link = await WebSocketLink.connect(serverSocketUrl(server.base), { socket: socketFactory(server.base.slice(0, -1)) });
      links.push(link);
      return link;
    },
  });
  const client = new SimClient(session.connection, { session });
  if (o.connect !== false) {
    await session.connect();
    session.start();
    await client.ready;
  }
  return { session, client, links };
}

export function until(cond: () => boolean, ms = 10000, what = 'condition'): Promise<void> {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const check = (): void => {
      let ok = false;
      try {
        ok = cond();
      } catch {
        ok = false;
      }
      if (ok) return resolve();
      if (Date.now() - t0 > ms) return reject(new Error(`Timed out waiting for ${what}`));
      setTimeout(check, 10);
    };
    check();
  });
}

/** The values of a synced layer in a client's world mirror. */
export function layerOf(c: SimClient, id: string): number[] {
  const l = c.world.layers.get(id);
  return l ? Array.from(l.data) : [];
}
