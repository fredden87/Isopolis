/**
 * The relay's WebSocket server (docs/MULTIPLAYER_PLAN.md steps 4.1 and 4.5).
 *
 * A connection starts with a challenge. The room's creator sends `create` (room id and password
 * verifier), then every player answers with `auth` (an HMAC of the nonce keyed with the verifier).
 * After that the connection belongs to its room (`room.ts`) and speaks the session protocol.
 *
 * Limits: a token bucket per connection, a maximum message size (`maxPayload`), a maximum number
 * of rooms, and the room's own player limit. A connection that breaks them is closed.
 *
 * No timers while idle: rooms are kept in memory only while someone is connected (and loaded from
 * disk on demand), and the ping that finds dead connections runs only while there are any.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { NetMessage } from '../../src/core/net/protocol';
import { DEFAULTS, type RelayConfig } from './config';
import { macMatches, newNonce, TokenBucket } from './limits';
import { Room, type RoomConn, type RoomDeps } from './room';
import { ROOM_ID, RoomStore } from './store';

export interface RelayServer {
  /** The port actually listened on (useful with port 0). */
  readonly port: number;
  /** `ws://host:port` of this server. */
  readonly url: string;
  /** Rooms in memory (tests). */
  readonly rooms: ReadonlyMap<string, Room>;
  readonly store: RoomStore;
  /** Closes every connection, writes every room and stops listening. */
  close(): Promise<void>;
}

interface Connection {
  ws: WebSocket;
  conn: RoomConn;
  bucket: TokenBucket;
  nonce: string;
  /** The room this connection created (it becomes that room's host). */
  created: string | null;
  room: Room | null;
  alive: boolean;
}

export interface StartOptions extends Partial<RelayConfig> {
  log?(text: string): void;
  now?(): number;
}

