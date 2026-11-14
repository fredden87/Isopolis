/**
 * WebRTC for the city server through geckos.io and node-datachannel (docs/MULTIPLAYER_SERVER_PLAN.md
 * phase 3, steps 3.2 and 3.3; ported from gta2-web server/geckos.js). The signalling is HTTP on the
 * page's own port (`/.wrtc/v2/...`, so it is same-origin and HTTPS whenever the page is, for example
 * behind `tailscale serve`); the data channel runs over UDP straight to this machine. Every data channel
 * becomes a `ServerPeer` whose frames go through the reliable layer of core/net/datagram.ts, so the rest
 * of the server cannot tell it from a WebSocket.
 *
 * Environment (all optional):
 *   ISOPOLIS_MP_GECKOS=0           no WebRTC endpoint (every client uses the WebSocket)
 *   ISOPOLIS_MP_UDP_PORT_MIN, ISOPOLIS_MP_UDP_PORT_MAX
 *                                  the UDP ports WebRTC may use (both or neither; 1025..65535). All
 *                                  connections share one port of the range (ICE UDP multiplexing).
 *   ISOPOLIS_MP_UDP_BIND           the address to bind the UDP port to (default: all)
 *   ISOPOLIS_MP_UDP_ANNOUNCE       more addresses of this machine to offer the pages, comma-separated
 *                                  IPv4 (for example the LAN address: libjuice gathers only the first
 *                                  few interface addresses, so on a machine with many (Docker bridges)
 *                                  the LAN one may be missing). Needs the shared port (the default).
 *   ISOPOLIS_MP_ICE_SERVERS        JSON: a list of STUN/TURN servers, strings or { urls, username?,
 *                                  credential? }, for players across the internet
 */
import type { IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import type { ServerChannel } from '@geckos.io/server';
import { DatagramLink } from '../src/core/net/datagram';
import { MAX_CLIENT_FRAME } from '../src/core/net/wire';
import { clientAddress } from './hosts';
import type { ServerPeer } from './peer';

export interface GeckosAttachOptions {
  /** May this signalling request open a connection (the Origin and Host checks)? */
  allow(req: IncomingMessage): boolean;
  /** A new client connection over a data channel. */
  onPeer(peer: ServerPeer): void;
  log?(msg: string): void;
  env: Record<string, string | undefined>;
}

export interface GeckosHandle {
  /** Open WebRTC connections. */
  peers(): number;
  close(): void;
}

/** At most this many WebRTC connections at once (signalling included). */
export const MAX_PEERS = 64;
/** A connection whose page has not opened its data channel this long after the signalling is closed (the page gives up after 6 s). */
export const SIGNAL_TIMEOUT_MS = 15000;
/** Unreliable frames are dropped rather than queued while this many bytes wait to go out on a channel. */
export const MAX_BUFFERED = 256 * 1024;
/** A closing peer's reliable frames (the ERROR saying why) get this long to be acknowledged. */
export const CLOSE_FLUSH_MS = 2000;
/**
 * geckos.io's signalling routes, exactly as it tests for them (anywhere in the request target, its "."
 * unescaped: /xwrtc/v2/... is one of its routes too): every request it takes gets the checks below.
 */
export const SIGNAL_PATH = new RegExp('/.wrtc/v2');
const NEW_CONNECTION = new RegExp('/.wrtc/v2/connections$');
const MAX_SIGNAL_BODY = 64 * 1024;

export interface IceServer {
  urls: string;
}

/** The WebRTC options of the environment (see above). */
export interface GeckosOptions {
  portRange?: { min: number; max: number };
  bindAddress?: string;
  iceServers?: IceServer[];
  announce?: string[];
}

const ICE_URL = /^(stun|turn)s?:/;

/** A STUN/TURN server of ISOPOLIS_MP_ICE_SERVERS as geckos.io takes it: one URL (a TURN login inside it). */
function iceUrls(entry: unknown): string[] {
  const bad = (): never => {
    throw new Error('ISOPOLIS_MP_ICE_SERVERS: expected a JSON list of "stun:host:port" strings or { urls, username, credential } objects');
  };
  if (typeof entry === 'string') return ICE_URL.test(entry) ? [entry] : bad();
  if (typeof entry !== 'object' || entry === null) return bad();
  const e = entry as { urls?: unknown; username?: unknown; credential?: unknown };
  const list = typeof e.urls === 'string' ? [e.urls] : Array.isArray(e.urls) ? (e.urls as unknown[]) : bad();
  return list.map((u) => {
    if (typeof u !== 'string' || !ICE_URL.test(u)) return bad();
    if (typeof e.username === 'string' && typeof e.credential === 'string' && /^turns?:/.test(u) && !u.includes('@')) {
      const at = u.indexOf(':') + 1;
      return `${u.slice(0, at)}${encodeURIComponent(e.username)}:${encodeURIComponent(e.credential)}@${u.slice(at)}`;
    }
    return u;
  });
}

/** The WebRTC options of the environment; throws on a malformed value (the server does not start half-configured). */
export function geckosOptions(env: Record<string, string | undefined> = process.env): GeckosOptions {
  const o: GeckosOptions = {};
  const lo = env['ISOPOLIS_MP_UDP_PORT_MIN'];
  const hi = env['ISOPOLIS_MP_UDP_PORT_MAX'];
  if (lo !== undefined || hi !== undefined) {
    const min = Number(lo);
    const max = Number(hi);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1025 || max > 65535 || min > max) {
      throw new Error(`ISOPOLIS_MP_UDP_PORT_MIN=${lo} ISOPOLIS_MP_UDP_PORT_MAX=${hi}: expected two ports, 1025 <= min <= max <= 65535`);
    }
    o.portRange = { min, max };
  }
  const bind = env['ISOPOLIS_MP_UDP_BIND'];
  if (bind) o.bindAddress = bind;
  const iceRaw = env['ISOPOLIS_MP_ICE_SERVERS']?.trim();
  if (iceRaw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(iceRaw);
    } catch {
      throw new Error('ISOPOLIS_MP_ICE_SERVERS is not valid JSON');
    }
    if (!Array.isArray(parsed)) throw new Error('ISOPOLIS_MP_ICE_SERVERS: expected a JSON list');
    const urls = parsed.flatMap(iceUrls);
    if (urls.length) o.iceServers = urls.map((u) => ({ urls: u }));
  }
  const announce = (env['ISOPOLIS_MP_UDP_ANNOUNCE'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const a of announce) {
    if (!/^(\d{1,3})(\.\d{1,3}){3}$/.test(a) || a.split('.').some((n) => Number(n) > 255)) throw new Error(`ISOPOLIS_MP_UDP_ANNOUNCE: "${a}" is not an IPv4 address`);
  }
  if (announce.length) o.announce = announce;
  return o;
}

