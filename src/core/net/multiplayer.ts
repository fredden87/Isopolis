/**
 * Multiplayer sessions (docs/MULTIPLAYER_PLAN.md phases 2 and 3).
 *
 *  - HostSession: the sequencer, the roster and a transport. The host's own simulation is a
 *    follower like every other (over loopback). It takes over the single-player sequencer, so
 *    the city being played simply carries on as a shared one.
 *  - GuestSession: sends intents to the host and feeds the host's frames to its simulation. It
 *    never generates a map: it starts from the host's snapshot.
 *
 * Hash checks: every follower reports per-slice hashes at month starts; guests forward theirs to
 * the host, which compares them with its own and resyncs a guest that differs (step 3.2).
 */
import { fail, type CommandResult } from '../bus/commands';
import { commandNet } from '../bus/commands';
import { Hasher } from '../sim/hash';
import { SPEEDS } from '../tick/clock';
import type { FollowerSnapshot, FrameMsg, SimState, ToClient } from '../worker/protocol';
import { BUILD_ID } from './build';
import { DEFAULT_ROOM_OPTIONS, PROTOCOL_VERSION, type Intent, type NetMessage, type NetSnapshot, type Role, type RosterEntry, type RoomOptions } from './protocol';
import { inputDelayFor, MAX_PLAYERS, PLAYER_COLORS, refusal, SPEED_COMMAND } from './rules';
import { Sequencer } from './sequencer';
import type { ClientPort, LoopbackSession, SessionPort } from './session';
import { randomPassword, type PeerId, type Transport } from './transport';

export type SessionStatus = 'solo' | 'hosting' | 'connecting' | 'joined' | 'refused' | 'lost';

export type SessionEvent =
  | { type: 'status'; status: SessionStatus; detail?: string }
  | { type: 'roster'; roster: RosterEntry[]; options: RoomOptions }
  | { type: 'chat'; player: number; text: string; at: number }
  | { type: 'cursor'; player: number; tile: number; tool: string | null }
  /** `tick`: where the snapshot was taken; `slices`: what differed (a desync seen by this guest). */
  | { type: 'resynced'; reason: string; tick: number; slices: string[] }
  | { type: 'desync'; player: number; tick: number }
  | { type: 'notice'; text: string; kind: 'info' | 'good' | 'warn' | 'alert' };

/** What the UI needs from either kind of session. */
export interface MultiplayerSession extends SessionPort {
  readonly status: SessionStatus;
  readonly roster: RosterEntry[];
  readonly options: RoomOptions;
  readonly transportKind: string;
  /** This player's role. */
  readonly role: Role;
  on(fn: (e: SessionEvent) => void): () => void;
  chat(text: string): void;
  cursor(tile: number, tool: string | null): void;
  leave(): void;
}

/** Frames kept for players who join or resync (they need the frames after their snapshot). */
const HISTORY_MS = 120000;
const HISTORY_MIN = 64;
/** Own hashes kept for comparison with late guest reports. */
const HASHES_KEPT = 360;
/** A guest behind the host by more than this gets a snapshot (step 3.7). */
const BEHIND_MS = 30000;
/** Guests report progress this often (hashes go every month). */
const ACK_MS = 1000;
/** Own per-slice hashes a guest keeps, to log what differed when the host reports a desync. */
const GUEST_HASHES_KEPT = 48;
/** Chat text limit. */
const CHAT_MAX = 240;
/** Largest intent payload the host accepts (JSON characters). */
const PAYLOAD_MAX = 512 * 1024;
/** A guest is resynced at most this often. */
const RESYNC_MIN_MS = 10000;
/** The host measures each guest's round trip this often (input delay follows it and the speed). */
const PING_MS = 2000;
/** A lost guest asks to rejoin this often. */
const REJOIN_MS = 5000;

/** A short digest of a per-slice report: equal digests mean equal states. */
export function digestOf(slices: Record<string, string>): string {
  const h = new Hasher();
  for (const k of Object.keys(slices).sort()) h.str(k).str(slices[k]!);
  return h.digest();
}

function cleanName(name: unknown, fallback: string): string {
  let n = '';
  for (const ch of String(name ?? '')) if (ch.charCodeAt(0) >= 32) n += ch;
  n = n.trim().slice(0, 24);
  return n || fallback;
}

