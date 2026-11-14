/**
 * One city on the server (docs/MULTIPLAYER_SERVER_PLAN.md steps 1.4, 2.1-2.6, 4.2, 4.3): its
 * simulation worker, the mirror of what clients see, its players, roles, options and votes.
 *
 *  - The worker starts on the first join (from the city's save, or a new map) and stops after the
 *    city has been empty for IDLE_MS. An empty city pauses (the speed setting stays).
 *  - The worker's diffs go into the mirror and out at most 10 times a second, encoded once, the
 *    same bytes to every client. A command's result goes to its sender only, after the diff that
 *    shows its effect.
 *  - Players: the first to join a city without an owner becomes its owner (a long-lived owner
 *    token). A lost player's place is held for HOLD_MS (RESUME). A full city queues newcomers as
 *    watchers and promotes them when a place frees.
 *  - Autosave every in-game month (at most every AUTOSAVE_MIN_MS of wall time), when the city
 *    stops and on shutdown. A crashed worker restarts from the latest save; a city whose worker
 *    crashes three times before it ever ran gives up.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { fail, NO_ACTOR, type CommandResult } from '../src/core/bus/commands';
import { PLAYER_COLORS, SPEED_COMMAND } from '../src/core/net/rules';
import {
  cleanName,
  DEFAULT_CITY_OPTIONS,
  encodeServer,
  ERROR_CODE,
  MAX_CHAT,
  MAX_TOOL,
  REFUSE_CODE,
  type CityOptions,
  type CityPlayer,
  type CityRole,
  type NoticeKind,
  type RefuseCode,
  type ServerMsg,
} from '../src/core/net/wire';
import type { NewGameOptions } from '../src/core/sim/contracts';
import { SPEEDS } from '../src/core/tick/clock';
import type { SnapshotMsg, ToClient } from '../src/core/worker/protocol';
import type { FromCityWorker, ToCityWorker } from './cityProtocol';
import { CityMirror } from './diffMerge';
import { HOLD_MS, IDLE_MS, MAX_PER_ADDRESS, MAX_PLAYERS, MAX_QUEUE, SLOW_BYTES } from './limits';
import type { ServerPeer } from './peer';
import type { CityMeta, CityStore } from './store';
import { checkCommand } from './validate';

/** Broadcasts of the coalesced diff per second at most. */
const BROADCAST_MS = 100;
/**
 * Autosaves at most this often in wall time: every month at the fixed speeds (a month lasts a second
 * or more); at Warp, where a month lasts milliseconds, once a second.
 */
export const AUTOSAVE_MIN_MS = 1000;
/** A worker that crashes this many times before it ever ran: the city gives up. */
const MAX_EARLY_CRASHES = 3;
/** Commands of one player waiting for their results. */
const MAX_IN_FLIGHT = 64;
/** Highest player id (core.setPlayer and the wire's u16 allow it). */
const MAX_PLAYER_ID = 255;

/** A connection as the city sees it (server/connection.ts owns it). */
export interface CityClient {
  readonly peer: ServerPeer;
  readonly address: string | null;
  city: City | null;
  /** Player id in `city`, -1 before a join. */
  player: number;
  /** The client fell behind (too many bytes queued): it gets a fresh snapshot once it drains. */
  stale: boolean;
  /** The client has its first snapshot (diffs before it are not for it). */
  synced: boolean;
  /** The `demand` layers (overlays) this client shows (step 4.4). */
  view: Set<string>;
  /** When the client's last frame arrived (performance.now()). */
  lastSeen: number;
}

/**
 * A connection that has sent nothing for this long is taken for dead when its own player resumes
 * elsewhere (pages ping every 2 s; over WebRTC a closed tab is noticed only when the connection
 * times out).
 */
export const SILENT_MS = 5000;

/** A refused join or resume: the connection is told why and closed. */
export class JoinRefused extends Error {
  constructor(
    readonly code: RefuseCode,
    message: string,
  ) {
    super(message);
  }
}

interface Player {
  id: number;
  name: string;
  color: string;
  role: CityRole;
  /** Connected now. */
  online: boolean;
  /** Holds a builder's place (online or held for a resume). Queued watchers have none. */
  place: boolean;
  /** Waiting for a place (watching meanwhile). */
  queued: boolean;
  queuedAt: number;
  token: string;
  client: CityClient | null;
  address: string | null;
  hold: ReturnType<typeof setTimeout> | null;
  /** The worker knows this name (core.setPlayer). */
  announced: string | null;
  inFlight: Set<number>;
}

export interface CitySettings {
  id: string;
  /** The worker entry (dist-server/simWorker.mjs). */
  workerFile: string | URL;
  store?: CityStore | null;
  log?: (msg: string) => void;
  /** A new city's map when there is no save. */
  newGame?: Partial<NewGameOptions>;
  holdMs?: number;
  /** Shortest time between two autosaves (default AUTOSAVE_MIN_MS; tests). */
  autosaveMs?: number;
  idleMs?: number;
  maxPlayers?: number;
  maxPerAddress?: number;
  maxQueue?: number;
  /** Called when the worker stopped (idle) or the city gave up. */
  onStopped?(city: City): void;
}

