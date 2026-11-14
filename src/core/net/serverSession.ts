/**
 * Playing in a city on the city server (docs/MULTIPLAYER_SERVER_PLAN.md steps 1.5, 2.1, 2.2, 2.7).
 *
 * `ServerSession` is the client's `SessionPort`: replicated and host commands go to the server as
 * CMD frames with this page's command numbers, and come back as RESULTs. `connection` is the
 * matching `SimConnection` (`RemoteConnection`): the server's SNAPSHOT, DIFF and RESULT frames
 * become the worker messages `SimClient` already understands, so `ClientCore`, the renderer and
 * the UI cannot tell a remote city from a local worker. Nothing is simulated in the browser.
 *
 * Join: HELLO with this build, then RESUME with the place token kept for this city (a reload or a
 * reopened tab is the same player), or JOIN with the player's name and the owner token. A lost
 * connection is retried with backoff for RECONNECT_MS, resuming the held place.
 */
import { fail, type CommandResult } from '../bus/commands';
import type { SimConnection, SimState, ToClient, ToSim } from '../worker/protocol';
import { BUILD_ID } from './build';
import type { ServerLink } from './link';
import type { ClientPort, SessionPort } from './session';
import {
  decodeServer,
  DEFAULT_CITY_OPTIONS,
  encodeClient,
  ERROR_CODE,
  PROTOCOL_VERSION,
  REFUSE_CODE,
  type CityOptions,
  type CityPlayer,
  type CityRole,
  type ClientMsg,
  type NoticeKind,
  type ServerMsg,
  type Welcome,
} from './wire';

export type ServerStatus = 'connecting' | 'joined' | 'lost' | 'refused' | 'closed';

export type ServerEvent =
  | { type: 'status'; status: ServerStatus; detail?: string }
  | { type: 'welcome'; welcome: Welcome }
  | { type: 'roster'; roster: CityPlayer[]; options: CityOptions; queue: number }
  | { type: 'chat'; player: number; text: string; at: number }
  | { type: 'cursor'; player: number; tile: number; tool: string | null }
  | { type: 'notice'; text: string; kind: NoticeKind };

/** Storage the session keeps tokens in (the browser's, or none). */
export interface TokenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ServerSessionOptions {
  city: string;
  name: string;
  /** Opens a link to the server (WebRTC with a WebSocket fallback, or a WebSocket). */
  open(): Promise<ServerLink>;
  /** Per-tab storage for the place token (sessionStorage). */
  session?: TokenStorage | null;
  /** Long-lived storage for the owner token and a reopened tab's place (localStorage). */
  local?: TokenStorage | null;
  /** Build sent in HELLO (tests of the version check); default this build's. */
  build?: string;
  /** How long a lost connection is retried. */
  reconnectMs?: number;
  /** POSTs an uploaded save for core.load (default fetch on the page's origin). */
  upload?: (path: string, body: string, owner: string) => Promise<{ ok: boolean; error?: string }>;
  /** Serialises a save for upload (the save codec; injected to keep this module small). */
  encodeSave?: (save: unknown) => string;
  now?: () => number;
}

const PLACE_KEY = 'isopolis.mp.place.';
const OWNER_KEY = 'isopolis.mp.owner.';
export const RECONNECT_MS = 55000;
const PING_MS = 2000;
/** A RESUME refused because the place is still connected is asked again this often, this many times. */
const BUSY_RETRY_MS = 1100;
const BUSY_TRIES = 7;
/** How long the server has to welcome us. */
const JOIN_TIMEOUT_MS = 15000;

/** The city server's SNAPSHOT, DIFF and RESULT frames as worker messages (step 1.5). */
export class RemoteConnection implements SimConnection {
  private handler: ((msg: ToClient) => void) | null = null;
  private early: ToClient[] = [];

  constructor(private readonly session: ServerSession) {}

  get onMessage(): ((msg: ToClient) => void) | null {
    return this.handler;
  }
  set onMessage(fn: ((msg: ToClient) => void) | null) {
    this.handler = fn;
    if (!fn) return;
    // Frames that arrived before the client was built (the join's snapshot).
    const early = this.early;
    this.early = [];
    for (const m of early) fn(m);
  }

  /** The client's messages: local commands (inspect, save, graphs) run on the server for this player. */
  post(msg: ToSim): void {
    if (msg.t === 'cmd') this.session.sendCommand(msg.id, msg.name, msg.payload);
  }

  deliver(msg: ToClient): void {
    if (this.handler) this.handler(msg);
    else if (msg.t === 'snapshot') this.early = [msg];
    else if (this.early.length < 4096) this.early.push(msg);
  }

