/**
 * One client connection (docs/MULTIPLAYER_SERVER_PLAN.md steps 2.1 and 2.6, after gta2-web's
 * `connection()`): HELLO within HELLO_TIMEOUT_MS with this build, then one JOIN or RESUME, then
 * the city's messages until the client leaves. Every frame is size- and rate-limited; a client
 * over a limit has the frame dropped, and too many strikes close it. Nothing a client sends can
 * stop the server: every failure ends in closing that connection.
 */
import { BUILD_ID } from '../src/core/net/build';
import {
  decodeClient,
  encodeServer,
  ERROR_CODE,
  MAX_CLIENT_FRAME,
  PROTOCOL_VERSION,
  REFUSE_CODE,
  WireError,
  type ClientMsg,
  type ErrorCode,
} from '../src/core/net/wire';
import type { Cities } from './cities';
import { JoinRefused, type CityClient } from './city';
import { Bucket, HELLO_TIMEOUT_MS, LIMITS, type Limits } from './limits';
import type { ServerPeer } from './peer';

export interface ConnectionOptions {
  /** The build this server accepts (default this bundle's BUILD_ID). */
  build?: string;
  limits?: Partial<Limits>;
  helloTimeoutMs?: number;
  log?: (msg: string) => void;
}

export interface ConnectionStats {
  frames: number;
  dropped: number;
  strikes: number;
}

