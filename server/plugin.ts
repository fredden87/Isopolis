/**
 * The city server (docs/MULTIPLAYER_SERVER_PLAN.md step 1.2): attached to the HTTP server of
 * `vite dev` or `vite preview`, so one port carries the page and everything multiplayer:
 *
 *   GET  /mp/health               JSON: protocol, build, transports, cities (players, slots, queue)
 *   GET  /mp/health?city=<id>     JSON: that city only (the Multiplayer menu, before joining)
 *   POST /mp/cities               body: a save (the save codec's JSON) -> { id, owner }: a new city
 *   POST /mp/cities/<id>/load     header X-Isopolis-Owner, body: a save -> loads it into the city
 *   GET  /mp/cities/<id>/save     header X-Isopolis-Owner -> the city's save (the owner's copy)
 *   WS   /mp                      the game (core/net/wire.ts); Vite's HMR socket passes through
 *   /.wrtc/v2/*                   WebRTC signalling (server/geckos.ts), when available
 *
 * Only pages of this server may use it: the Origin must name the request's own host, and that host
 * must be one the server answers (Vite's allowedHosts plus ISOPOLIS_ALLOWED_HOSTS). This file is
 * bundled with esbuild into dist-server/server.mjs (server/build.mjs); `server/vite.ts` loads it.
 */