abstract class Emitter {
  private listeners: Array<(e: SessionEvent) => void> = [];
  on(fn: (e: SessionEvent) => void): () => void {
    this.listeners.push(fn);
    return () => {
      const k = this.listeners.indexOf(fn);
      if (k >= 0) this.listeners.splice(k, 1);
    };
  }
  protected emit(e: SessionEvent): void {
    for (const fn of [...this.listeners]) fn(e);
  }
}

interface Peer {
  id: PeerId;
  player: number;
  live: boolean;
  /** Last frame the guest said it applied, and when we heard it. */
  ackFrame: number;
  ackAt: number;
  rtt: number;
  /** A resync is on its way (do not send another). */
  resyncing: boolean;
  lastResync: number;
}

// ---------------------------------------------------------------- host

export class HostSession extends Emitter implements MultiplayerSession {
  readonly player = 0;
  readonly role: Role = 'host';
  readonly autosave = true;
  status: SessionStatus = 'hosting';
  roster: RosterEntry[];
  options: RoomOptions = { ...DEFAULT_ROOM_OPTIONS };
  readonly sequencer: Sequencer;
  private client: ClientPort | null = null;
  private peers = new Map<PeerId, Peer>();
  private history: Array<{ frame: FrameMsg; at: number }> = [];
  private hashes = new Map<number, Record<string, string>>();
  private hashOrder: number[] = [];
  private snapshotWaiters = new Map<number, (s: FollowerSnapshot) => void>();
  private nextSnapshot = 1;
  private hostCommand: number | null = null;
  private votes = new Map<number, number>();
  /** Secret per player for rejoining as them. */
  private tokens = new Map<number, string>();
  /** Guest hash reports for ticks the host has not reached yet. */
  private pendingChecks = new Map<number, Array<{ peer: Peer; hash: string }>>();
  private lastPing = 0;
  private stopTimer: (() => void) | null = null;
  private pumping = false;

  /**
   * @param from the single-player session whose sequencer (and so the running city) is taken over.
   */
  constructor(
    private readonly transport: Transport,
    from: LoopbackSession,
    hostName: string,
    private readonly now: () => number = () => performance.now(),
  ) {
    super();
    from.close();
    this.sequencer = from.sequencer;
    this.sequencer.retarget(
      (frame) => this.emitFrame(frame),
      (intent, error) => {
        if (intent.player === 0) this.client?.resolve(intent.seq, fail(error));
        else for (const p of this.peers.values()) if (p.player === intent.player) this.transport.send(p.id, { t: 'rejected', seq: intent.seq, error });
      },
    );
    this.roster = [{ id: 0, name: cleanName(hostName, 'Host'), color: PLAYER_COLORS[0], role: 'host', online: true }];
    transport.onMessage = (from, msg) => this.receive(from, msg);
    transport.onPeerJoin = () => undefined;
    transport.onPeerLeave = (peer) => this.peerLeft(peer);
  }

  get transportKind(): string {
    return this.transport.kind;
  }

  attach(client: ClientPort): void {
    this.client = client;
  }

  start(): void {
    if (this.stopTimer) return;
    const timer = setInterval(() => this.tick(), 16);
    this.stopTimer = () => clearInterval(timer);
    this.announcePlayers();
    this.emit({ type: 'status', status: 'hosting' });
  }

  close(): void {
    this.stopTimer?.();
    this.stopTimer = null;
  }

  /** Stops hosting: tells the guests and closes the transport (the city stays on this machine). */
  leave(): void {
    this.transport.send('all', { t: 'bye' });
    this.close();
    this.transport.close();
  }

  // ------------------------------------------------------------ own client

  submit(id: number, name: string, payload: unknown): void {
    // In a vote room the host's speed buttons are a vote like everyone else's.
    if (name === SPEED_COMMAND && this.options.speed === 'vote') {
      const before = this.sequencer.currentSpeed;
      this.vote(0, Number((payload as { speed?: unknown } | null)?.speed));
      if (this.sequencer.currentSpeed === before) this.client?.resolve(id, fail('Your vote for the speed was counted'));
      else this.client?.resolve(id, { ok: true, data: undefined, cost: 0 });
      return;
    }
    this.sequencer.submit({ player: 0, seq: id, name, payload });
  }

