/**
 * One relay room (docs/MULTIPLAYER_PLAN.md phase 4): the sequencer of a shared city, its roster,
 * its options, the latest snapshot and every frame since. The room runs **no simulation** and
 * speaks the host's messages (`HostSession` in src/core/net/multiplayer.ts), so a player in it is
 * an ordinary guest whose host is the relay.
 *
 * What a host's own simulation did for HostSession, the room asks of one player, the **clock**
 * (the first online player, `RelaySession` on the client):
 *  - pacing: the room has no timers; the clock sends `tick` requests and the room raises its
 *    sequencer's limit (step 4.3);
 *  - snapshots: for joins and resyncs while the clock is online, and once a game year so the city
 *    outlives every player (step 4.2). With no clock online a join gets the stored snapshot plus
 *    the stored frames, which replay to exactly the same city;
 *  - hashes: the clock's month hashes are the reference the other players are checked against.
 *
 * The room is transport-free (tests drive it directly); `server.ts` connects it to WebSockets,
 * `store.ts` persists it.
 */
import { randomBytes } from 'node:crypto';
import { CoreCommands } from '../../src/core/sim/contracts';
import { DEFAULT_ROOM_OPTIONS, PROTOCOL_VERSION, type Intent, type NetMessage, type NetSnapshot, type RelayClockState, type Role, type RosterEntry, type RoomOptions } from '../../src/core/net/protocol';
import { inputDelayFor, MAX_PLAYERS, PLAYER_COLORS, RELAY_MAX_TICK_STEP, RELAY_SNAPSHOT_TICKS, refusal, snapshotReport, SPEED_COMMAND } from '../../src/core/net/rules';
import { Sequencer, type FollowerReport } from '../../src/core/net/sequencer';
import { SPEEDS } from '../../src/core/tick/clock';
import type { FrameMsg } from '../../src/core/worker/protocol';
import { commandNet } from './commands';

/** A connection of one player to the room, as the room sees it. */
export interface RoomConn {
  readonly id: string;
  send(msg: NetMessage): void;
  close(code: number, reason: string): void;
}

export interface RoomDeps {
  /** Wall clock in milliseconds. */
  now(): number;
  /** The room changed and should be persisted (the store debounces). */
  changed(room: Room): void;
  log?(text: string): void;
}

/** What `store.ts` writes to `DATA_DIR/rooms/<id>.json`. */
export interface SavedRoom {
  version: 1;
  id: string;
  /** The password verifier (see src/core/net/relay.ts); never the password. */
  keyHash: string;
  /** Build id of the game that created the room: other builds are refused. */
  build: string | null;
  createdAt: number;
  activeAt: number;
  roster: RosterEntry[];
  options: RoomOptions;
  snapshot: NetSnapshot | null;
  snapshotAt: number;
  /** Every frame after the snapshot's, in order. */
  frames: FrameMsg[];
  /** Rejoin secret per player id (as HostSession's): only its holder comes back as that player. */
  tokens?: Array<[number, string]>;
}

interface Member {
  conn: RoomConn;
  /** Roster id, once the hello was accepted. */
  player: number | null;
  /** This connection created the room (it becomes player 0, the host). */
  creator: boolean;
  /** Welcomed: receives frames. */
  live: boolean;
  /** A resync is on its way: frames wait in the log. */
  resyncing: boolean;
  ackFrame: number;
  ackAt: number;
  /** When the member last got a snapshot (stored frames may be older than that). */
  syncedAt: number;
  rtt: number;
  /** Hash reports for ticks the clock has not reported yet. */
  pending: Array<{ tick: number; hash: string }>;
}

/** A player behind by more than this gets a snapshot (as HostSession, step 3.7). */
const BEHIND_MS = 30000;
/** Clock hashes kept for comparison. */
const HASHES_KEPT = 360;
const PENDING_KEPT = 8;
/** A clock that does not answer a snapshot request in this time: use the stored snapshot. */
const SNAPSHOT_TIMEOUT_MS = 20000;
/** Yearly snapshots are asked for at most this often (at Warp a year passes in a second). */
const YEARLY_MIN_MS = 10000;
const CHAT_MAX = 240;
/** Largest intent payload accepted, in JSON characters (as HostSession). */
const PAYLOAD_MAX = 512 * 1024;