  close(): void {
    this.session.leave();
  }
}

export class ServerSession implements SessionPort {
  player = -1;
  /** The city is the server's: no autosave over the player's own slot. */
  readonly autosave = false;
  role: CityRole = 'viewer';
  color = '#999';
  status: ServerStatus = 'connecting';
  roster: CityPlayer[] = [];
  options: CityOptions = { ...DEFAULT_CITY_OPTIONS };
  /** People waiting for a place, and our own place in the queue (0: not queued). */
  queue = 0;
  queuePlace = 0;
  /** Round trip in milliseconds (0 before the first pong). */
  rtt = 0;
  readonly connection: RemoteConnection;
  private link: ServerLink | null = null;
  private client: ClientPort | null = null;
  private listeners: Array<(e: ServerEvent) => void> = [];
  /** Commands sent and not answered (they fail when the connection is lost). */
  private pending = new Set<number>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lostAt = 0;
  private left = false;
  /** Set when the server dropped us for a newer page of the same player. */
  private replaced: string | null = null;
  private readonly now: () => number;

  constructor(private readonly o: ServerSessionOptions) {
    this.now = o.now ?? (() => performance.now());
    this.connection = new RemoteConnection(this);
  }

  get city(): string {
    return this.o.city;
  }

  get transportKind(): string {
    return this.link?.kind === 'webrtc' ? 'WebRTC' : 'WebSocket';
  }

  on(fn: (e: ServerEvent) => void): () => void {
    this.listeners.push(fn);
    return () => {
      const k = this.listeners.indexOf(fn);
      if (k >= 0) this.listeners.splice(k, 1);
    };
  }

  private emit(e: ServerEvent): void {
    for (const fn of [...this.listeners]) fn(e);
  }

  private setStatus(status: ServerStatus, detail?: string): void {
    this.status = status;
    this.emit({ type: 'status', status, ...(detail ? { detail } : {}) });
  }

  // ------------------------------------------------------------ tokens

  private get placeToken(): string | null {
    const key = PLACE_KEY + this.o.city;
    return read(this.o.session, key) ?? read(this.o.local, key);
  }

  private get ownerToken(): string {
    return read(this.o.local, OWNER_KEY + this.o.city) ?? '';
  }

  /** Remembers the owner token of a city this player owns (an upload returns it before the join). */
  static rememberOwner(local: TokenStorage | null | undefined, city: string, token: string): void {
    write(local, OWNER_KEY + city, token);
  }

  // ------------------------------------------------------------ connecting

  /**
   * Opens the link and joins (or resumes). Resolves once the server has welcomed us; rejects with
   * the server's reason when it refuses, or when the server cannot be reached.
   */
  async connect(): Promise<void> {
    this.left = false;
    await this.open(false);
  }