  runHost(id: number, name: string, payload: unknown): void {
    if (!this.client) return;
    if (this.hostCommand !== null) {
      this.client.resolve(id, fail('The city is already being replaced'));
      return;
    }
    this.sequencer.hold();
    this.hostCommand = id;
    this.client.post({ t: 'cmd', id, name, payload });
  }

  onState(state: SimState): void {
    this.sequencer.report(state);
    if (this.sequencer.running) this.pump();
  }

  onResult(id: number, result: CommandResult<unknown>): void {
    if (id !== this.hostCommand || !this.client) return;
    this.hostCommand = null;
    // Frames for the new city wait in the history until each guest has its snapshot.
    const live = [...this.peers.values()].filter((p) => p.live);
    if (result.ok) for (const p of live) p.resyncing = true;
    this.sequencer.reset(this.client.state());
    // The host replaced the city (new game, load): every guest continues from the new one,
    // which must know the players' names again (a loaded save has its own list).
    if (result.ok) {
      this.announcePlayers();
      void this.resyncAll(live);
    }
  }

  onWorker(msg: ToClient): void {
    if (msg.t === 'netSnapshot') {
      const fn = this.snapshotWaiters.get(msg.id);
      this.snapshotWaiters.delete(msg.id);
      fn?.(msg.snapshot);
    } else if (msg.t === 'hashAt') {
      this.hashes.set(msg.tick, msg.slices);
      this.hashOrder.push(msg.tick);
      while (this.hashOrder.length > HASHES_KEPT) this.hashes.delete(this.hashOrder.shift()!);
      // Reports from guests that got to this month first.
      const waiting = this.pendingChecks.get(msg.tick);
      this.pendingChecks.delete(msg.tick);
      for (const w of waiting ?? []) if (this.peers.get(w.peer.id) === w.peer) this.checkHash(w.peer, msg.tick, w.hash);
    }
  }

  /** Sequences every online player's name (attribution in notices reads them from the simulation). */
  private announcePlayers(): void {
    for (const r of this.roster) if (r.online) this.sequencer.submit({ player: 0, seq: 0, name: 'core.setPlayer', payload: { id: r.id, name: r.name } });
  }

  private pump(): void {
    if (this.pumping) return;
    this.pumping = true;
    try {
      this.sequencer.pump();
    } finally {
      this.pumping = false;
    }
  }

  private tick(): void {
    this.pump();
    this.checkSlowGuests();
    const now = this.now();
    if (now - this.lastPing >= PING_MS) {
      this.lastPing = now;
      for (const p of this.peers.values()) if (p.live) this.transport.send(p.id, { t: 'ping', at: now });
      this.updateInputDelay();
    }
  }

  private emitFrame(frame: FrameMsg): void {
    // Guests and the history first: posting to an in-process simulation can emit the next frame
    // from inside this call, and frames must leave in sequence order.
    const at = this.now();
    this.history.push({ frame, at });
    while (this.history.length > HISTORY_MIN && at - this.history[0]!.at > HISTORY_MS) this.history.shift();
    // A guest waiting for a resync gets the frames after its snapshot from the history instead.
    for (const p of this.peers.values()) if (p.live && !p.resyncing) this.transport.send(p.id, { t: 'frame', frame });
    this.client?.post(frame);
  }

  /** A snapshot of the host's own simulation, taken between frames. */
  private takeSnapshot(): Promise<FollowerSnapshot> {
    return new Promise((resolve) => {
      const id = this.nextSnapshot++;
      this.snapshotWaiters.set(id, resolve);
      this.client?.post({ t: 'snapshotReq', id });
    });
  }

  private framesAfter(seq: number): FrameMsg[] {
    return this.history.filter((h) => h.frame.seq > seq).map((h) => h.frame);
  }

  // ------------------------------------------------------------ guests