function cleanName(name: unknown, fallback: string): string {
  let n = '';
  for (const ch of String(name ?? '')) if (ch.charCodeAt(0) >= 32) n += ch;
  n = n.trim().slice(0, 24);
  return n || fallback;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A snapshot as sent by a client: the shape the game's follower needs, checked loosely (friends-only trust). */
function isSnapshot(s: unknown): s is NetSnapshot {
  if (!s || typeof s !== 'object') return false;
  const o = s as { tick?: unknown; save?: unknown; extra?: unknown };
  return num(o.tick) !== null && !!o.save && typeof o.save === 'object' && !!o.extra && typeof o.extra === 'object' && num((o.extra as { frame?: unknown }).frame) !== null;
}

export class Room {
  readonly id: string;
  readonly keyHash: string;
  build: string | null;
  readonly createdAt: number;
  activeAt: number;
  roster: RosterEntry[];
  options: RoomOptions;
  /** The latest snapshot, and when it was stored. */
  snapshot: NetSnapshot | null;
  snapshotAt: number;
  readonly sequencer: Sequencer;
  /** Frames after the snapshot's, with the time each was sent. */
  private log: Array<{ frame: FrameMsg; at: number }> = [];
  private members = new Map<string, Member>();
  private clock: Member | null = null;
  private clockHashes = new Map<number, { hash: string; slices?: Record<string, string> }>();
  private clockOrder: number[] = [];
  private snapReq: { id: number; clock: Member; waiters: Array<(s: NetSnapshot) => void>; timer: ReturnType<typeof setTimeout> } | null = null;
  private snapId = 0;
  private yearlyAt = -Infinity;
  private hostHold: Member | null = null;
  private votes = new Map<number, number>();
  private tokens = new Map<number, string>();

  private constructor(
    saved: SavedRoom,
    private readonly deps: RoomDeps,
  ) {
    this.id = saved.id;
    this.keyHash = saved.keyHash;
    this.build = saved.build;
    this.createdAt = saved.createdAt;
    this.activeAt = saved.activeAt;
    this.roster = saved.roster.map((r) => ({ ...r, online: false }));
    this.options = { ...DEFAULT_ROOM_OPTIONS, ...saved.options };
    this.snapshot = saved.snapshot;
    this.snapshotAt = saved.snapshotAt;
    for (const [id, token] of saved.tokens ?? []) if (typeof id === 'number' && typeof token === 'string') this.tokens.set(id, token);
    this.sequencer = new Sequencer({
      emit: (frame) => this.emitFrame(frame),
      now: () => this.deps.now(),
      reject: (intent, error) => this.rejectIntent(intent, error),
    });
    if (saved.snapshot) this.restoreSequencer(saved.snapshot, saved.frames);
  }

  /** A new, empty room: its creator uploads the city before saying hello. */
  static create(id: string, keyHash: string, deps: RoomDeps): Room {
    const now = deps.now();
    return new Room({ version: 1, id, keyHash, build: null, createdAt: now, activeAt: now, roster: [], options: { ...DEFAULT_ROOM_OPTIONS }, snapshot: null, snapshotAt: now, frames: [] }, deps);
  }

  /** A room from disk: every player is offline; the sequencer continues after the stored frames. */
  static restore(saved: SavedRoom, deps: RoomDeps): Room {
    return new Room(saved, deps);
  }

  toSaved(): SavedRoom {
    return {
      version: 1,
      id: this.id,
      keyHash: this.keyHash,
      build: this.build,
      createdAt: this.createdAt,
      activeAt: this.activeAt,
      roster: this.roster.map((r) => ({ ...r, online: false })),
      options: this.options,
      snapshot: this.snapshot,
      snapshotAt: this.snapshotAt,
      frames: this.log.map((e) => e.frame),
      tokens: [...this.tokens],
    };
  }

  /** Connections in the room (authenticated, welcomed or not). */
  get connected(): number {
    return this.members.size;
  }

  /** The roster id of the clock player, or null (tests, logs). */
  get clockPlayer(): number | null {
    return this.clock?.player ?? null;
  }

  /** Frames stored after the snapshot (tests). */
  get storedFrames(): number {
    return this.log.length;
  }

  // ------------------------------------------------------------ connections

  /** An authenticated connection enters the room; it says hello next. */
  attach(conn: RoomConn, creator: boolean): void {
    this.members.set(conn.id, { conn, player: null, creator, live: false, resyncing: false, ackFrame: 0, ackAt: this.deps.now(), syncedAt: this.deps.now(), rtt: 50, pending: [] });
  }

  /** A connection closed (or said goodbye). */
  detach(conn: RoomConn): void {
    const m = this.members.get(conn.id);
    if (!m) return;
    this.members.delete(conn.id);
    if (this.hostHold === m) {
      // The host left in the middle of replacing the city: carry on with the old one.
      this.hostHold = null;
      this.sequencer.resume();
    }
    if (this.snapReq?.clock === m) this.snapshotFailed();
    if (this.clock === m) {
      this.clock = null;
      this.pickClock();
    }
    if (m.player !== null && ![...this.members.values()].some((o) => o.player === m.player)) {
      const entry = this.roster.find((r) => r.id === m.player);
      if (entry) {
        entry.online = false;
        this.votes.delete(entry.id);
      }
      this.updateInputDelay();
      this.broadcastRoster();
    }
    this.touch();
  }

  /** Handles one message of an authenticated connection. */
  receive(conn: RoomConn, msg: NetMessage): void {
    const m = this.members.get(conn.id);
    if (!m) return;
    this.activeAt = this.deps.now();
    switch (msg.t) {
      case 'hello':
        this.hello(m, msg);
        return;
      case 'snapshot':
        this.snapshotIn(m, msg.id, msg.snapshot);
        return;
      case 'ping':
        conn.send({ t: 'pong', at: msg.at });
        return;
      case 'bye':
        this.detach(conn);
        conn.close(1000, 'bye');
        return;
    }
    if (!m.live || m.player === null) return;
    const entry = this.roster.find((r) => r.id === m.player);
    if (!entry) return;
    switch (msg.t) {
      case 'intent':
        this.intent(m, entry, msg.intent);
        break;
      case 'tick':
        if (m === this.clock) this.clockTick(msg.upTo, msg.state);
        break;
      case 'hashes':
        if (!Array.isArray(msg.reports)) break;
        if (m === this.clock) this.clockReports(msg.reports);
        else for (const r of msg.reports.slice(0, 1000)) this.memberHash(m, num(r?.tick), String(r?.hash ?? ''));
        break;
      case 'hash':
        if (m !== this.clock) this.memberHash(m, num(msg.tick), String(msg.hash ?? ''));
        break;
      case 'ack':
        this.ack(m, num(msg.frame));
        break;
      case 'pong': {
        const at = num(msg.at);
        if (at !== null) m.rtt = Math.max(1, this.deps.now() - at);
        this.updateInputDelay();
        break;
      }
      case 'chat': {
        const text = String(msg.text ?? '').slice(0, CHAT_MAX).trim();
        if (text) this.broadcast({ t: 'chat', player: entry.id, text, at: this.deps.now() });
        break;
      }
      case 'cursor': {
        const tile = num(msg.tile);
        const out: NetMessage = { t: 'cursor', player: entry.id, tile: tile === null ? -1 : Math.floor(tile), tool: typeof msg.tool === 'string' ? msg.tool.slice(0, 40) : null };
        for (const o of this.members.values()) if (o.live && o !== m) o.conn.send(out);
        break;
      }
      case 'vote':
        if (this.options.speed === 'vote' && entry.role !== 'viewer') this.vote(entry.id, Number(msg.speed));
        break;
      case 'hold':
        if (entry.role === 'host') this.hold(m);
        break;
      case 'replace':
        if (this.hostHold === m) this.replace(msg.snapshot);
        break;
      case 'release':
        if (this.hostHold === m) {
          this.hostHold = null;
          this.sequencer.resume();
        }
        break;
      case 'options':
        if (entry.role === 'host') this.setOptions(msg.options);
        break;
      case 'role':
        if (entry.role === 'host') this.setRole(Number(msg.player), msg.role);
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------ joining

  private refuse(m: Member, code: 'version' | 'full' | 'denied', reason: string): void {
    m.conn.send({ t: 'refuse', code, reason });
    m.conn.close(1008, code);
  }

  private hello(m: Member, hello: Extract<NetMessage, { t: 'hello' }>): void {
    if (m.player !== null) return;
    if (!this.snapshot) {
      this.refuse(m, 'denied', 'This room has no city yet. Ask your friend for a new invite link.');
      return;
    }
    const build = String(hello.build ?? '');
    if (hello.protocol !== PROTOCOL_VERSION || (this.build !== null && build !== this.build)) {
      this.refuse(m, 'version', 'Your friend is on a different version of Isopolis. Reload the page (both of you) and try again.');
      return;
    }
    const wanted = num(hello.playerId);
    let entry: RosterEntry | undefined;
    if (m.creator && this.roster.length === 0) {
      entry = { id: 0, name: '', color: PLAYER_COLORS[0], role: 'host', online: true };
      this.roster.push(entry);
    } else {
      // A player who comes back gets their id (colour, undo slot, role) while it is offline.
      // Coming back needs the token that player got with their welcome.
      if (wanted !== null && typeof hello.token === 'string' && this.tokens.get(wanted) === hello.token) entry = this.roster.find((r) => r.id === wanted && !r.online);
      if (!entry) {
        if (this.roster.filter((r) => r.online).length >= MAX_PLAYERS) {
          this.refuse(m, 'full', `The room is full (${MAX_PLAYERS} players).`);
          return;
        }
        const id = this.roster.length ? Math.max(...this.roster.map((r) => r.id)) + 1 : 1;
        entry = { id, name: '', color: PLAYER_COLORS[id % PLAYER_COLORS.length]!, role: 'builder', online: true };
        this.roster.push(entry);
      }
    }
    if (this.build === null) this.build = build;
    entry.name = cleanName(hello.name, `Player ${entry.id + 1}`);
    entry.online = true;
    m.player = entry.id;
    const player = entry.id;
    let token = this.tokens.get(player);
    if (!token) this.tokens.set(player, (token = randomBytes(12).toString('hex')));
    // Names in notices come from the simulation (deterministic): tell every simulation the name.
    this.sequencer.submit({ player: 0, seq: 0, name: 'core.setPlayer', payload: { id: entry.id, name: entry.name } });
    const ping = num(hello.ping) ?? 0;
    const welcome = (snapshot: NetSnapshot): void => {
      if (this.members.get(m.conn.id) !== m) return;
      const frame = snapshotReport(snapshot).frame;
      m.conn.send({ t: 'welcome', playerId: player, token, roster: this.roster, options: this.options, snapshot, frame, inputDelay: this.sequencer.inputDelay, ping });
      // Frames after the snapshot follow, then the live stream.
      for (const f of this.framesAfter(frame)) m.conn.send({ t: 'frame', frame: f });
      m.live = true;
      m.ackFrame = frame;
      m.ackAt = m.syncedAt = this.deps.now();
      m.conn.send({ t: 'ping', at: this.deps.now() });
      this.broadcastRoster();
      if (!this.clock) this.pickClock();
      this.touch();
    };
    // With a clock online, a fresh snapshot keeps the replay short; otherwise the stored one
    // plus every frame since replays to the same city.
    this.requestSnapshot(welcome);
  }

  // ------------------------------------------------------------ sequencing

  private intent(m: Member, entry: RosterEntry, intent: Intent): void {
    const name = String(intent?.name ?? '');
    const seq = Number(intent?.seq);
    if (!name || !Number.isFinite(seq)) return;
    // Only commands every simulation runs at a tick: a host command (new game, load) goes through
    // hold / replace, a local one never leaves its player's simulation.
    if (commandNet(name) !== 'replicated') {
      m.conn.send({ t: 'rejected', seq, error: 'Only the host can do that' });
      return;
    }
    if (JSON.stringify(intent.payload ?? null).length > PAYLOAD_MAX) {
      m.conn.send({ t: 'rejected', seq, error: 'That command is too large' });
      return;
    }
    if (name === SPEED_COMMAND && this.options.speed === 'vote' && entry.role !== 'viewer') {
      this.vote(entry.id, Number((intent.payload as { speed?: unknown } | null)?.speed));
      m.conn.send({ t: 'rejected', seq, error: 'Your vote for the speed was counted' });
      return;
    }
    const why = refusal(entry.role, name, this.options);
    if (why) {
      m.conn.send({ t: 'rejected', seq, error: why });
      return;
    }
    this.sequencer.submit({ player: entry.id, seq, name, payload: intent.payload });
  }

  private rejectIntent(intent: Intent, error: string): void {
    for (const m of this.members.values()) if (m.live && m.player === intent.player) m.conn.send({ t: 'rejected', seq: intent.seq, error });
  }

  private emitFrame(frame: FrameMsg): void {
    const at = this.deps.now();
    this.log.push({ frame, at });
    // A player waiting for a resync gets the frames after its snapshot from the log instead.
    for (const m of this.members.values()) if (m.live && !m.resyncing) m.conn.send({ t: 'frame', frame });
    if (this.snapshot && this.clock && !this.snapReq && this.sequencer.limit - this.snapshot.tick >= RELAY_SNAPSHOT_TICKS && at - this.yearlyAt >= YEARLY_MIN_MS) {
      this.yearlyAt = at;
      this.requestSnapshot(null);
    }
    this.touch();
  }

  private framesAfter(seq: number): FrameMsg[] {
    return this.log.filter((e) => e.frame.seq > seq).map((e) => e.frame);
  }

  /** The clock asks for ticks (step 4.3); its state tells the sequencer the speed and founding. */
  private clockTick(upTo: unknown, state: RelayClockState | undefined): void {
    const r = state && typeof state === 'object' ? state : null;
    if (r) {
      const tick = num(r.tick);
      const speed = num(r.speed);
      const speedCmds = num(r.speedCmds);
      if (tick !== null && speed !== null && speedCmds !== null) {
        const report: FollowerReport = { tick, speed, founded: r.founded === true, frame: num(r.frame) ?? 0, upTo: num(r.upTo) ?? tick, speedCmds };
        this.sequencer.report(report);
        this.updateInputDelay();
      }
    }
    const target = num(upTo);
    if (target !== null) this.sequencer.extendTo(target, RELAY_MAX_TICK_STEP);
  }

  /** Continues the sequencer from a stored snapshot and the frames after it (a room from disk). */
  private restoreSequencer(snapshot: NetSnapshot, frames: FrameMsg[]): void {
    const r = snapshotReport(snapshot);
    let upTo = r.upTo;
    let seq = r.frame;
    let speed = r.speed;
    let speedCmds = r.speedCmds;
    let founded = r.founded;
    for (const f of frames) {
      upTo = Math.max(upTo, f.upTo);
      seq = Math.max(seq, f.seq);
      for (const c of f.cmds) {
        if (c.name === SPEED_COMMAND) {
          speedCmds++;
          const s = Number((c.payload as { speed?: unknown } | null)?.speed);
          speed = Number.isFinite(s) ? Math.max(0, Math.min(SPEEDS.length - 1, Math.floor(s))) : 0;
        } else if (c.name === CoreCommands.Found.name) founded = true;
      }
    }
    this.log = frames.map((frame) => ({ frame, at: this.snapshotAt }));
    this.sequencer.continueFrom(seq);
    this.sequencer.reset({ tick: r.tick, upTo, speed, founded, frame: seq, speedCmds });
  }

  private updateInputDelay(): void {
    let rtt = 0;
    for (const m of this.members.values()) if (m.live) rtt = Math.max(rtt, m.rtt);
    const tps = SPEEDS[this.sequencer.currentSpeed]?.ticksPerSecond ?? 0;
    this.sequencer.inputDelay = rtt > 0 ? inputDelayFor(rtt, tps) : 0;
  }

  // ------------------------------------------------------------ clock and snapshots

  /** The first online player paces the room. */
  private pickClock(): void {
    if (this.clock) return;
    for (const m of this.members.values()) {
      if (!m.live) continue;
      this.clock = m;
      this.clockHashes.clear();
      this.clockOrder = [];
      m.conn.send({ t: 'clock', on: true });
      this.deps.log?.(`room ${this.id.slice(0, 8)}: player ${m.player} is the clock`);
      return;
    }
  }

  /**
   * Calls `fn` with a snapshot to start from: a fresh one from the clock when one is online,
   * otherwise the stored one. Requests are shared; `fn` null asks only for the yearly snapshot.
   */
  private requestSnapshot(fn: ((s: NetSnapshot) => void) | null): void {
    const clock = this.clock;
    if (!clock) {
      if (fn && this.snapshot) fn(this.snapshot);
      return;
    }
    if (this.snapReq) {
      if (fn) this.snapReq.waiters.push(fn);
      return;
    }
    const id = ++this.snapId;
    const timer = setTimeout(() => this.snapshotFailed(), SNAPSHOT_TIMEOUT_MS);
    this.snapReq = { id, clock, waiters: fn ? [fn] : [], timer };
    clock.conn.send({ t: 'snapshotReq', id });
  }

  /** The clock left or did not answer: everyone waiting starts from the stored snapshot and log. */
  private snapshotFailed(): void {
    const req = this.snapReq;
    if (!req) return;
    clearTimeout(req.timer);
    this.snapReq = null;
    if (this.snapshot) for (const fn of req.waiters) fn(this.snapshot);
  }

  private snapshotIn(m: Member, id: unknown, snapshot: unknown): void {
    if (!isSnapshot(snapshot)) return;
    if (id === 0 && m.creator && !this.snapshot && m.player === null) {
      // The creator's city: the room starts from it.
      const r = snapshotReport(snapshot);
      this.snapshot = snapshot;
      this.snapshotAt = this.deps.now();
      this.log = [];
      this.sequencer.continueFrom(r.frame);
      this.sequencer.reset(r);
      this.touch();
      return;
    }
    const req = this.snapReq;
    if (!req || id !== req.id || req.clock !== m) return;
    clearTimeout(req.timer);
    this.snapReq = null;
    const frame = snapshotReport(snapshot).frame;
    const stored = this.snapshot ? snapshotReport(this.snapshot).frame : 0;
    // A snapshot must lie between the stored one and the latest frame; otherwise keep the old.
    if (frame >= stored && frame <= this.sequencer.frameSeq) this.store(snapshot);
    if (this.snapshot) for (const fn of req.waiters) fn(this.snapshot);
  }

  /** Makes a snapshot the stored one: frames up to it are no longer needed. */
  private store(snapshot: NetSnapshot): void {
    const frame = snapshotReport(snapshot).frame;
    this.snapshot = snapshot;
    this.snapshotAt = this.deps.now();
    this.log = this.log.filter((e) => e.frame.seq > frame);
    this.touch();
  }

  // ------------------------------------------------------------ hash checks

  private clockReports(reports: Array<{ tick: number; hash: string; slices?: Record<string, string> }>): void {
    for (const r of reports.slice(0, 1000)) {
      const tick = num(r?.tick);
      if (tick === null || typeof r.hash !== 'string') continue;
      if (!this.clockHashes.has(tick)) this.clockOrder.push(tick);
      this.clockHashes.set(tick, { hash: r.hash, slices: r.slices });
    }
    while (this.clockOrder.length > HASHES_KEPT) this.clockHashes.delete(this.clockOrder.shift()!);
    for (const m of this.members.values()) {
      if (!m.pending.length) continue;
      const pending = m.pending;
      m.pending = [];
      for (const p of pending) this.memberHash(m, p.tick, p.hash);
    }
  }

  /** A player's digest at a month start, against the clock's (`digestOf` in src/core/net/multiplayer.ts). */
  private memberHash(m: Member, tick: number | null, hash: string): void {
    if (tick === null || !hash || m.resyncing) return;
    const own = this.clockHashes.get(tick);
    if (!own) {
      // The clock's hash for this tick may still be on its way.
      const newest = this.clockOrder.length ? this.clockOrder[this.clockOrder.length - 1]! : -1;
      if (tick > newest) {
        m.pending.push({ tick, hash });
        if (m.pending.length > PENDING_KEPT) m.pending.shift();
      }
      return;
    }
    if (own.hash === hash) return;
    this.deps.log?.(`room ${this.id.slice(0, 8)}: desync of player ${m.player} at tick ${tick}; resyncing`);
    // The clock's per-slice hashes let the player log which parts differed.
    this.resync(m, 'desync', own.slices ? { tick, slices: own.slices } : undefined);
  }

  private ack(m: Member, frame: number | null): void {
    const now = this.deps.now();
    if (frame !== null && frame > m.ackFrame) m.ackFrame = frame;
    m.ackAt = now;
    m.conn.send({ t: 'ping', at: now });
    if (m === this.clock || m.resyncing) return;
    // A player far behind gets a snapshot instead of minutes of catching up (step 3.7).
    const first = this.log.find((e) => e.frame.seq > m.ackFrame);
    if (first && now - Math.max(first.at, m.syncedAt) > BEHIND_MS) this.resync(m, 'behind');
  }

  private resync(m: Member, reason: 'desync' | 'load' | 'behind', check?: { tick: number; slices: Record<string, string> }): void {
    m.resyncing = true;
    m.pending = [];
    this.requestSnapshot((snapshot) => this.sendResync(m, reason, snapshot, check));
  }

  private sendResync(m: Member, reason: 'desync' | 'load' | 'behind', snapshot: NetSnapshot, check?: { tick: number; slices: Record<string, string> }): void {
    if (this.members.get(m.conn.id) !== m) return;
    const frame = snapshotReport(snapshot).frame;
    m.conn.send({ t: 'resync', reason, snapshot, frame, ...(check ? { check } : {}) });
    for (const f of this.framesAfter(frame)) m.conn.send({ t: 'frame', frame: f });
    m.ackFrame = frame;
    m.ackAt = m.syncedAt = this.deps.now();
    m.resyncing = false;
    m.pending = [];
  }

  // ------------------------------------------------------------ host commands

  /** The host player is about to replace the city: stop stamping and say where the stream ends. */
  private hold(m: Member): void {
    if (this.hostHold) return;
    this.hostHold = m;
    this.sequencer.hold();
    m.conn.send({ t: 'held', frame: this.sequencer.frameSeq });
  }

  /** The host player's new city: the room continues from it, every other player is resynced. */
  private replace(snapshot: unknown): void {
    const host = this.hostHold;
    if (!host || !isSnapshot(snapshot)) return;
    this.hostHold = null;
    const r = snapshotReport(snapshot);
    const others = [...this.members.values()].filter((o) => o.live && o !== host);
    for (const o of others) o.resyncing = true;
    this.snapshot = snapshot;
    this.snapshotAt = this.deps.now();
    this.log = [];
    this.clockHashes.clear();
    this.clockOrder = [];
    for (const o of this.members.values()) o.pending = [];
    this.sequencer.continueFrom(r.frame);
    this.sequencer.reset(r);
    // A loaded save has its own list of names: tell the new city who is playing.
    for (const e of this.roster) if (e.online) this.sequencer.submit({ player: 0, seq: 0, name: 'core.setPlayer', payload: { id: e.id, name: e.name } });
    for (const o of others) this.sendResync(o, 'load', snapshot);
    // Joins and resyncs waiting for a snapshot of the old city get the new one.
    const req = this.snapReq;
    if (req) {
      clearTimeout(req.timer);
      this.snapReq = null;
      for (const fn of req.waiters) fn(snapshot);
    }
    this.touch();
  }

  // ------------------------------------------------------------ room

  private broadcast(msg: NetMessage): void {
    for (const m of this.members.values()) if (m.live) m.conn.send(msg);
  }

  private broadcastRoster(): void {
    this.broadcast({ t: 'roster', roster: this.roster, options: this.options });
  }

  private setOptions(options: Partial<RoomOptions> | undefined): void {
    if (!options || typeof options !== 'object') return;
    const next = { ...this.options };
    if (options.speed === 'host' || options.speed === 'anyone' || options.speed === 'vote') next.speed = options.speed;
    if (options.finance === 'host' || options.finance === 'builders') next.finance = options.finance;
    if (typeof options.disasters === 'boolean') next.disasters = options.disasters;
    this.options = next;
    this.votes.clear();
    this.broadcastRoster();
    this.touch();
  }

  private setRole(player: number, role: Role): void {
    if (role !== 'builder' && role !== 'viewer') return;
    const entry = this.roster.find((r) => r.id === player);
    if (!entry || entry.role === 'host') return;
    entry.role = role;
    this.broadcastRoster();
    this.touch();
  }

  /** Speed votes (room option `vote`): as HostSession, the speed most online players want wins. */
  private vote(player: number, speed: number): void {
    if (!Number.isFinite(speed)) return;
    this.votes.set(player, Math.max(0, Math.min(SPEEDS.length - 1, Math.floor(speed))));
    const online = this.roster.filter((r) => r.online && r.role !== 'viewer');
    const counts = new Map<number, number>();
    for (const r of online) {
      const v = this.votes.get(r.id);
      if (v !== undefined) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    for (const [s, n] of counts) {
      if (n * 2 > online.length && s !== this.sequencer.currentSpeed) {
        this.sequencer.submit({ player: 0, seq: 0, name: SPEED_COMMAND, payload: { speed: s } });
        this.votes.clear();
        return;
      }
    }
  }

  private touch(): void {
    this.activeAt = this.deps.now();
    this.deps.changed(this);
  }
}