export async function startRelay(options: StartOptions = {}): Promise<RelayServer> {
  const cfg: RelayConfig = { ...DEFAULTS, ...options };
  const log = options.log ?? ((text: string) => console.log(text));
  const now = options.now ?? (() => Date.now());
  const store = new RoomStore(cfg.dataDir, { debounceMs: cfg.persistDebounceMs, log });
  const stale = store.deleteStale(cfg.staleMs, now());
  if (stale) log(`deleted ${stale} room(s) without activity for ${Math.round(cfg.staleMs / 86400000)} days`);
  /** Every room that exists (on disk or new), for the room limit. */
  const known = new Set(store.ids());
  const rooms = new Map<string, Room>();
  const connections = new Set<Connection>();
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const deps: RoomDeps = {
    now,
    log,
    changed: (room) => {
      if (room.snapshot) store.schedule(room.id, () => room.toSaved());
    },
  };

  const roomFor = (id: string): Room | null => {
    const inMemory = rooms.get(id);
    if (inMemory) return inMemory;
    const saved = store.load(id);
    if (!saved) return null;
    const room = Room.restore(saved, deps);
    rooms.set(id, room);
    return room;
  };

  /** A room nobody is in leaves memory (it is written first; a room without a city is forgotten). */
  const release = (room: Room): void => {
    if (room.connected > 0) return;
    rooms.delete(room.id);
    if (room.snapshot) {
      store.schedule(room.id, () => room.toSaved());
      store.flush(room.id);
    } else {
      store.cancel(room.id);
      if (!store.exists(room.id)) known.delete(room.id);
    }
  };

  const http: Server = createServer((req, res) => {
    // A plain page for health checks and for people who open the address in a browser.
    res.writeHead(req.url === '/' || req.url === '/health' ? 200 : 404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(req.url === '/' || req.url === '/health' ? 'Isopolis relay: ok\n' : 'Not found\n');
  });
  const wss = new WebSocketServer({ server: http, maxPayload: cfg.maxMessageBytes });

  const startHeartbeat = (): void => {
    if (heartbeat) return;
    heartbeat = setInterval(() => {
      for (const c of connections) {
        if (!c.alive) {
          c.ws.terminate();
          continue;
        }
        c.alive = false;
        c.ws.ping();
      }
    }, cfg.heartbeatMs);
  };
  const stopHeartbeatIfIdle = (): void => {
    if (connections.size === 0 && heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  const refuse = (c: Connection, code: 'full' | 'denied', reason: string): void => {
    c.conn.send({ t: 'refuse', code, reason });
    c.ws.close(1008, code);
  };

  /** Messages before the room: `create` (the creator only) and `auth`. */
  const preAuth = (c: Connection, msg: { t: string; room?: unknown; keyHash?: unknown; mac?: unknown }): void => {
    const id = typeof msg.room === 'string' ? msg.room : '';
    if (msg.t === 'create') {
      if (c.created || !ROOM_ID.test(id) || typeof msg.keyHash !== 'string' || !/^[0-9a-f]{64}$/.test(msg.keyHash)) {
        c.ws.close(1008, 'bad create');
        return;
      }
      // An existing room is never touched: the auth that follows decides.
      if (rooms.has(id) || store.exists(id)) return;
      if (known.size >= cfg.maxRooms) {
        refuse(c, 'full', 'This relay server has no room for another city. Ask its owner.');
        return;
      }
      rooms.set(id, Room.create(id, msg.keyHash, deps));
      known.add(id);
      c.created = id;
      log(`room ${id.slice(0, 8)}: created`);
      return;
    }
    if (msg.t === 'auth') {
      const room = ROOM_ID.test(id) ? roomFor(id) : null;
      if (!room) {
        refuse(c, 'denied', 'This game no longer exists on the relay server.');
        return;
      }
      if (!macMatches(room.keyHash, c.nonce, msg.mac)) {
        refuse(c, 'denied', 'Wrong password: check the invite link.');
        release(room);
        return;
      }
      c.room = room;
      room.attach(c.conn, c.created === id);
      return;
    }
    c.ws.close(1008, 'authenticate first');
  };

  wss.on('connection', (ws: WebSocket, _req: IncomingMessage) => {
    const id = randomBytes(8).toString('hex');
    const c: Connection = {
      ws,
      conn: {
        id,
        send: (msg: NetMessage) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
        },
        close: (code, reason) => ws.close(code, reason),
      },
      bucket: new TokenBucket(cfg.ratePerSecond, cfg.rateBurst, now),
      nonce: newNonce(),
      created: null,
      room: null,
      alive: true,
    };
    connections.add(c);
    startHeartbeat();
    ws.on('pong', () => (c.alive = true));
    ws.on('message', (data: RawData, isBinary: boolean) => {
      // A connection being closed is not listened to any more.
      if (ws.readyState !== WebSocket.OPEN) return;
      c.alive = true;
      if (!c.bucket.take()) {
        log(`connection ${id}: too many messages, closed`);
        ws.close(1008, 'too many messages');
        return;
      }
      if (isBinary) {
        ws.close(1003, 'text only');
        return;
      }
      let msg: { t?: unknown };
      try {
        msg = JSON.parse(data.toString()) as { t?: unknown };
      } catch {
        ws.close(1007, 'malformed');
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') {
        ws.close(1007, 'malformed');
        return;
      }
      if (!c.room) {
        preAuth(c, msg as { t: string });
        return;
      }
      try {
        c.room.receive(c.conn, msg as NetMessage);
      } catch (err) {
        log(`room ${c.room.id.slice(0, 8)}: message ${String(msg.t)} failed (${err instanceof Error ? err.message : String(err)})`);
      }
    });
    ws.on('close', () => {
      connections.delete(c);
      stopHeartbeatIfIdle();
      const created = c.created ? rooms.get(c.created) : undefined;
      if (c.room) {
        c.room.detach(c.conn);
        release(c.room);
      } else if (created) release(created);
    });
    ws.on('error', () => undefined);
    c.conn.send({ t: 'challenge', nonce: c.nonce });
  });

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(cfg.port, cfg.host, () => resolve());
  });
  const port = (http.address() as AddressInfo).port;
  const shownHost = cfg.host === '0.0.0.0' || cfg.host === '::' ? '127.0.0.1' : cfg.host;

  return {
    port,
    url: `ws://${shownHost}:${port}`,
    rooms,
    store,
    close: async () => {
      for (const c of connections) c.ws.terminate();
      connections.clear();
      stopHeartbeatIfIdle();
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      for (const room of rooms.values()) if (room.snapshot) store.schedule(room.id, () => room.toSaved());
      store.close();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