import type { IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { BUILD_ID } from '../src/core/net/build';
import { MP_PATH } from '../src/core/net/link';
import { MAX_CLIENT_FRAME, PROTOCOL_VERSION } from '../src/core/net/wire';
import { saveFromJson } from '../src/core/persistence/codec';
import { Cities } from './cities';
import { serveConnection, type ConnectionOptions } from './connection';
import { attachGeckos, type GeckosHandle } from './geckos';
import { allowedHostsFromEnv, clientAddress, sameOrigin, type AllowedHosts } from './hosts';
import { Bucket, MAX_SOCKETS } from './limits';
import type { ServerPeer } from './peer';
import { FileCityStore, MemoryCityStore, type CityStore } from './store';

/** Largest upload (a 256x256 city's save is about 1 MB). */
const MAX_UPLOAD = 16 * 1024 * 1024;

export interface MultiplayerOptions {
  /** The simulation worker bundle (dist-server/simWorker.mjs). */
  workerFile: string | URL;
  /** Where cities are saved; null keeps them in memory (tests). */
  dataDir: string | null;
  env?: Record<string, string | undefined>;
  allowedHosts?: AllowedHosts;
  log?: (msg: string) => void;
  maxSockets?: number;
  connection?: ConnectionOptions;
  /** Settings of the Cities (limits, timers) for tests. */
  cities?: Partial<ConstructorParameters<typeof Cities>[0]>;
  /** Store to use instead of dataDir (tests). */
  store?: CityStore;
}

export interface Multiplayer {
  cities: Cities;
  wss: WebSocketServer;
  geckos: GeckosHandle | null;
  /** The /mp/health and /mp/cities routes, as connect middleware. */
  middleware(req: IncomingMessage, res: ServerResponse, next: () => void): void;
  close(): Promise<void>;
}

/** A WebSocket as a peer (every frame is reliable over TCP). */
function wsPeer(ws: WebSocket, address: string | null): ServerPeer {
  const peer: ServerPeer = {
    transport: 'ws',
    address,
    onMessage: null,
    onClose: null,
    isOpen: () => ws.readyState === ws.OPEN,
    buffered: () => ws.bufferedAmount,
    send(bytes) {
      if (ws.readyState === ws.OPEN) ws.send(bytes);
    },
    close(reason) {
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(1008, Buffer.from(reason).subarray(0, 120).toString());
    },
    terminate: () => ws.terminate(),
  };
  ws.binaryType = 'nodebuffer';
  ws.on('message', (raw: Buffer, isBinary: boolean) => {
    if (!isBinary) {
      peer.close('text frames are not part of the protocol');
      return;
    }
    peer.onMessage?.(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
  });
  let closed = false;
  const closedOnce = (reason?: string): void => {
    if (closed) return;
    closed = true;
    peer.onClose?.(reason);
  };
  ws.on('close', (_code: number, reason: Buffer) => closedOnce(reason.toString() === 'left' ? 'left' : undefined));
  ws.on('error', () => closedOnce());
  return peer;
}

function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (b: Buffer) => {
      size += b.length;
      if (size > max) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      parts.push(b);
    });
    req.on('end', () => resolveBody(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

/** Attaches the city server to an HTTP server. */
export function attachMultiplayer(http: HttpServer, o: MultiplayerOptions): Multiplayer {
  const env = o.env ?? process.env;
  const log = o.log ?? (() => undefined);
  const allowedHosts = allowedHostsFromEnv(env, o.allowedHosts ?? []);
  const store: CityStore = o.store ?? (o.dataDir ? new FileCityStore(o.dataDir) : new MemoryCityStore());
  const maxCities = Number(env['ISOPOLIS_MP_MAX_CITIES']);
  const cities = new Cities({
    workerFile: o.workerFile,
    store,
    log,
    ...(Number.isInteger(maxCities) && maxCities > 0 ? { maxCities } : {}),
    ...o.cities,
  });
  const connOpts: ConnectionOptions = { log, ...o.connection };
  const serve = (peer: ServerPeer): void => void serveConnection(peer, cities, connOpts);

  let geckos: GeckosHandle | null = null;
  const geckosReady = attachGeckos(http, {
    allow: (req) => sameOrigin(req, allowedHosts),
    onPeer: serve,
    log,
    env,
  }).then(
    (g) => {
      geckos = g;
      if (g) log('WebRTC (geckos.io) is on');
    },
    (err: unknown) => log(`WebRTC is off: ${err instanceof Error ? err.message : String(err)}`),
  );

  const maxSockets = o.maxSockets ?? MAX_SOCKETS;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_FRAME, perMessageDeflate: { threshold: 1024 } });
  const onUpgrade = (req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://local');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (url.pathname !== MP_PATH) return; // Vite's own HMR socket and others
    if (!sameOrigin(req, allowedHosts)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (wss.clients.size >= maxSockets) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => serve(wsPeer(ws, clientAddress(req))));
  };
  http.on('upgrade', onUpgrade);

  const uploads = new Map<string, Bucket>();
  const uploadAllowed = (req: IncomingMessage): boolean => {
    const addr = clientAddress(req) ?? '?';
    let b = uploads.get(addr);
    if (!b) {
      if (uploads.size > 1000) uploads.clear();
      uploads.set(addr, (b = new Bucket({ rate: 0.1, burst: 4 })));
    }
    return b.take(1);
  };

  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://local');
    } catch {
      next();
      return;
    }
    const p = url.pathname;
    if (p !== `${MP_PATH}/health` && !p.startsWith(`${MP_PATH}/cities`)) {
      next();
      return;
    }
    const reply = (status: number, body: unknown): void => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    };
    if (p === `${MP_PATH}/health`) {
      const transports = geckos ? ['webrtc', 'ws'] : ['ws'];
      const one = url.searchParams.get('city');
      if (one !== null) {
        const info = cities.info(one);
        reply(info ? 200 : 404, { ok: info !== null, protocol: PROTOCOL_VERSION, build: BUILD_ID, transports, city: info });
        return;
      }
      reply(200, { ok: true, protocol: PROTOCOL_VERSION, build: BUILD_ID, transports, running: cities.running(), cities: cities.summary() });
      return;
    }
    // Everything else changes or reads a city: pages of this server only.
    if (!sameOrigin(req, allowedHosts)) {
      reply(403, { ok: false, error: 'Forbidden' });
      return;
    }
    const owner = String(req.headers['x-isopolis-owner'] ?? '');
    const m = /^\/mp\/cities(?:\/([0-9a-z]+)\/(load|save))?$/.exec(p);
    if (!m) {
      reply(404, { ok: false, error: 'Not found' });
      return;
    }
    const [, id, action] = m;
    if (!id && req.method === 'POST') {
      if (!uploadAllowed(req)) {
        reply(429, { ok: false, error: 'Too many cities: wait a minute' });
        return;
      }
      readBody(req, MAX_UPLOAD)
        .then((text) => cities.create(text))
        .then(
          (r) => reply(200, { ok: true, ...r }),
          (err: unknown) => reply(400, { ok: false, error: err instanceof Error ? err.message : 'The city could not be created' }),
        );
      return;
    }
    const city = id ? cities.get(id) : null;
    if (!city) {
      reply(404, { ok: false, error: 'No such city' });
      return;
    }
    if (action === 'load' && req.method === 'POST') {
      if (!uploadAllowed(req)) {
        reply(429, { ok: false, error: 'Too many uploads: wait a minute' });
        return;
      }
      readBody(req, MAX_UPLOAD)
        .then((text) => city.commandAsOwner(owner, 'core.load', saveFromJson(text)))
        .then(
          (r) => reply(r.ok ? 200 : 400, r.ok ? { ok: true } : { ok: false, error: r.error }),
          (err: unknown) => reply(400, { ok: false, error: err instanceof Error ? err.message : 'The save could not be read' }),
        );
      return;
    }
    if (action === 'save' && req.method === 'GET') {
      if (!city.isOwner(owner)) {
        reply(403, { ok: false, error: "Only the city's owner can download it" });
        return;
      }
      city.saveText().then(
        (text) => {
          if (text === null) return reply(409, { ok: false, error: 'The city is not running' });
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          res.end(text);
        },
        () => reply(500, { ok: false, error: 'The city could not be saved' }),
      );
      return;
    }
    reply(405, { ok: false, error: 'Method not allowed' });
  };

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      http.off('upgrade', onUpgrade);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await geckosReady;
      geckos?.close();
      await cities.closeAll();
    })();
    return closing;
  };
  http.on('close', () => void close());
  return { cities, wss, get geckos() { return geckos; }, middleware, close };
}