  private receive(from: PeerId, msg: NetMessage): void {
    const peer = this.peers.get(from);
    switch (msg.t) {
      case 'hello':
        // A player already in the game (or being welcomed) does not get a second roster entry.
        if (!peer) void this.welcome(from, msg);
        return;
      case 'ping':
        this.transport.send(from, { t: 'pong', at: msg.at });
        return;
      case 'bye':
        this.peerLeft(from);
        return;
    }
    if (!peer || !peer.live) return;
    switch (msg.t) {
      case 'intent':
        this.guestIntent(peer, msg.intent);
        break;
      case 'hash':
        this.checkHash(peer, msg.tick, String(msg.hash));
        break;
      case 'ack':
        if (msg.frame > peer.ackFrame) peer.ackFrame = msg.frame;
        peer.ackAt = this.now();
        break;
      case 'pong':
        peer.rtt = Math.max(1, this.now() - msg.at);
        this.updateInputDelay();
        break;
      case 'chat': {
        const text = String(msg.text ?? '').slice(0, CHAT_MAX).trim();
        if (text) this.chatFrom(peer.player, text);
        break;
      }
      case 'cursor':
        this.relayCursor(peer.player, msg.tile, msg.tool, from);
        break;
      case 'vote': {
        const role = this.roster.find((r) => r.id === peer.player)?.role;
        if (this.options.speed === 'vote' && role !== 'viewer') this.vote(peer.player, msg.speed);
        break;
      }
      default:
        break;
    }
  }

  private async welcome(from: PeerId, hello: Extract<NetMessage, { t: 'hello' }>): Promise<void> {
    if (hello.protocol !== PROTOCOL_VERSION || hello.build !== BUILD_ID) {
      this.transport.send(from, {
        t: 'refuse',
        code: 'version',
        reason: 'Your friend is on a different version of Isopolis. Reload the page (both of you) and try again.',
      });
      return;
    }
    // Rejoining as an earlier player needs the token that player got with their welcome.
    let entry =
      hello.playerId !== undefined && hello.token !== undefined && this.tokens.get(hello.playerId) === hello.token
        ? this.roster.find((r) => r.id === hello.playerId && r.id !== 0 && !r.online)
        : undefined;
    if (!entry) {
      if (this.roster.filter((r) => r.online).length >= MAX_PLAYERS) {
        this.transport.send(from, { t: 'refuse', code: 'full', reason: `The room is full (${MAX_PLAYERS} players).` });
        return;
      }
      const id = Math.max(...this.roster.map((r) => r.id)) + 1;
      entry = { id, name: '', color: PLAYER_COLORS[id % PLAYER_COLORS.length]!, role: 'builder', online: true };
      this.roster.push(entry);
    }
    entry.name = cleanName(hello.name, `Player ${entry.id + 1}`);
    entry.online = true;
    for (const [pid, p] of this.peers) if (p.player === entry.id && pid !== from) this.peers.delete(pid);
    const peer: Peer = { id: from, player: entry.id, live: false, ackFrame: 0, ackAt: this.now(), rtt: 50, resyncing: false, lastResync: -Infinity };
    let token = this.tokens.get(entry.id);
    if (!token) this.tokens.set(entry.id, (token = randomPassword()));
    this.peers.set(from, peer);
    // Names in notices come from the simulation (deterministic): tell every simulation the name.
    this.sequencer.submit({ player: 0, seq: 0, name: 'core.setPlayer', payload: { id: entry.id, name: entry.name } });
    const snapshot = await this.takeSnapshot();
    if (this.peers.get(from) !== peer) return;
    this.transport.send(from, {
      t: 'welcome',
      playerId: entry.id,
      token,
      roster: this.roster,
      options: this.options,
      snapshot: this.toNet(snapshot),
      frame: snapshot.extra.frame,
      inputDelay: this.sequencer.inputDelay,
      ping: hello.ping,
    });
    // Frames sent between the snapshot and now follow, then the live stream.
    for (const f of this.framesAfter(snapshot.extra.frame)) this.transport.send(from, { t: 'frame', frame: f });
    peer.live = true;
    peer.ackFrame = snapshot.extra.frame;
    peer.ackAt = this.now();
    this.transport.send(from, { t: 'ping', at: this.now() });
    this.broadcastRoster();
    this.emit({ type: 'notice', text: `${entry.name} joined`, kind: 'good' });
  }

  private toNet(s: FollowerSnapshot): NetSnapshot {
    return { tick: s.tick, save: s.save, extra: s.extra };
  }