  private open(resumeOnly: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err: Error | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      };
      const timer = setTimeout(() => {
        done(new Error('The city server did not answer'));
        this.link?.close('timeout');
      }, JOIN_TIMEOUT_MS);
      this.o.open().then(
        (link) => {
          if (this.left) {
            link.close('left');
            return done(new Error('Left the city'));
          }
          this.link = link;
          link.onMessage = (bytes) => {
            let m: ServerMsg;
            try {
              m = decodeServer(bytes);
            } catch (err) {
              console.error('Unreadable frame from the city server', err);
              link.close('bad frame');
              return;
            }
            if (m.t === 'welcome') done(null);
            if (m.t === 'refuse') {
              if (m.code === REFUSE_CODE.BUSY && busyTries < BUSY_TRIES) {
                // Our place is still connected (this tab was just closed and reopened): ask again.
                busyTries++;
                setTimeout(() => {
                  if (this.link === link && token) this.send({ t: 'resume', city: this.o.city, token });
                }, BUSY_RETRY_MS);
                return;
              }
              if ((m.code === REFUSE_CODE.RESUME || m.code === REFUSE_CODE.BUSY) && !resumeOnly) {
                // The held place is gone (or open in another tab): join as a new player.
                remove(this.o.session, PLACE_KEY + this.o.city);
                this.sendJoin();
                return;
              }
              done(new Error(m.reason));
            }
            this.receive(m);
          };
          link.onClose = (reason) => {
            if (this.link !== link) return;
            this.link = null;
            done(new Error(reason || 'The connection to the city server closed'));
            this.lost(reason);
          };
          this.send({ t: 'hello', protocol: PROTOCOL_VERSION, build: this.o.build ?? BUILD_ID });
          let busyTries = 0;
          const token = this.placeToken;
          if (token) this.send({ t: 'resume', city: this.o.city, token });
          else if (resumeOnly) done(new Error('No place to resume'));
          else this.sendJoin();
        },
        (err: unknown) => done(err instanceof Error ? err : new Error(String(err))),
      );
    });
  }

  private sendJoin(): void {
    this.send({ t: 'join', city: this.o.city, name: this.o.name, owner: this.ownerToken });
  }

  private send(m: ClientMsg, reliable = true): void {
    this.link?.send(encodeClient(m), reliable);
  }

  private receive(m: ServerMsg): void {
    switch (m.t) {
      case 'welcome':
        this.welcome(m);
        return;
      case 'refuse':
        if (m.code === REFUSE_CODE.RESUME || m.code === REFUSE_CODE.BUSY) return;
        this.setStatus('refused', m.reason);
        return;
      case 'snapshot':
        this.connection.deliver(m.msg);
        return;
      case 'diff':
        this.connection.deliver(m.msg);
        return;
      case 'result':
        this.pending.delete(m.seq);
        this.connection.deliver({ t: 'result', id: m.seq, result: m.result });
        return;
      case 'roster':
        this.roster = m.roster;
        this.options = m.options;
        this.queue = m.queue;
        this.emit({ type: 'roster', roster: m.roster, options: m.options, queue: m.queue });
        return;
      case 'chat':
        this.emit({ type: 'chat', player: m.player, text: m.text, at: m.at });
        return;
      case 'cursor':
        this.emit({ type: 'cursor', player: m.player, tile: m.tile, tool: m.tool || null });
        return;
      case 'pong':
        this.rtt = Math.max(1, this.now() - m.stamp);
        return;
      case 'error':
        // Our place was taken by the same player on another page: never take it back.
        if (m.code === ERROR_CODE.REPLACED) this.replaced = m.message;
        console.warn(`City server: ${m.message}`);
        this.emit({ type: 'notice', text: m.message, kind: 'alert' });
        return;
      case 'notice':
        this.emit({ type: 'notice', text: m.text, kind: m.kind });
        return;
    }
  }

  private welcome(w: Welcome): void {
    const first = this.status !== 'joined';
    this.player = w.player;
    this.role = w.role;
    this.color = w.color;
    this.queuePlace = w.queue;
    write(this.o.session, PLACE_KEY + this.o.city, w.token);
    write(this.o.local, PLACE_KEY + this.o.city, w.token);
    if (w.owner) write(this.o.local, OWNER_KEY + this.o.city, w.owner);
    // A new connection starts with no overlay shown on the server.
    if (this.view.length > 0) this.send({ t: 'view', layers: this.view });
    const again = this.lostAt !== 0;
    this.lostAt = 0;
    if (first) this.setStatus('joined', again ? 'reconnected' : undefined);
    this.emit({ type: 'welcome', welcome: w });
  }

  /** The link closed: fail what was waiting and try to resume for RECONNECT_MS. */
  private lost(reason: string): void {
    this.failPending('The connection to the city server was lost');
    if (this.left || this.status === 'refused' || this.status === 'closed') return;
    if (this.replaced) {
      this.setStatus('closed', this.replaced);
      return;
    }
    if (this.status !== 'joined' && this.status !== 'lost') return;
    if (this.lostAt === 0) this.lostAt = this.now();
    if (this.status !== 'lost') this.setStatus('lost', `Connection to the city server lost (${reason}); reconnecting…`);
    this.retry(1);
  }

  private retry(attempt: number): void {
    if (this.retryTimer || this.left) return;
    const elapsed = this.now() - this.lostAt;
    const limit = this.o.reconnectMs ?? RECONNECT_MS;
    if (elapsed >= limit) {
      this.setStatus('closed', 'The city server is unreachable. Reload the page to try again.');
      return;
    }
    const delay = Math.min(5000, 250 * 2 ** Math.min(attempt, 5));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.left || this.status !== 'lost') return;
      this.open(false).then(
        () => undefined,
        () => {
          // Refused for good (another version, a full city): stop trying.
          if (this.status === 'refused') return;
          if (!this.link) this.retry(attempt + 1);
        },
      );
    }, delay);
  }

  private failPending(error: string): void {
    const pending = [...this.pending];
    this.pending.clear();
    for (const seq of pending) this.connection.deliver({ t: 'result', id: seq, result: fail(error) });
  }

  // ------------------------------------------------------------ SessionPort

  attach(client: ClientPort): void {
    this.client = client;
  }

  /** Any command of this page (replicated, host or local) to the server. */
  sendCommand(id: number, name: string, payload: unknown): void {
    if (this.status !== 'joined' || !this.link) {
      this.connection.deliver({ t: 'result', id, result: fail('Not connected to the city server') });
      return;
    }
    this.pending.add(id);
    this.send({ t: 'cmd', seq: id, name, payload: payload === undefined ? null : payload });
  }

  submit(id: number, name: string, payload: unknown): void {
    if (this.role === 'viewer') {
      this.client?.resolve(id, fail(this.queuePlace > 0 ? 'You are waiting for a place: you can build once one is free' : 'Viewers cannot change the city'));
      return;
    }
    this.sendCommand(id, name, payload);
  }

  runHost(id: number, name: string, payload: unknown): void {
    // A save is larger than a frame may be: the owner uploads it over HTTP.
    if (name === 'core.load') {
      void this.upload(payload).then((r) => this.client?.resolve(id, r));
      return;
    }
    this.sendCommand(id, name, payload);
  }

  private async upload(save: unknown): Promise<CommandResult<unknown>> {
    if (this.role !== 'owner') return fail("Only the city's owner can load a city into it");
    const encode = this.o.encodeSave ?? ((v: unknown) => JSON.stringify(v));
    const up = this.o.upload ?? defaultUpload;
    try {
      const r = await up(`/mp/cities/${this.o.city}/load`, encode(save), this.ownerToken);
      return r.ok ? { ok: true, data: undefined, cost: 0 } : fail(r.error ?? 'The city server refused the save');
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'The save could not be uploaded');
    }
  }

  onState(_state: SimState): void {
    // The server paces the city.
  }

  onResult(_id: number, _result: CommandResult<unknown>): void {
    // Results come from the server.
  }

  start(): void {
    if (this.pingTimer) return;
    this.pingTimer = setInterval(() => {
      if (this.status === 'joined') this.send({ t: 'ping', stamp: this.now() }, false);
    }, PING_MS);
  }

  close(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  /** Leaves the city for good (the place is freed at once). */
  leave(): void {
    if (this.left) return;
    this.left = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.link) {
      this.send({ t: 'leave' });
      this.link.close('left');
    }
    this.link = null;
    remove(this.o.session, PLACE_KEY + this.o.city);
    remove(this.o.local, PLACE_KEY + this.o.city);
    this.close();
    this.failPending('Left the city');
    if (this.status !== 'refused') this.setStatus('closed', 'Left the city');
  }

  /**
   * The page is going away (closed, reloaded, navigated): the link closes at once and politely, so
   * the server holds this player's place for a RESUME (over WebRTC it would otherwise notice only
   * when the connection times out). Unlike `leave()` the place and its token are kept.
   */
  suspend(): void {
    if (this.left) return;
    this.left = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.close();
    const link = this.link;
    this.link = null;
    link?.close('pagehide');
  }

  /** Drops the connection as a network failure would (tests of the reconnect). */
  dropForTest(): void {
    this.link?.close('test drop');
  }

  // ------------------------------------------------------------ co-op

  chat(text: string): void {
    const t = text.trim().slice(0, 240);
    if (t && this.status === 'joined') this.send({ t: 'chat', text: t });
  }

  cursor(tile: number, tool: string | null): void {
    if (this.status === 'joined') this.send({ t: 'cursor', tile: Number.isInteger(tile) ? tile : -1, tool: tool ?? '' }, false);
  }

  /**
   * The overlay layers this page shows (step 4.4): the server sends those bulk layers only to
   * pages that show them. Sent again after a reconnect.
   */
  setView(layers: readonly string[]): void {
    this.view = [...layers];
    if (this.status === 'joined') this.send({ t: 'view', layers: this.view });
  }
  private view: string[] = [];

  /** The owner changes a player's role. */
  setRole(player: number, role: Exclude<CityRole, 'owner'>): void {
    this.send({ t: 'room', role: { player, role } });
  }

  /** The owner changes the city's options. */
  setOptions(options: Partial<CityOptions>): void {
    this.send({ t: 'room', options });
  }
}

function read(s: TokenStorage | null | undefined, key: string): string | null {
  try {
    return s?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(s: TokenStorage | null | undefined, key: string, value: string): void {
  try {
    s?.setItem(key, value);
  } catch {
    // storage full or blocked: a reload then joins as a new player
  }
}

function remove(s: TokenStorage | null | undefined, key: string): void {
  try {
    s?.removeItem(key);
  } catch {
    // no storage
  }
}

async function defaultUpload(path: string, body: string, owner: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(path, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Isopolis-Owner': owner } });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  return { ok: res.ok && json.ok === true, ...(json.error ? { error: json.error } : {}) };
}