/** Local preference of an announced host candidate (below the gathered ones). */
const ANNOUNCE_PRIORITY = (126 << 24) + (100 << 8) + 255;

export interface Candidate {
  candidate: string;
  sdpMid: string;
}

/**
 * The server's candidates as geckos.io hands them to a page (a JSON list of { candidate, sdpMid }), with the
 * announced addresses added once per connection: host candidates on the port of its gathered ones (every
 * connection shares that one UDP port).
 */
export function withAnnounced(list: Candidate[], announce: string[], done: boolean): { list: Candidate[]; added: boolean } {
  const first = list[0];
  if (done || !first) return { list, added: false };
  const port = / UDP \d+ \S+ (\d+) typ /.exec(first.candidate)?.[1];
  if (!port) return { list, added: false };
  const have = new Set(list.map((c) => / UDP \d+ (\S+) /.exec(c.candidate)?.[1]));
  const extra = announce
    .filter((ip) => !have.has(ip))
    .map((ip, i) => ({ candidate: `a=candidate:a${i + 1} 1 UDP ${ANNOUNCE_PRIORITY - i} ${ip} ${port} typ host`, sdpMid: first.sdpMid }));
  return { list: [...list, ...extra], added: true };
}

// ---------------------------------------------------------------- the native module

type GeckosModule = typeof import('@geckos.io/server');
type NdcModule = typeof import('node-datachannel');

let loaded: Promise<{ geckos: GeckosModule['geckos']; cleanup: NdcModule['cleanup'] } | { error: string }> | null = null;