  private peerLeft(id: PeerId): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    if ([...this.peers.values()].some((p) => p.player === peer.player)) return;
    const entry = this.roster.find((r) => r.id === peer.player);
    if (entry) {
      entry.online = false;
      this.votes.delete(entry.id);
      this.emit({ type: 'notice', text: `${entry.name} left`, kind: 'info' });
    }
    this.updateInputDelay();
    this.broadcastRoster();
  }

  private guestIntent(peer: Peer, intent: Intent): void {
    const entry = this.roster.find((r) => r.id === peer.player);
    const name = String(intent?.name ?? '');
    const seq = Number(intent?.seq);
    if (!entry || !name || !Number.isFinite(seq)) return;
    // Only commands that every simulation runs at a tick: never a host command (new game, load)
    // or a local one (they would replace or change the city outside the rules).
    if (commandNet(name) !== 'replicated') {
      this.transport.send(peer.id, { t: 'rejected', seq, error: 'Only the host can do that' });
      return;
    }
    if (JSON.stringify(intent.payload ?? null).length > PAYLOAD_MAX) {
      this.transport.send(peer.id, { t: 'rejected', seq, error: 'That command is too large' });
      return;
    }
    if (name === SPEED_COMMAND && this.options.speed === 'vote' && entry.role !== 'viewer') {
      this.vote(entry.id, Number((intent.payload as { speed?: unknown } | null)?.speed));
      this.transport.send(peer.id, { t: 'rejected', seq, error: 'Your vote for the speed was counted' });
      return;
    }
    const why = refusal(entry.role, name, this.options);
    if (why) {
      this.transport.send(peer.id, { t: 'rejected', seq, error: why });
      return;
    }
    this.sequencer.submit({ player: entry.id, seq, name, payload: intent.payload });
  }

  private checkHash(peer: Peer, tick: number, hash: string): void {
    const own = this.hashes.get(tick);
    if (!own) {
      // The guest got to this month before the host's own simulation: check when the host does.
      if (tick > (this.hashOrder.at(-1) ?? -1)) {
        const list = this.pendingChecks.get(tick) ?? [];
        if (list.length < MAX_PLAYERS) list.push({ peer, hash });
        this.pendingChecks.set(tick, list);
        while (this.pendingChecks.size > 64) this.pendingChecks.delete(this.pendingChecks.keys().next().value!);
      }
      return;
    }
    if (peer.resyncing || digestOf(own) === hash) return;
    if (this.now() - peer.lastResync < RESYNC_MIN_MS) return;
    const entry = this.roster.find((r) => r.id === peer.player);
    console.warn(`Desync with ${entry?.name ?? peer.player} at tick ${tick}: resyncing (the guest logs which parts differed)`);
    this.emit({ type: 'desync', player: peer.player, tick });
    void this.resync(peer, 'desync', { tick, slices: own });
  }

  private async resync(peer: Peer, reason: 'desync' | 'load' | 'behind', check?: { tick: number; slices: Record<string, string> }): Promise<void> {
    peer.resyncing = true;
    peer.lastResync = this.now();
    const snapshot = await this.takeSnapshot();
    if (this.peers.get(peer.id) !== peer) return;
    this.transport.send(peer.id, { t: 'resync', reason, snapshot: this.toNet(snapshot), frame: snapshot.extra.frame, ...(check ? { check } : {}) });
    for (const f of this.framesAfter(snapshot.extra.frame)) this.transport.send(peer.id, { t: 'frame', frame: f });
    peer.ackFrame = snapshot.extra.frame;
    peer.ackAt = this.now();
    peer.resyncing = false;
  }

  private async resyncAll(live: Peer[]): Promise<void> {
    if (live.length === 0) return;
    const snapshot = await this.takeSnapshot();
    for (const p of live) {
      if (this.peers.get(p.id) !== p) continue;
      this.transport.send(p.id, { t: 'resync', reason: 'load', snapshot: this.toNet(snapshot), frame: snapshot.extra.frame });
      for (const f of this.framesAfter(snapshot.extra.frame)) this.transport.send(p.id, { t: 'frame', frame: f });
      p.ackFrame = snapshot.extra.frame;
      p.ackAt = this.now();
      p.resyncing = false;
    }
  }

  /** A guest far behind gets a snapshot instead of minutes of catching up; the host never waits. */
  private checkSlowGuests(): void {
    const now = this.now();
    for (const p of this.peers.values()) {
      if (!p.live || p.resyncing) continue;
      const pending = this.history.find((h) => h.frame.seq > p.ackFrame);
      if (pending && now - pending.at > BEHIND_MS && now - p.ackAt < BEHIND_MS) void this.resync(p, 'behind');
      else if (now - p.ackAt > BEHIND_MS * 2) {
        // Silent for a minute: drop the guest, and tell it (it will try to rejoin).
        this.transport.send(p.id, { t: 'bye' });
        this.peerLeft(p.id);
      }
    }
  }

  private updateInputDelay(): void {
    let rtt = 0;
    for (const p of this.peers.values()) if (p.live) rtt = Math.max(rtt, p.rtt);
    const tps = SPEEDS[this.sequencer.currentSpeed]?.ticksPerSecond ?? 0;
    this.sequencer.inputDelay = rtt > 0 ? inputDelayFor(rtt, tps) : 0;
  }

  // ------------------------------------------------------------ room

  private broadcastRoster(): void {
    this.transport.send('all', { t: 'roster', roster: this.roster, options: this.options });
    this.emit({ type: 'roster', roster: this.roster, options: this.options });
  }

  /** Changes a guest's role (host only). */
  setRole(player: number, role: Exclude<Role, 'host'>): void {
    const entry = this.roster.find((r) => r.id === player);
    if (!entry || entry.id === 0) return;
    entry.role = role;
    this.broadcastRoster();
  }

  setOptions(options: Partial<RoomOptions>): void {
    this.options = { ...this.options, ...options };
    this.votes.clear();
    this.broadcastRoster();
  }

  /** Speed votes (room option `vote`): the speed most online players want wins, ties keep the current. */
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
        this.emit({ type: 'notice', text: `The players voted for ${SPEEDS[s]?.name ?? 'a new speed'}`, kind: 'info' });
        return;
      }
    }
  }

  /** The host's own speed choice when speed is decided by vote: counts as a vote. */
  voteSpeed(speed: number): void {
    this.vote(0, speed);
  }

  chat(text: string): void {
    const t = text.slice(0, CHAT_MAX).trim();
    if (t) this.chatFrom(0, t);
  }

  private chatFrom(player: number, text: string): void {
    const at = Date.now();
    this.transport.send('all', { t: 'chat', player, text, at });
    this.emit({ type: 'chat', player, text, at });
  }

  cursor(tile: number, tool: string | null): void {
    this.relayCursor(0, tile, tool, null);
  }

  private relayCursor(player: number, tile: number, tool: string | null, from: PeerId | null): void {
    const t = Number.isFinite(tile) ? Math.floor(tile) : -1;
    const msg: NetMessage = { t: 'cursor', player, tile: t, tool: typeof tool === 'string' ? tool.slice(0, 40) : null };
    for (const p of this.peers.values()) if (p.live && p.id !== from) this.transport.send(p.id, msg, { lossy: true });
    if (player !== 0) this.emit({ type: 'cursor', player, tile: t, tool: msg.tool });
  }

  /** Number of guests currently following (tests, status badge). */
  get guests(): number {
    return [...this.peers.values()].filter((p) => p.live).length;
  }
}