export type CityStatus = 'off' | 'starting' | 'running' | 'failed';

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

function tokenEquals(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export class City {
  readonly id: string;
  options: CityOptions = { ...DEFAULT_CITY_OPTIONS };
  status: CityStatus = 'off';
  readonly mirror = new CityMirror();
  private players = new Map<number, Player>();
  private ownerHash: string | null = null;
  private ownerId: number | null = null;
  private created = Date.now();
  private worker: Worker | null = null;
  private starting: Promise<void> | null = null;
  private startResolve: (() => void) | null = null;
  private startReject: ((err: Error) => void) | null = null;
  private everRan = false;
  private earlyCrashes = 0;
  private stopping = false;
  private broadcastTimer: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private votes = new Map<number, number>();
  private saveWaiters = new Map<number, (r: { text: string | null; error?: string }) => void>();
  private nextSave = 1;
  private lastSaveAt = 0;
  private lastMonth = -1;
  /** The latest save text (the restart point when the city has no store). */
  private lastSave: string | null = null;
  private readonly log: (msg: string) => void;

  constructor(private readonly s: CitySettings) {
    this.id = s.id;
    this.log = s.log ?? (() => undefined);
  }

  // ------------------------------------------------------------ worker

  /** Starts the worker if needed and resolves once the city has its first snapshot. */
  ensureRunning(): Promise<void> {
    if (this.status === 'running') return Promise.resolve();
    if (this.status === 'failed') return Promise.reject(new Error('This city could not be started'));
    if (this.starting) return this.starting;
    this.starting = this.start().finally(() => (this.starting = null));
    return this.starting;
  }

  private async start(): Promise<void> {
    this.status = 'starting';
    this.stopping = false;
    let save = this.lastSave;
    if (this.s.store) {
      const stored = await this.s.store.load(this.id).catch((err: unknown) => {
        this.log(`city ${this.id}: could not read its save (${err instanceof Error ? err.message : String(err)})`);
        return null;
      });
      if (stored) {
        save = stored.save;
        this.restoreMeta(stored.meta);
      }
    }
    await new Promise<void>((resolve, reject) => {
      this.startResolve = resolve;
      this.startReject = reject;
      // A runaway simulation dies on its own heap limit, never the server's.
      const worker = new Worker(this.s.workerFile, { resourceLimits: { maxOldGenerationSizeMb: 1024 } });
      this.worker = worker;
      worker.on('message', (m: FromCityWorker) => this.fromWorker(worker, m));
      worker.on('error', (err) => this.crashed(worker, err.message));
      worker.on('exit', (code) => {
        if (this.worker === worker && !this.stopping) this.crashed(worker, `exit code ${code}`);
      });
      const init: ToCityWorker = { t: 'init', save, ...(save === null && this.s.newGame ? { newGame: this.s.newGame } : {}) };
      worker.postMessage(init);
    });
    this.status = 'running';
    this.everRan = true;
    this.earlyCrashes = 0;
    if (!this.broadcastTimer) this.broadcastTimer = setInterval(() => this.broadcastDiff(), BROADCAST_MS);
    this.post({ t: 'run', on: this.onlineCount() > 0 });
    // A city started with nobody in it (an upload whose page went away, a restart) stops when idle too.
    if (this.onlineCount() === 0) this.scheduleIdle();
    // Players' names for notices (a restarted worker has the save's list).
    for (const p of this.players.values()) p.announced = null;
    for (const p of this.players.values()) if (p.place || p.online) this.announce(p);
  }

  private post(msg: ToCityWorker): void {
    this.worker?.postMessage(msg);
  }

  private fromWorker(worker: Worker, m: FromCityWorker): void {
    if (worker !== this.worker) return;
    switch (m.t) {
      case 'ready':
        this.startResolve?.();
        this.startResolve = this.startReject = null;
        return;
      case 'failed':
        this.log(`city ${this.id}: the save could not be loaded (${m.error})`);
        this.giveUp(`The city could not be started: ${m.error}`);
        return;
      case 'saved': {
        const fn = this.saveWaiters.get(m.id);
        this.saveWaiters.delete(m.id);
        fn?.({ text: m.text, ...(m.error ? { error: m.error } : {}) });
        return;
      }
      case 'sim':
        this.fromSim(m.msg);
        return;
    }
  }

  private fromSim(msg: ToClient): void {
    if (msg.t === 'snapshot') {
      this.mirror.applySnapshot(msg);
      this.sendSnapshotToAll(msg.reason === 'init' ? 'sync' : msg.reason);
      this.lastMonth = msg.state.year * 12 + msg.state.month;
      return;
    }
    if (msg.t === 'diff') {
      this.mirror.applyDiff(msg);
      const month = msg.state.year * 12 + msg.state.month;
      if (month !== this.lastMonth) {
        this.lastMonth = month;
        this.monthUnsaved = true;
        this.autosave();
      }
      return;
    }
    if (msg.t === 'result') {
      const player = msg.player ?? NO_ACTOR;
      const waiter = this.resultWaiters.get(`${player}:${msg.id}`);
      if (waiter) {
        this.resultWaiters.delete(`${player}:${msg.id}`);
        this.broadcastDiff();
        waiter(msg.result);
        return;
      }
      const p = this.players.get(player);
      if (!p) return;
      p.inFlight.delete(msg.id);
      // The diff that shows the command's effect goes first.
      this.broadcastDiff();
      if (p.client) this.send(p.client, { t: 'result', seq: msg.id, result: msg.result });
    }
  }

  private crashed(worker: Worker, why: string): void {
    if (worker !== this.worker) return;
    this.worker = null;
    void worker.terminate().catch(() => undefined);
    this.log(`city ${this.id}: the simulation stopped (${why})`);
    this.failInFlight('The city restarted before this command ran');
    // A save the dead worker never answered: settle it, so later saves and a stop do not wait for ever.
    this.failSaves('the simulation stopped');
    if (!this.everRan) this.earlyCrashes++;
    if (this.status === 'starting') {
      if (this.earlyCrashes >= MAX_EARLY_CRASHES) {
        this.giveUp('The city could not be started');
        return;
      }
      // Try again from the same save.
      const resolve = this.startResolve;
      const reject = this.startReject;
      this.startResolve = this.startReject = null;
      this.status = 'off';
      this.start().then(
        () => resolve?.(),
        (err: unknown) => reject?.(err instanceof Error ? err : new Error(String(err))),
      );
      return;
    }
    if (this.status !== 'running') return;
    // A running city restarts from its latest save; players get the restarted city as a snapshot.
    this.status = 'off';
    this.everRan = false;
    this.ensureRunning().catch((err: unknown) => this.log(`city ${this.id}: restart failed (${err instanceof Error ? err.message : String(err)})`));
  }

  private giveUp(reason: string): void {
    this.status = 'failed';
    const reject = this.startReject;
    this.startResolve = this.startReject = null;
    reject?.(new Error(reason));
    const w = this.worker;
    this.worker = null;
    void w?.terminate().catch(() => undefined);
    for (const p of this.players.values()) if (p.client) this.drop(p.client, ERROR_CODE.SERVER, reason);
    this.stopTimers();
    this.s.onStopped?.(this);
  }

  private stopTimers(): void {
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = null;
    if (this.broadcastTimer) clearInterval(this.broadcastTimer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.broadcastTimer = null;
    this.idleTimer = null;
  }

  private failSaves(error: string): void {
    const waiters = [...this.saveWaiters.values()];
    this.saveWaiters.clear();
    for (const fn of waiters) fn({ text: null, error });
  }

  private failInFlight(error: string): void {
    const waiters = [...this.resultWaiters.values()];
    this.resultWaiters.clear();
    for (const w of waiters) w(fail(error));
    for (const p of this.players.values()) {
      for (const seq of p.inFlight) if (p.client) this.send(p.client, { t: 'result', seq, result: fail(error) });
      p.inFlight.clear();
    }
  }

  /** Saves now (returns false when the city has no worker or saving failed). */
  /**
   * Saves the city when a month has begun since the last autosave. A month that begins too soon
   * after the last save (or while one is under way) stays due and is saved as soon as allowed, by a
   * timer: also when no diff follows (the city paused right after the month began).
   */
  private autosave(): void {
    if (!this.monthUnsaved || this.autosaveTimer) return;
    const wait = Math.max(this.savePromise ? 100 : 0, this.lastSaveAt + (this.s.autosaveMs ?? AUTOSAVE_MIN_MS) - Date.now());
    if (wait > 0) {
      this.autosaveTimer = setTimeout(() => {
        this.autosaveTimer = null;
        this.autosave();
      }, wait);
      this.autosaveTimer.unref?.();
      return;
    }
    if (!this.worker || this.status !== 'running') return;
    this.monthUnsaved = false;
    void this.saveNow('month');
  }

  private monthUnsaved = false;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Saves now (false when the city has no worker or saving failed). An autosave already under way
   * is skipped over; with `wait` (stop, shutdown) it is waited for and the city saved again after it,
   * so the last save holds everything up to now.
   */
  async saveNow(why: string, wait = false): Promise<boolean> {
    if (this.savePromise) {
      if (!wait) return false;
      await this.savePromise.catch(() => false);
    }
    if (!this.worker || this.status !== 'running') return false;
    const p = this.doSave(why);
    this.savePromise = p;
    try {
      return await p;
    } finally {
      if (this.savePromise === p) this.savePromise = null;
    }
  }

  private savePromise: Promise<boolean> | null = null;

  private async doSave(why: string): Promise<boolean> {
    this.lastSaveAt = Date.now();
    try {
      const id = this.nextSave++;
      const r = await new Promise<{ text: string | null; error?: string }>((resolve) => {
        this.saveWaiters.set(id, resolve);
        this.post({ t: 'save', id });
      });
      if (r.text === null) {
        this.log(`city ${this.id}: save failed (${r.error ?? 'unknown'})`);
        return false;
      }
      this.lastSave = r.text;
      if (this.s.store) await this.s.store.write(this.id, r.text, this.meta());
      return true;
    } catch (err) {
      this.log(`city ${this.id}: ${why} save failed (${err instanceof Error ? err.message : String(err)})`);
      return false;
    }
  }


  /** The latest save text of the running city (the owner's download), or null. */
  async saveText(): Promise<string | null> {
    if (!this.worker || this.status !== 'running') return this.lastSave;
    const id = this.nextSave++;
    const r = await new Promise<{ text: string | null }>((resolve) => {
      this.saveWaiters.set(id, resolve);
      this.post({ t: 'save', id });
    });
    return r.text;
  }

  /** Saves and stops the worker (idle, shutdown). */
  async stop(why: string): Promise<void> {
    if (this.status === 'running') await this.saveNow(why, true);
    this.stopping = true;
    const w = this.worker;
    this.worker = null;
    this.stopTimers();
    this.failInFlight('The city stopped before this command ran');
    this.failSaves('stopped');
    if (w) await w.terminate().catch(() => undefined);
    if (this.status !== 'failed') this.status = 'off';
    this.log(`city ${this.id}: stopped (${why})`);
    this.s.onStopped?.(this);
  }

  /** Kills the worker as a crash would (tests). */
  crashForTest(): void {
    const w = this.worker;
    if (w) this.crashed(w, 'test crash');
  }

  /** Seeds the city's save (an uploaded starting city) before it first runs. */
  async seed(save: string, owner: { hash: string }): Promise<void> {
    this.lastSave = save;
    this.ownerHash = owner.hash;
    if (this.s.store) await this.s.store.write(this.id, save, this.meta());
  }

  // ------------------------------------------------------------ meta

  meta(): CityMeta {
    return {
      id: this.id,
      ownerHash: this.ownerHash,
      ownerId: this.ownerId,
      options: { ...this.options },
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color })),
      created: this.created,
      saved: Date.now(),
    };
  }

  private restoreMeta(m: CityMeta): void {
    if (typeof m.ownerHash === 'string') this.ownerHash = m.ownerHash;
    if (typeof m.ownerId === 'number') this.ownerId = m.ownerId;
    if (m.options) this.options = { ...DEFAULT_CITY_OPTIONS, ...m.options };
    if (typeof m.created === 'number') this.created = m.created;
    for (const r of m.players ?? []) {
      if (this.players.has(r.id) || !Number.isInteger(r.id) || r.id < 0 || r.id > MAX_PLAYER_ID) continue;
      this.players.set(r.id, this.newPlayer(r.id, String(r.name), null));
    }
  }

  // ------------------------------------------------------------ players

  private newPlayer(id: number, name: string, address: string | null): Player {
    return {
      id,
      name,
      color: PLAYER_COLORS[id % PLAYER_COLORS.length]!,
      role: 'builder',
      online: false,
      place: false,
      queued: false,
      queuedAt: 0,
      token: randomBytes(12).toString('hex'),
      client: null,
      address,
      hold: null,
      announced: null,
      inFlight: new Set(),
    };
  }

  private playerOf(client: CityClient): Player | null {
    const p = this.players.get(client.player);
    return p && p.client === client ? p : null;
  }

  private onlineCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.online) n++;
    return n;
  }

  private places(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.place) n++;
    return n;
  }

  private queueLength(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.queued) n++;
    return n;
  }

  private queuePlace(p: Player): number {
    if (!p.queued) return 0;
    let n = 1;
    for (const q of this.players.values()) if (q.queued && q.queuedAt < p.queuedAt) n++;
    return n;
  }

  private freeId(): number | null {
    // A new id where possible (names in old notices stay right); the oldest offline one after that.
    for (let id = 0; id <= MAX_PLAYER_ID; id++) if (!this.players.has(id)) return id;
    for (const p of this.players.values()) if (!p.online && !p.place && !p.queued && p.id !== this.ownerId) return p.id;
    return null;
  }

  /**
   * A client joins: as the owner (a valid owner token, or the first player of a city without
   * owner), as a builder, or queued as a watcher when every place is taken.
   */
  async join(client: CityClient, rawName: string, ownerToken: string): Promise<void> {
    if (client.city) throw new JoinRefused(REFUSE_CODE.DENIED, 'Already in a city');
    try {
      await this.ensureRunning();
    } catch (err) {
      throw new JoinRefused(REFUSE_CODE.NO_CITY, err instanceof Error ? err.message : 'The city could not be started');
    }
    if (!client.peer.isOpen()) return;
    const isOwner = ownerToken !== '' && this.ownerHash !== null && tokenEquals(sha256(ownerToken), this.ownerHash);
    let p: Player | null = null;
    let newOwnerToken = '';
    if (isOwner && this.ownerId !== null) {
      p = this.players.get(this.ownerId) ?? null;
      // The owner opened the city again elsewhere: the newest connection wins.
      if (p?.client) this.drop(p.client, ERROR_CODE.REPLACED, 'You opened this city in another tab');
    }
    if (!p) {
      const maxPlayers = this.s.maxPlayers ?? MAX_PLAYERS;
      const full = !isOwner && this.places() >= maxPlayers;
      if (full && this.queueLength() >= (this.s.maxQueue ?? MAX_QUEUE)) throw new JoinRefused(REFUSE_CODE.FULL, `The city is full (${maxPlayers} players and ${this.s.maxQueue ?? MAX_QUEUE} waiting). Try again later.`);
      if (!full && !isOwner && !this.addressRoom(client.address)) {
        throw new JoinRefused(REFUSE_CODE.FULL, `At most ${this.s.maxPerAddress ?? MAX_PER_ADDRESS} players from one address can play in a city`);
      }
      const id = isOwner && this.ownerId !== null ? this.ownerId : this.freeId();
      if (id === null) throw new JoinRefused(REFUSE_CODE.FULL, 'The city is full. Try again later.');
      p = this.newPlayer(id, '', client.address);
      this.players.set(id, p);
      if (full) {
        p.queued = true;
        p.queuedAt = performance.now();
        p.role = 'viewer';
      } else p.place = true;
    }
    if (isOwner) {
      p.role = 'owner';
      p.place = true;
      p.queued = false;
      this.ownerId = p.id;
    } else if (this.ownerHash === null) {
      // The first player of a city without an owner owns it from now on.
      newOwnerToken = randomBytes(16).toString('hex');
      this.ownerHash = sha256(newOwnerToken);
      this.ownerId = p.id;
      p.role = 'owner';
    }
    p.name = this.uniqueName(cleanName(rawName, `Player ${p.id + 1}`), p.id);
    p.address = client.address;
    if (p.hold) clearTimeout(p.hold);
    p.hold = null;
    this.attach(client, p, isOwner ? ownerToken : newOwnerToken, 'load');
    this.notice(`${p.name} joined${p.queued ? ' (waiting for a place)' : ''}`, 'good', client);
    if (newOwnerToken) void this.saveMetaSoon();
  }

  /** A client takes its held place back (a reload or a lost connection). */
  async resume(client: CityClient, token: string): Promise<void> {
    if (client.city) throw new JoinRefused(REFUSE_CODE.DENIED, 'Already in a city');
    let found: Player | null = null;
    for (const p of this.players.values()) if ((p.place || p.queued) && tokenEquals(p.token, token)) found = p;
    if (!found) throw new JoinRefused(REFUSE_CODE.RESUME, 'That place is no longer held');
    if (found.online && found.client) {
      if (performance.now() - found.client.lastSeen < SILENT_MS) throw new JoinRefused(REFUSE_CODE.BUSY, 'That place is still connected');
      // The old connection went quiet (a closed tab over WebRTC): the page that holds the token takes over.
      this.drop(found.client, ERROR_CODE.REPLACED, 'You opened this city in another tab');
    }
    try {
      await this.ensureRunning();
    } catch (err) {
      throw new JoinRefused(REFUSE_CODE.NO_CITY, err instanceof Error ? err.message : 'The city could not be started');
    }
    if (!client.peer.isOpen() || found.online) return;
    if (found.hold) clearTimeout(found.hold);
    found.hold = null;
    found.address = client.address;
    this.attach(client, found, '', 'sync');
  }

  private attach(client: CityClient, p: Player, ownerToken: string, reason: SnapshotMsg['reason']): void {
    p.client = client;
    p.online = true;
    client.city = this;
    client.player = p.id;
    client.stale = false;
    client.synced = false;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.send(client, {
      t: 'welcome',
      city: this.id,
      player: p.id,
      color: p.color,
      role: p.role,
      token: p.token,
      owner: ownerToken,
      slots: this.s.maxPlayers ?? MAX_PLAYERS,
      queue: this.queuePlace(p),
    });
    // Everyone else gets the changes so far; then the newcomer gets the city as it is now.
    this.broadcastDiff();
    this.sendSnapshot(client, reason);
    this.announce(p);
    if (this.onlineCount() === 1) this.post({ t: 'run', on: true });
    this.broadcastRoster();
  }

  private announce(p: Player): void {
    if (p.announced === p.name || !this.worker) return;
    p.announced = p.name;
    this.post({ t: 'cmd', player: NO_ACTOR, seq: 0, name: 'core.setPlayer', payload: { id: p.id, name: p.name }, net: 'replicated' });
  }

  private uniqueName(name: string, self: number): string {
    const taken = new Set<string>();
    for (const p of this.players.values()) if (p.id !== self && (p.online || p.place)) taken.add(p.name.toLowerCase());
    if (!taken.has(name.toLowerCase())) return name;
    for (let k = 2; ; k++) {
      const n = `${name.slice(0, 20)} ${k}`;
      if (!taken.has(n.toLowerCase())) return n;
    }
  }

  /** The client's connection is gone. `quit`: it said LEAVE (the place is freed at once). */
  leave(client: CityClient, quit: boolean): void {
    const p = this.playerOf(client);
    client.city = null;
    if (!p) return;
    p.client = null;
    p.online = false;
    this.votes.delete(p.id);
    if (quit || p.queued) this.freePlace(p);
    else {
      p.hold = setTimeout(() => {
        p.hold = null;
        if (!p.online) this.freePlace(p);
      }, this.s.holdMs ?? HOLD_MS);
      p.hold.unref?.();
    }
    this.notice(`${p.name} left`, 'info', null);
    this.broadcastRoster();
    if (this.onlineCount() === 0) {
      this.post({ t: 'run', on: false });
      this.scheduleIdle();
    }
  }

  /** May one more place go to this address (the per-address limit)? */
  private addressRoom(address: string | null): boolean {
    if (address === null) return true;
    let mine = 0;
    for (const q of this.players.values()) if (q.place && q.address === address) mine++;
    return mine < (this.s.maxPerAddress ?? MAX_PER_ADDRESS);
  }

  /** Stops the worker once the city has been empty for IDLE_MS. */
  private scheduleIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.onlineCount() === 0 && this.status === 'running') void this.stop('idle');
    }, this.s.idleMs ?? IDLE_MS);
    this.idleTimer.unref?.();
  }

  private freePlace(p: Player): void {
    const had = p.place;
    p.place = false;
    p.queued = false;
    if (had) this.promote();
    this.broadcastRoster();
  }

  /** The longest-waiting watcher in the queue gets the free place. */
  private promote(): void {
    const max = this.s.maxPlayers ?? MAX_PLAYERS;
    while (this.places() < max) {
      let next: Player | null = null;
      for (const q of this.players.values()) if (q.queued && q.online && this.addressRoom(q.address) && (!next || q.queuedAt < next.queuedAt)) next = q;
      if (!next) return;
      next.queued = false;
      next.place = true;
      next.role = 'builder';
      if (next.client) {
        this.send(next.client, { t: 'welcome', city: this.id, player: next.id, color: next.color, role: next.role, token: next.token, owner: '', slots: max, queue: 0 });
        this.send(next.client, { t: 'notice', kind: 'good', text: 'A place is free: you can build now' });
      }
    }
    // The others move up in the queue.
    for (const q of this.players.values()) {
      if (q.queued && q.client) this.send(q.client, { t: 'welcome', city: this.id, player: q.id, color: q.color, role: q.role, token: q.token, owner: '', slots: max, queue: this.queuePlace(q) });
    }
  }

  // ------------------------------------------------------------ commands

  /** A client's command: rules and validator here, then the simulation. */
  command(client: CityClient, seq: number, name: string, payload: unknown): void {
    const p = this.playerOf(client);
    if (!p) return;
    const reply = (result: CommandResult<unknown>): void => this.send(client, { t: 'result', seq, result });
    const state = this.mirror.state;
    if (!state || !this.worker || this.status !== 'running') return reply(fail('The city is not running'));
    if (p.inFlight.size >= MAX_IN_FLIGHT) return reply(fail('Too many commands are waiting: slow down'));
    const role: CityRole = p.queued ? 'viewer' : p.role;
    if (name === SPEED_COMMAND && this.options.speed === 'vote' && role !== 'viewer') {
      const speed = (payload as { speed?: unknown } | null)?.speed;
      if (typeof speed !== 'number' || !Number.isInteger(speed) || speed < 0 || speed >= SPEEDS.length) return reply(fail('Refused core.setSpeed: speed is not a speed'));
      return reply(this.vote(p.id, speed) ? { ok: true, data: undefined, cost: 0 } : fail('Your vote for the speed was counted'));
    }
    const check = checkCommand(name, payload, role, this.options, state.size);
    if (!check.ok) return reply(fail(check.error));
    p.inFlight.add(seq);
    this.post({ t: 'cmd', player: p.id, seq, name, payload, net: check.net });
  }

  /** True when `token` is this city's owner token. */
  isOwner(token: string): boolean {
    return token !== '' && this.ownerHash !== null && tokenEquals(sha256(token), this.ownerHash);
  }

  /** A command from outside the wire (an uploaded save for core.load): checked like any other. */
  commandAsOwner(ownerToken: string, name: string, payload: unknown): Promise<CommandResult<unknown>> {
    if (!this.ownerHash || this.ownerId === null || !tokenEquals(sha256(ownerToken), this.ownerHash)) return Promise.resolve(fail("Only the city's owner can do that"));
    const owner = this.players.get(this.ownerId);
    if (!owner?.online) return Promise.resolve(fail('Open the city first'));
    const state = this.mirror.state;
    if (!state || !this.worker || this.status !== 'running') return Promise.resolve(fail('The city is not running'));
    const check = checkCommand(name, payload, 'owner', this.options, state.size, Infinity);
    if (!check.ok) return Promise.resolve(fail(check.error));
    // Above every page's command numbers (u32 seqs of the wire never reach 2^32).
    const seq = 2 ** 32 + this.nextUpload++;
    return new Promise((resolve) => {
      const key = `${owner.id}:${seq}`;
      const timer = setTimeout(() => {
        this.resultWaiters.delete(key);
        resolve(fail('The city did not answer'));
      }, 120000);
      timer.unref?.();
      this.resultWaiters.set(key, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      this.post({ t: 'cmd', player: owner.id, seq, name, payload, net: check.net });
    });
  }

  private nextUpload = 1;
  private resultWaiters = new Map<string, (r: CommandResult<unknown>) => void>();

  /** Speed votes: the speed most online builders want wins; returns true when the speed changed. */
  private vote(player: number, speed: number): boolean {
    this.votes.set(player, speed);
    const voters = [...this.players.values()].filter((p) => p.online && !p.queued && p.role !== 'viewer');
    const counts = new Map<number, number>();
    for (const v of voters) {
      const s = this.votes.get(v.id);
      if (s !== undefined) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    const current = this.mirror.state?.speed ?? 0;
    for (const [s, n] of counts) {
      if (n * 2 > voters.length && s !== current) {
        this.post({ t: 'cmd', player: NO_ACTOR, seq: 0, name: SPEED_COMMAND, payload: { speed: s }, net: 'replicated' });
        this.votes.clear();
        this.notice(`The players voted for ${SPEEDS[s]?.name ?? 'a new speed'}`, 'info', null);
        return true;
      }
    }
    return false;
  }

  /** The owner changes a player's role or the city's options. */
  room(client: CityClient, change: { role?: { player: number; role: CityRole }; options?: Partial<CityOptions> }): void {
    const p = this.playerOf(client);
    if (!p) return;
    if (p.role !== 'owner') {
      this.send(client, { t: 'notice', kind: 'warn', text: "Only the city's owner can change roles and options" });
      return;
    }
    if (change.role) {
      const target = this.players.get(change.role.player);
      if (target && target.id !== p.id && target.role !== 'owner' && !target.queued && (change.role.role === 'builder' || change.role.role === 'viewer')) {
        target.role = change.role.role;
        if (target.client) this.send(target.client, { t: 'welcome', city: this.id, player: target.id, color: target.color, role: target.role, token: target.token, owner: '', slots: this.s.maxPlayers ?? MAX_PLAYERS, queue: 0 });
      }
    }
    if (change.options) {
      this.options = { ...this.options, ...change.options };
      this.votes.clear();
    }
    this.broadcastRoster();
    void this.saveMetaSoon();
  }

  chat(client: CityClient, text: string): void {
    const p = this.playerOf(client);
    if (!p) return;
    let t = '';
    for (const ch of text) if ((ch.codePointAt(0) ?? 0) >= 32) t += ch;
    t = [...t.trim()].slice(0, MAX_CHAT).join('');
    if (!t) return;
    this.broadcast({ t: 'chat', player: p.id, at: Date.now(), text: t }, true, null);
  }

  cursor(client: CityClient, tile: number, tool: string): void {
    const p = this.playerOf(client);
    if (!p) return;
    const size = this.mirror.state?.size ?? 0;
    const t = Number.isInteger(tile) && tile >= 0 && tile < size * size ? tile : -1;
    this.broadcast({ t: 'cursor', player: p.id, tile: t, tool: [...tool].slice(0, MAX_TOOL).join('') }, false, client);
  }

  // ------------------------------------------------------------ sending

  private send(client: CityClient, msg: ServerMsg, reliable = true): void {
    this.sendBytes(client, encodeServer(msg), reliable);
  }

  private sendBytes(client: CityClient, bytes: Uint8Array, reliable: boolean): void {
    if (!client.peer.isOpen()) return;
    try {
      client.peer.send(bytes, reliable);
    } catch (err) {
      this.log(`city ${this.id}: send failed (${err instanceof Error ? err.message : String(err)})`);
      client.peer.terminate();
    }
  }

  private broadcast(msg: ServerMsg, reliable: boolean, except: CityClient | null): void {
    const bytes = encodeServer(msg);
    for (const p of this.players.values()) if (p.client && p.client !== except && p.client.synced) this.sendBytes(p.client, bytes, reliable);
  }

  private sendSnapshot(client: CityClient, reason: SnapshotMsg['reason']): void {
    if (!this.mirror.ready) return;
    this.sendBytes(client, encodeServer({ t: 'snapshot', msg: this.mirror.snapshot(reason, client.view) }), true);
    client.synced = true;
    client.stale = false;
  }

  /** A new city (new game, load, restart): every client gets it whole. */
  private sendSnapshotToAll(reason: SnapshotMsg['reason']): void {
    const clients = [...this.players.values()].map((p) => p.client).filter((c): c is CityClient => c !== null && c.synced);
    if (clients.length === 0) return;
    const byView = new Map<string, Uint8Array>();
    for (const c of clients) {
      const key = this.viewKey(c);
      let bytes = byView.get(key);
      if (!bytes) byView.set(key, (bytes = encodeServer({ t: 'snapshot', msg: this.mirror.snapshot(reason, c.view) })));
      this.sendBytes(c, bytes, true);
      c.stale = false;
    }
  }

  /** The demand layers a client shows, as a cache key for encoded frames. */
  private viewKey(c: CityClient): string {
    return [...c.view].filter((id) => this.mirror.classes.get(id) === 'demand').sort().join(',');
  }

  /**
   * Sends the coalesced diff to every client (a slow one gets a snapshot once it has drained). The
   * diff is encoded once per set of shown overlays: clients that show none (most) share one frame.
   */
  broadcastDiff(): void {
    const diff = this.mirror.takeDiff(performance.now());
    if (!diff) {
      this.catchUpStale();
      return;
    }
    const demand = diff.layers.some((l) => this.mirror.classes.get(l.id) === 'demand');
    const byView = new Map<string, Uint8Array>();
    for (const p of this.players.values()) {
      const c = p.client;
      if (!c || !c.synced) continue;
      if (c.peer.buffered() > SLOW_BYTES) {
        c.stale = true;
        continue;
      }
      if (c.stale) continue;
      const key = demand ? this.viewKey(c) : '';
      let bytes = byView.get(key);
      if (!bytes) {
        const msg = demand ? { ...diff, layers: diff.layers.filter((l) => this.mirror.classes.get(l.id) !== 'demand' || c.view.has(l.id)) } : diff;
        byView.set(key, (bytes = encodeServer({ t: 'diff', msg })));
      }
      this.sendBytes(c, bytes, true);
    }
    this.catchUpStale();
  }

  /** A client shows other overlays: it gets the layers it did not have, whole, at once. */
  view(client: CityClient, layers: readonly string[]): void {
    const p = this.playerOf(client);
    if (!p) return;
    const next = new Set(layers.filter((id) => this.mirror.classes.get(id) === 'demand'));
    const added = [...next].filter((id) => !client.view.has(id));
    client.view = next;
    const state = this.mirror.state;
    if (added.length === 0 || !state || !client.synced) return;
    this.send(client, { t: 'diff', msg: { t: 'diff', state, layers: this.mirror.layersNow(added), structures: null, models: [], events: [] } });
  }

  private catchUpStale(): void {
    for (const p of this.players.values()) {
      const c = p.client;
      if (c && c.stale && c.peer.buffered() < SLOW_BYTES / 4) this.sendSnapshot(c, 'sync');
    }
  }

  private broadcastRoster(): void {
    const roster: CityPlayer[] = [...this.players.values()]
      .filter((p) => p.online || p.place || p.queued)
      .sort((a, b) => a.id - b.id)
      .map((p) => ({ id: p.id, name: p.name, color: p.color, role: p.queued ? 'viewer' : p.role, online: p.online, ...(p.queued ? { queued: true } : {}) }));
    this.broadcast({ t: 'roster', roster, options: this.options, queue: this.queueLength() }, true, null);
  }

  private notice(text: string, kind: NoticeKind, except: CityClient | null): void {
    this.broadcast({ t: 'notice', kind, text }, true, except);
  }

  /** Closes a client with an error. */
  private drop(client: CityClient, code: (typeof ERROR_CODE)[keyof typeof ERROR_CODE], message: string): void {
    this.sendBytes(client, encodeServer({ t: 'error', code, message }), true);
    this.leave(client, false);
    client.peer.close(message);
  }

  private metaTimer: ReturnType<typeof setTimeout> | null = null;
  /** Writes the meta (owner, options) soon, with the latest save. */
  private saveMetaSoon(): Promise<void> {
    if (this.metaTimer || !this.s.store) return Promise.resolve();
    this.metaTimer = setTimeout(() => {
      this.metaTimer = null;
      void this.saveNow('meta');
    }, 1000);
    this.metaTimer.unref?.();
    return Promise.resolve();
  }

  // ------------------------------------------------------------ reporting

  /** For /mp/health and the Multiplayer menu. */
  summary(): { id: string; status: CityStatus; name: string; players: number; slots: number; queue: number; year: number | null } {
    const state = this.mirror.state;
    let online = 0;
    for (const p of this.players.values()) if (p.online && !p.queued) online++;
    return {
      id: this.id,
      status: this.status,
      name: state?.name ?? '',
      players: online,
      slots: this.s.maxPlayers ?? MAX_PLAYERS,
      queue: this.queueLength(),
      year: state ? state.year : null,
    };
  }

  /** Online clients (tests, shutdown). */
  get clientCount(): number {
    return this.onlineCount();
  }
}