/** Serves one peer until it closes. Returns its stats (tests). */
export function serveConnection(peer: ServerPeer, cities: Cities, o: ConnectionOptions = {}): ConnectionStats {
  const lim: Limits = { ...LIMITS, ...o.limits };
  const buckets = {
    frames: new Bucket(lim.frames),
    bytes: new Bucket(lim.bytes),
    commands: new Bucket(lim.commands),
    chat: new Bucket(lim.chat),
    requests: new Bucket(lim.requests),
    cursors: new Bucket(lim.cursors),
  };
  const build = o.build ?? BUILD_ID;
  const stats: ConnectionStats = { frames: 0, dropped: 0, strikes: 0 };
  const strikes: number[] = [];
  let hello = false;
  let joining = false;
  let closed = false;
  let quit = false;
  const client: CityClient = { peer, address: peer.address, city: null, player: -1, stale: false, synced: false, view: new Set(), lastSeen: performance.now() };

  const send = (msg: Parameters<typeof encodeServer>[0]): void => {
    if (!peer.isOpen()) return;
    try {
      peer.send(encodeServer(msg), true);
    } catch {
      peer.terminate();
    }
  };
  const fail = (code: ErrorCode, message: string): void => {
    send({ t: 'error', code, message });
    peer.close(message);
  };
  const helloTimer = setTimeout(() => {
    if (!hello) fail(ERROR_CODE.TIMEOUT, 'Say hello first');
  }, o.helloTimeoutMs ?? HELLO_TIMEOUT_MS);
  helloTimer.unref?.();

  /** Over a limit: the frame is dropped; too many of those and the client is gone. */
  const strike = (why: string): void => {
    stats.dropped++;
    stats.strikes++;
    const now = performance.now();
    strikes.push(now);
    while (strikes.length && now - strikes[0]! > lim.strikeWindowMs) strikes.shift();
    if (strikes.length >= lim.strikes) {
      o.log?.(`client ${peer.address ?? '?'}: disconnected (${why})`);
      fail(ERROR_CODE.RATE, `Too many messages (${why})`);
    }
  };

  const handle = (raw: Uint8Array): void => {
    if (closed) return;
    stats.frames++;
    client.lastSeen = performance.now();
    if (raw.length > MAX_CLIENT_FRAME) {
      fail(ERROR_CODE.BAD_MESSAGE, `A frame of ${raw.length} bytes (at most ${MAX_CLIENT_FRAME})`);
      return;
    }
    if (!buckets.frames.take(1) || !buckets.bytes.take(raw.length)) {
      strike('rate');
      return;
    }
    let m: ClientMsg;
    try {
      m = decodeClient(raw);
    } catch (err) {
      fail(ERROR_CODE.BAD_MESSAGE, `Bad message: ${err instanceof WireError ? err.message : 'unreadable'}`);
      return;
    }
    if (!hello) {
      if (m.t !== 'hello') {
        fail(ERROR_CODE.STATE, 'Say hello first');
        return;
      }
      if (m.protocol !== PROTOCOL_VERSION || m.build !== build) {
        send({ t: 'refuse', code: REFUSE_CODE.VERSION, reason: 'This page is out of date: reload the page to play on the city server.' });
        peer.close('version');
        return;
      }
      hello = true;
      clearTimeout(helloTimer);
      return;
    }
    switch (m.t) {
      case 'hello':
        fail(ERROR_CODE.STATE, 'Hello twice');
        return;
      case 'join':
      case 'resume': {
        if (client.city || joining) {
          fail(ERROR_CODE.STATE, 'Already in a city');
          return;
        }
        if (!buckets.requests.take(1)) {
          strike('requests');
          return;
        }
        joining = true;
        const city = cities.get(m.city);
        const done = (err?: unknown): void => {
          joining = false;
          if (err === undefined) {
            // The connection went away while the city started: leave again.
            if (closed && client.city) client.city.leave(client, quit);
            return;
          }
          if (err instanceof JoinRefused) {
            send({ t: 'refuse', code: err.code, reason: err.message });
            // A place that is gone or still connected: the client may RESUME again or JOIN on this connection.
            if (err.code !== REFUSE_CODE.RESUME && err.code !== REFUSE_CODE.BUSY) peer.close(err.message);
          } else {
            o.log?.(`join failed: ${err instanceof Error ? err.message : String(err)}`);
            fail(ERROR_CODE.SERVER, 'The city server could not open this city');
          }
        };
        if (!city) {
          done(new JoinRefused(REFUSE_CODE.NO_CITY, 'There is no city with this link on the server'));
          return;
        }
        const p = m.t === 'join' ? cities.join(city, client, m.name, m.owner) : cities.resume(city, client, m.token);
        p.then(() => done(), done);
        return;
      }
      case 'ping':
        send({ t: 'pong', stamp: m.stamp });
        return;
      case 'leave':
        quit = true;
        client.city?.leave(client, true);
        peer.close('left');
        return;
    }
    const city = client.city;
    if (!city) {
      // Messages of a client that is still joining are dropped; anything else is out of order.
      if (!joining) fail(ERROR_CODE.STATE, 'Join a city first');
      return;
    }
    switch (m.t) {
      case 'cmd':
        if (!buckets.commands.take(1)) {
          strike('commands');
          send({ t: 'result', seq: m.seq, result: { ok: false, error: 'Too many commands: slow down' } });
          return;
        }
        city.command(client, m.seq, m.name, m.payload);
        return;
      case 'chat':
        if (!buckets.chat.take(1)) {
          strike('chat');
          send({ t: 'notice', kind: 'warn', text: 'You are sending chat lines too fast' });
          return;
        }
        city.chat(client, m.text);
        return;
      case 'cursor':
        if (!buckets.cursors.take(1)) {
          strike('cursors');
          return;
        }
        city.cursor(client, m.tile, m.tool);
        return;
      case 'room':
        city.room(client, m);
        return;
      case 'view':
        if (!buckets.cursors.take(1)) {
          strike('views');
          return;
        }
        city.view(client, m.layers);
        return;
    }
  };

  peer.onMessage = (raw) => {
    try {
      handle(raw);
    } catch (err) {
      o.log?.(`client ${peer.address ?? '?'}: ${err instanceof Error ? err.message : String(err)}`);
      peer.terminate();
    }
  };
  peer.onClose = (reason) => {
    if (closed) return;
    closed = true;
    clearTimeout(helloTimer);
    client.city?.leave(client, quit || reason === 'left');
  };
  return stats;
}