// ---------------------------------------------------------------- guest

export interface GuestOptions {
  name: string;
  /** Build id sent in the hello (tests of the version check); default this build's. */
  build?: string;
  /** Player id from an earlier visit to this room (reconnect, step 3.4). */
  playerId?: number;
  /** Rejoin token from the earlier visit. */
  token?: string;
  /** Called with the id and token the host gave us, to remember them for a reconnect. */
  remember?(playerId: number, token: string): void;
  now?: () => number;
}

export class GuestSession extends Emitter implements MultiplayerSession {
  player = 0;
  /** The city is the host's: no autosave over this player's own slot. */
  readonly autosave = false;
  private token: string | undefined;
  private lastRejoin = 0;
  role: Role = 'builder';
  status: SessionStatus = 'connecting';
  roster: RosterEntry[] = [];
  options: RoomOptions = { ...DEFAULT_ROOM_OPTIONS };
  protected client: ClientPort | null = null;
  protected host: PeerId | null = null;
  protected lastFrame = 0;
  private stopTimer: (() => void) | null = null;
  private ownHashes = new Map<number, Record<string, string>>();
  protected readonly now: () => number;
  private helloSent = new Set<PeerId>();
  /** Replicated commands sent before the welcome wait here. */
  private early: Array<{ id: number; name: string; payload: unknown }> = [];