/** Loads geckos.io and node-datachannel once; the native module may be missing for this platform. */
function load(): NonNullable<typeof loaded> {
  loaded ??= (async () => {
    try {
      const g = await import('@geckos.io/server');
      const n = await import('node-datachannel');
      return { geckos: g.geckos, cleanup: n.cleanup };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  })();
  return loaded;
}

/** Is the WebRTC endpoint available here? */
export async function geckosAvailable(env: Record<string, string | undefined> = process.env): Promise<{ ok: boolean; reason: string | null }> {
  if (env['ISOPOLIS_MP_GECKOS'] === '0') return { ok: false, reason: 'ISOPOLIS_MP_GECKOS=0' };
  const m = await load();
  if ('error' in m) return { ok: false, reason: `@geckos.io/server could not be loaded: ${m.error}` };
  return { ok: true, reason: null };
}

interface Connection {
  channel: ServerChannel;
  close(): Promise<void>;
}

interface Endpoint {
  connections: Map<string, Connection>;
  onPeer(channel: ServerChannel): void;
}

/**
 * The attached endpoints of this process. geckos.io announces every new channel on one process-wide event,
 * and its own close handler clears that event's listeners and shuts the native library down for everyone:
 * when Vite restarts its dev server, the new server is attached before the old one closes. So one listener
 * hands each channel to the endpoint it belongs to, and each endpoint closes only its own connections.
 */
const live = new Set<Endpoint>();
let dispatching = false;

/** Limits that tests turn down. */
export interface GeckosTuning {
  maxPeers?: number;
  signalTimeoutMs?: number;
}

/** What `attachGeckosWith` hands back beyond the handle: geckos.io's own server, for tests. */
export interface GeckosEndpoint extends GeckosHandle {
  io: { connections: Map<string, Connection>; connectionsManager: { createConnection: (...a: unknown[]) => Promise<unknown> } };
  options: GeckosOptions;
}

/** Attaches geckos.io to the HTTP server; resolves with null when WebRTC is off or unavailable. */
export async function attachGeckos(http: HttpServer, o: GeckosAttachOptions): Promise<GeckosHandle | null> {
  return attachGeckosWith(http, o);
}

/** `attachGeckos` with the limits adjustable (the signalling's tests). */
export async function attachGeckosWith(http: HttpServer, o: GeckosAttachOptions, tuning: GeckosTuning = {}): Promise<GeckosEndpoint | null> {
  const log = o.log ?? (() => undefined);
  if (o.env['ISOPOLIS_MP_GECKOS'] === '0') {
    log('no WebRTC transport (ISOPOLIS_MP_GECKOS=0): WebSocket only');
    return null;
  }
  const lib = await load();
  if ('error' in lib) {
    log(`no WebRTC transport (@geckos.io/server could not be loaded: ${lib.error}): WebSocket only`);
    return null;
  }
  const opts = geckosOptions(o.env);
  const { announce, ...ioOpts } = opts;
  const maxPeers = tuning.maxPeers ?? MAX_PEERS;
  const signalTimeoutMs = tuning.signalTimeoutMs ?? SIGNAL_TIMEOUT_MS;
  /** Connections whose candidates already carry the announced addresses. */
  const announced = new Set<string>();
  /** New-connection requests being made (geckos.io adds a connection only after several awaits, also when the page has gone). */
  let signalling = 0;
  /** The channels whose data channel opened (a peer). */
  const opened = new WeakSet<object>();
  /** The peers of this endpoint. */
  const peers = new Set<GeckosPeer>();
  const io = lib.geckos({
    ...ioOpts,
    // The reliable layer must not lose its frames to geckos.io's own buffering either.
    autoManageBuffering: false,
    // The answer's CORS header names only a page of this server (same-origin pages need none).
    cors: { origin: (req: IncomingMessage) => (o.allow(req) ? (req.headers.origin ?? 'null') : 'null'), allowAuthorization: false },
    // The page's address (clientAddress) as the channel's userData: the per-address limit of the cities.
    authorization: async (_auth: string | undefined, req: IncomingMessage) => (o.allow(req) ? { address: clientAddress(req) } : false),
  });
  const conns = (io as unknown as { connections: Map<string, Connection> }).connections;
  const closeBefore = new Set(http.listeners('close'));
  io.addServer(http);
  for (const l of http.listeners('close')) if (!closeBefore.has(l)) http.removeListener('close', l as () => void);

  const entry: Endpoint = {
    connections: conns,
    onPeer: (channel) => {
      opened.add(channel);
      const peer = geckosPeer(channel, log, () => peers.delete(peer));
      peers.add(peer);
      o.onPeer(peer);
    },
  };
  live.add(entry);

  let closed = false;
  const shutdown = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    live.delete(entry);
    for (const p of [...peers]) p.terminate();
    await Promise.all([...conns.values()].map((c) => c.close().catch(() => undefined)));
    // The native library's threads go only when no endpoint uses it any more (they would keep the process alive).
    if (!live.size) {
      try {
        lib.cleanup();
      } catch {
        // exiting anyway
      }
    }
  };
  http.once('close', () => void shutdown());

  // geckos.io now owns the 'request' listener (it calls the app's for other paths). Its routes answer twice on
  // some malformed requests, a rejection nothing catches: it must not stop the server (the whole app). The
  // Origin check (a page of this server only), a body limit (geckos.io reads a body whole, whatever its size:
  // one without a length is refused) and the connection limit come first. The limit counts the connections
  // being made (geckos.io's own authorization hook runs before several awaits: a burst of requests would all
  // pass it); a connection whose data channel does not open in time is closed (a page that never answers
  // would hold its place for ever).
  type Listener = (this: HttpServer, req: IncomingMessage, res: ServerResponse) => unknown;
  const geckosListener = http.listeners('request').at(-1) as Listener | undefined;
  if (!geckosListener) {
    log('no WebRTC transport (geckos.io installed no request handler): WebSocket only');
    await shutdown();
    return null;
  }
  http.removeListener('request', geckosListener as unknown as (...a: unknown[]) => void);
  http.on('request', (req, res) => {
    let making = false;
    if (typeof req.url === 'string' && SIGNAL_PATH.test(req.url)) {
      // Every request names a host the server answers; a page's POST also carries its Origin.
      if (!(req.method === 'POST' || req.headers.origin !== undefined ? o.allow(req) : o.allow(withOrigin(req)))) {
        res.statusCode = 403;
        res.end('403: Forbidden');
        return;
      }
      if (req.headers['transfer-encoding'] !== undefined) {
        res.statusCode = 411;
        res.end('411: Length Required');
        return;
      }
      if (Number(req.headers['content-length'] ?? 0) > MAX_SIGNAL_BODY) {
        res.statusCode = 413;
        res.end('413: Payload Too Large');
        return;
      }
      if (req.method === 'POST' && NEW_CONNECTION.test(req.url)) {
        if (conns.size + signalling >= maxPeers) {
          res.statusCode = 503;
          res.end('503: Service Unavailable');
          return;
        }
        // Counted until geckos.io's route has finished (below), not until the page hangs up.
        signalling++;
        making = true;
        const end = res.end.bind(res) as (...a: unknown[]) => unknown;
        (res as unknown as { end: unknown }).end = (body?: unknown, ...rest: unknown[]) => {
          let id: string | null = null;
          try {
            const parsed = res.statusCode === 200 && typeof body === 'string' ? (JSON.parse(body) as { id?: unknown }) : null;
            id = typeof parsed?.id === 'string' ? parsed.id : null;
          } catch {
            // no connection
          }
          if (id !== null) {
            const cid = id;
            const close = (): void => {
              const c = conns.get(cid);
              if (c && !opened.has(c.channel)) c.close().catch(() => undefined);
            };
            // Made for a page that has gone (its request aborted): closed at once.
            if (res.destroyed || req.destroyed) close();
            else setTimeout(close, signalTimeoutMs).unref?.();
          }
          return end(body, ...rest);
        };
      }
      const cand = announce && req.method === 'GET' ? /\/connections\/([0-9a-zA-Z]+)\/additional-candidates$/.exec(req.url) : null;
      if (cand && announce) {
        const id = cand[1] ?? '';
        const end = res.end.bind(res) as (...a: unknown[]) => unknown;
        (res as unknown as { end: unknown }).end = (body?: unknown, ...rest: unknown[]) => {
          if (res.statusCode === 200 && typeof body === 'string') {
            try {
              const r = withAnnounced(JSON.parse(body) as Candidate[], announce, announced.has(id));
              if (r.added) {
                announced.add(id);
                body = JSON.stringify(r.list);
              }
            } catch {
              // geckos.io's own answer, unchanged
            }
          }
          // Forget connections that are gone.
          if (announced.size > 2 * maxPeers) for (const k of announced) if (!conns.has(k)) announced.delete(k);
          return end(body, ...rest);
        };
      }
    }
    let r: unknown;
    try {
      r = geckosListener.call(http, req, res);
    } catch (e) {
      r = Promise.reject(e);
    }
    if (making) void Promise.resolve(r).finally(() => signalling--).catch(() => undefined);
    Promise.resolve(r).catch((e: unknown) => {
      log(`WebRTC signalling: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end();
      } else res.destroy();
    });
  });
  if (!dispatching) {
    dispatching = true;
    io.onConnection((channel) => {
      for (const e of live) {
        if (e.connections.get(channel.id as string)?.channel === channel) {
          e.onPeer(channel);
          return;
        }
      }
    });
  }
  log(`WebRTC transport (geckos.io): UDP ${opts.portRange ? `${opts.portRange.min}-${opts.portRange.max}` : 'port picked by the OS'}${announce ? `, also offered at ${announce.join(' ')}` : ''}${opts.iceServers ? `, ICE ${opts.iceServers.map((s) => s.urls).join(' ')}` : ''}`);
  return {
    peers: () => peers.size,
    close: () => void shutdown(),
    io: io as unknown as GeckosEndpoint['io'],
    options: opts,
  };
}

/** A same-origin GET carries no Origin: the Host check alone, by naming the request's own host as its origin. */
function withOrigin(req: IncomingMessage): IncomingMessage {
  const host = req.headers.host;
  const view = Object.create(req) as IncomingMessage;
  Object.defineProperty(view, 'headers', { value: { ...req.headers, ...(host ? { origin: `http://${host}` } : {}) } });
  return view;
}

type GeckosPeer = ServerPeer & { terminate(): void };

/** A geckos.io channel as a peer of the city server. */
function geckosPeer(channel: ServerChannel, log: (msg: string) => void, forget: () => void): GeckosPeer {
  let closing = false;
  let gone = false;
  const finish = (reason?: string): void => {
    if (gone) return;
    gone = true;
    link.end('closed', false);
    channel.close().catch(() => undefined);
    forget();
    peer.onClose?.(reason);
  };
  const peer: GeckosPeer = {
    transport: 'webrtc',
    address: (channel.userData as { address?: string | null } | undefined)?.address ?? null,
    onMessage: null,
    onClose: null,
    isOpen: () => !gone && !closing,
    send(bytes, reliable) {
      if (!gone) link.send(bytes, reliable);
    },
    buffered: () => (gone ? 0 : link.buffered()),
    /** After the reliable frames sent so far are acknowledged (at most CLOSE_FLUSH_MS): CLOSE (why), then the channel. */
    close(reason) {
      if (closing || gone) return;
      closing = true;
      const t0 = Date.now();
      const wait = (): void => {
        if (gone) return;
        if (!link.flushed && Date.now() - t0 < CLOSE_FLUSH_MS) {
          setTimeout(wait, 20);
          return;
        }
        link.close(reason);
        setTimeout(() => finish(), 50);
      };
      wait();
    },
    terminate: () => finish(),
  };
  const link = new DatagramLink({
    sendDatagram: (d) => {
      if (!gone) channel.raw.emit(d);
    },
    canSendUnreliable: () => Number(channel.dataChannel?.bufferedAmount?.() ?? 0) < MAX_BUFFERED,
    onFrame: (f) => {
      if (closing || gone) return;
      try {
        peer.onMessage?.(f);
      } catch (err) {
        log(`WebRTC peer: ${err instanceof Error ? err.message : String(err)}`);
        finish('bad message');
      }
    },
    // The other end's CLOSE ('left' when the page quit) or a dead link.
    onClose: (reason) => {
      log(`WebRTC peer: ${reason}`);
      finish(reason);
    },
    options: { maxFrame: MAX_CLIENT_FRAME },
  });
  channel.onRaw((m) => {
    if (gone) return;
    try {
      // Binary only: a text message (or a JSON one geckos.io turned into anything else) is a bad message.
      if (m instanceof Uint8Array) link.receive(m);
      else if (m instanceof ArrayBuffer) link.receive(new Uint8Array(m));
      else if (!closing) finish('bad message');
    } catch (err) {
      log(`WebRTC peer: ${err instanceof Error ? err.message : String(err)}`);
      finish('bad message');
    }
  });
  channel.onDisconnect(() => {
    if (gone) return;
    gone = true;
    link.end('disconnected', false);
    forget();
    peer.onClose?.();
  });
  return peer;
}