interface ViteLikeServer {
  httpServer: HttpServer | null;
  middlewares: { use(fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): void };
  config: { root: string; logger: { info(msg: string): void; warn(msg: string): void } };
  /** Vite awaits this before it exits on SIGINT/SIGTERM (and on `q`). */
  close?: () => Promise<void>;
}

/**
 * Attaches the city server to Vite's dev or preview server (server/vite.ts calls this). Every city
 * is saved before the process ends: Vite's own SIGINT/SIGTERM handling awaits `server.close()`,
 * which now saves the cities first.
 */
export function attachToVite(server: ViteLikeServer, allowedHosts: AllowedHosts | undefined, opts: { workerFile: string }): Multiplayer | null {
  const env = process.env;
  const log = (msg: string): void => server.config.logger.info(`[mp] ${msg}`);
  const http = server.httpServer;
  if (!http) return null;
  const dataDir = env['ISOPOLIS_MP_DATA_DIR'] ? resolve(env['ISOPOLIS_MP_DATA_DIR']) : join(server.config.root, 'server', 'data');
  const mp = attachMultiplayer(http, { workerFile: opts.workerFile, dataDir, env, allowedHosts: allowedHosts ?? [], log });
  server.middlewares.use(mp.middleware);
  const viteClose = server.close?.bind(server);
  if (viteClose) {
    server.close = async () => {
      log('saving the cities');
      await mp.close().catch((err: unknown) => log(`saving failed: ${err instanceof Error ? err.message : String(err)}`));
      await viteClose();
    };
  }
  // Vite handles SIGTERM (and Ctrl+C in a terminal) itself; SIGINT from a service manager or a
  // shell script would end the process without saving.
  if (!sigintHooked) {
    sigintHooked = true;
    process.once('SIGINT', () => {
      void (server.close ? server.close() : mp.close()).finally(() => process.exit(130));
    });
  }
  log(`city server on ${MP_PATH} (cities in ${dataDir})`);
  return mp;
}

let sigintHooked = false;