  constructor(
    protected readonly transport: Transport,
    protected readonly opts: GuestOptions,
  ) {
    super();
    this.now = opts.now ?? (() => performance.now());
    this.token = opts.token;
    transport.onMessage = (from, msg) => this.receive(from, msg);
    transport.onPeerJoin = (peer) => this.sayHello(peer);
    transport.onPeerLeave = (peer) => {
      if (peer === this.host) this.hostLost();
    };
  }

  get transportKind(): string {
    return this.transport.kind;
  }

  attach(client: ClientPort): void {
    this.client = client;
  }

  start(): void {
    if (this.stopTimer) return;
    const timer = setInterval(() => this.heartbeat(), ACK_MS);
    this.stopTimer = () => clearInterval(timer);
  }

  close(): void {
    this.stopTimer?.();
    this.stopTimer = null;
  }

  leave(): void {
    if (this.host) this.transport.send(this.host, { t: 'bye' });
    this.close();
    this.transport.close();
  }

  protected sayHello(peer: PeerId): void {
    if (this.status === 'joined' || this.status === 'refused' || this.helloSent.has(peer)) return;
    this.helloSent.add(peer);
    this.sendHello(peer);
  }

  private sendHello(peer: PeerId): void {
    const rejoin = this.status === 'lost' ? { playerId: this.player, token: this.token } : { playerId: this.opts.playerId, token: this.token };
    this.transport.send(peer, { t: 'hello', name: this.opts.name, protocol: PROTOCOL_VERSION, build: this.opts.build ?? BUILD_ID, ...rejoin, ping: this.now() });
  }

  submit(id: number, name: string, payload: unknown): void {
    if (this.role === 'viewer') {
      this.client?.resolve(id, fail('Viewers cannot change the city'));
      return;
    }
    if (this.status !== 'joined' || !this.host) {
      if (this.status === 'connecting' && this.early.length < 32) this.early.push({ id, name, payload });
      else this.client?.resolve(id, fail('Not connected to the host'));
      return;
    }
    this.transport.send(this.host, { t: 'intent', intent: { player: this.player, seq: id, name, payload } });
  }

  runHost(id: number, _name?: string, _payload?: unknown): void {
    this.client?.resolve(id, fail('Only the host can replace the city'));
  }

  onState(_state?: SimState): void {
    // Guests do not pace: they follow the host's frames.
  }

  onResult(_id?: number, _result?: CommandResult<unknown>): void {
    // Nothing to do: results come from this player's own simulation.
  }

  /** Every month start: a short digest to the host (a divergence is found within a month). */
  onWorker(msg: ToClient): void {
    if (msg.t !== 'hashAt') return;
    this.ownHashes.set(msg.tick, msg.slices);
    if (this.ownHashes.size > GUEST_HASHES_KEPT) this.ownHashes.delete(this.ownHashes.keys().next().value!);
    this.reportHash(msg.tick, digestOf(msg.slices));
  }

  /** Sends one month's digest to the host (a relay session batches them). */
  protected reportHash(tick: number, hash: string): void {
    if (this.host && this.status === 'joined') this.transport.send(this.host, { t: 'hash', tick, hash });
  }

  private heartbeat(): void {
    // Lost the host (it dropped us, or left and came back): keep asking to rejoin as the same player.
    if (this.status === 'lost' && this.host && this.now() - this.lastRejoin >= REJOIN_MS) {
      this.lastRejoin = this.now();
      this.sendHello(this.host);
      return;
    }
    if (this.status !== 'joined' || !this.host || !this.client) return;
    // Frames the simulation has finished (not just received): a slow worker shows as behind.
    const state = this.client.state();
    this.transport.send(this.host, { t: 'ack', frame: state.doneFrame, tick: state.tick });
    this.transport.send(this.host, { t: 'ping', at: this.now() });
  }

  protected receive(from: PeerId, msg: NetMessage): void {
    if (msg.t === 'welcome') {
      if (this.status === 'joined' || this.status === 'refused') return;
      if (this.status === 'lost' && from !== this.host) return;
      this.host = from;
      this.joinWith(msg);
      return;
    }
    if (msg.t === 'refuse') {
      if (this.status === 'joined') return;
      this.status = 'refused';
      this.emit({ type: 'status', status: 'refused', detail: msg.reason });
      return;
    }
    if (from !== this.host) return;
    switch (msg.t) {
      case 'frame':
        if (msg.frame.seq <= this.lastFrame) return;
        // The transport is ordered, so a gap means lost frames: the next hash check resyncs us.
        if (msg.frame.seq !== this.lastFrame + 1) console.warn(`Frames ${this.lastFrame + 1}–${msg.frame.seq - 1} from the host are missing`);
        this.lastFrame = msg.frame.seq;
        this.client?.post(msg.frame);
        break;
      case 'resync': {
        // Log which parts of the city differed (step 3.2), before the snapshot replaces them.
        let slices: string[] = [];
        if (msg.check) {
          const own = this.ownHashes.get(msg.check.tick);
          const theirs = msg.check.slices;
          if (own) slices = [...new Set([...Object.keys(own), ...Object.keys(theirs)])].filter((k) => own[k] !== theirs[k]).sort();
          console.warn(`Out of step with the host at tick ${msg.check.tick}${slices.length ? `: ${slices.join(', ')}` : ''}; resynced`);
        }
        this.client?.post({ t: 'loadSnapshot', snapshot: msg.snapshot as FollowerSnapshot, reason: 'resync' });
        this.lastFrame = msg.frame;
        this.emit({ type: 'resynced', reason: msg.reason, tick: msg.snapshot.tick, slices });
        break;
      }
      case 'rejected':
        this.client?.resolve(msg.seq, fail(msg.error));
        break;
      case 'roster':
        this.setRoster(msg.roster, msg.options);
        break;
      case 'chat':
        this.emit({ type: 'chat', player: msg.player, text: String(msg.text).slice(0, CHAT_MAX), at: msg.at });
        break;
      case 'cursor':
        this.emit({ type: 'cursor', player: msg.player, tile: msg.tile, tool: msg.tool });
        break;
      case 'ping':
        this.transport.send(from, { t: 'pong', at: msg.at });
        break;
      case 'bye':
        this.hostLost();
        break;
      default:
        break;
    }
  }

  protected joinWith(w: Extract<NetMessage, { t: 'welcome' }>): void {
    this.player = w.playerId;
    this.token = w.token;
    this.opts.remember?.(w.playerId, w.token);
    this.client?.post({ t: 'net', player: w.playerId, hashes: true });
    this.loadWelcome(w);
    this.lastFrame = w.frame;
    this.status = 'joined';
    this.setRoster(w.roster, w.options);
    this.emit({ type: 'status', status: 'joined' });
    const early = this.early;
    this.early = [];
    for (const e of early) this.submit(e.id, e.name, e.payload);
  }

  /** Replaces this simulation with the welcome's snapshot (a relay room's creator already has it). */
  protected loadWelcome(w: Extract<NetMessage, { t: 'welcome' }>): void {
    this.client?.post({ t: 'loadSnapshot', snapshot: w.snapshot as FollowerSnapshot, reason: 'join' });
  }

  private setRoster(roster: RosterEntry[], options: RoomOptions): void {
    this.roster = roster;
    this.options = options;
    this.role = roster.find((r) => r.id === this.player)?.role ?? this.role;
    this.emit({ type: 'roster', roster, options });
  }

  protected hostLost(detail = 'The host has left the game'): void {
    if (this.status === 'lost' || this.status === 'refused') return;
    this.status = 'lost';
    this.emit({ type: 'status', status: 'lost', detail });
  }

  /** Asks the host for a speed (the host decides, a vote counts, or anyone may: room option). */
  chat(text: string): void {
    const t = text.slice(0, CHAT_MAX).trim();
    if (t && this.host) this.transport.send(this.host, { t: 'chat', player: this.player, text: t, at: Date.now() });
  }

  cursor(tile: number, tool: string | null): void {
    if (this.host && this.status === 'joined') this.transport.send(this.host, { t: 'cursor', player: this.player, tile, tool }, { lossy: true });
  }
}
