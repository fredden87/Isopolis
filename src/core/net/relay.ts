/**
 * Playing through a self-hosted relay (docs/MULTIPLAYER_PLAN.md phase 4). The relay
 * (`server/`) runs the sequencer but never the simulation, and speaks the host's messages, so a
 * player in a relay room is a GuestSession whose host is the relay. This session adds what a
 * relay needs from its players:
 *
 *  - room access (step 4.5): the password from the invite link never leaves the browser. The
 *    client derives `key = SHA-256(password)` and the verifier `keyHash = SHA-256(key)`; the
 *    room's creator registers the verifier, and every player answers the relay's challenge with
 *    `HMAC-SHA256(keyHash, nonce)`;
 *  - the clock (step 4.3): the relay has no timers, so one player (the first online) paces the
 *    room. Its session runs a local Sequencer purely as a pacer: it reports its own simulation's
 *    state to it, and turns the frames the pacer would emit into `tick` requests to the relay;
 *  - snapshots (step 4.2): the clock answers the relay's snapshot requests from its own
 *    simulation (joins, resyncs, the yearly snapshot that outlives every player), and sends every
 *    month's hash, the reference the others are checked against;
 *  - host commands: the host-role player replaces the city (new game, load) by holding the
 *    relay, running the command in its own simulation and uploading the new city.
 */
import { fail, type CommandResult } from '../bus/commands';
import type { FollowerSnapshot, SimState, ToClient } from '../worker/protocol';
import { GuestSession, digestOf, type GuestOptions } from './multiplayer';
import type { NetMessage, NetSnapshot, Role, RoomOptions } from './protocol';
import { snapshotReport } from './rules';
import { Sequencer, type FollowerReport } from './sequencer';
import type { ClientPort, LoopbackSession } from './session';
import type { PeerId, Transport } from './transport';

/**
 * Month digests go to the relay in batches: at Warp a small city passes hundreds of months a
 * second, which as single messages would trip the relay's rate limit.
 */
const HASH_BATCH_MS = 200;
const HASH_BATCH_MAX = 24;
/** The clock adds its per-slice hashes (for the resynced player's log) only to batches this small. */
const SLICES_BATCH_MAX = 4;
/** A pacer whose requests the relay has not followed for this long starts again from the real limit. */
const PACER_STALE_MS = 1000;

// ---------------------------------------------------------------- room access

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('This page cannot use the relay: it needs https (or localhost) for WebCrypto');
  return s;
}

async function sha256(text: string): Promise<string> {
  return hex(await subtle().digest('SHA-256', new TextEncoder().encode(text)));
}

/** The room key: SHA-256 of the invite password, hex. Stays in the browser. */
export function roomKey(password: string): Promise<string> {
  return sha256(password);
}

/** The verifier the relay stores for a room: SHA-256 of the room key, hex. */
export function roomVerifier(key: string): Promise<string> {
  return sha256(key);
}

/** The answer to a relay challenge: HMAC-SHA256 of the nonce, keyed with the verifier, hex. */
export async function roomMac(verifier: string, nonce: string): Promise<string> {
  const k = await subtle().importKey('raw', new TextEncoder().encode(verifier), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', k, new TextEncoder().encode(nonce)));
}

// ---------------------------------------------------------------- session

export interface RelayOptions extends GuestOptions {
  room: string;
  password: string;
  /**
   * Creating the room: the single-player session whose city becomes the room's first snapshot.
   * Its sequencer stops; the relay's takes over.
   */
  create?: LoopbackSession;
}

interface HostCommand {
  id: number;
  name: string;
  payload: unknown;
  /** The relay's last frame before it stopped stamping (null until it answers). */
  frame: number | null;
  ran: boolean;
}

export class RelaySession extends GuestSession {
  private pacer: Sequencer | null = null;
  private pacerTimer: ReturnType<typeof setInterval> | null = null;
  private pumping = false;
  /** When the clock last asked the relay for ticks. */
  private requestedAt = 0;
  private lastSent = '';
  private hashBatch: Array<{ tick: number; hash: string; slices?: Record<string, string> }> = [];
  private hashTimer: ReturnType<typeof setInterval> | null = null;
  private authed = false;
  private verifier: Promise<string>;
  private snapshotWaiters = new Map<number, (s: FollowerSnapshot) => void>();
  private nextSnapshot = 1;
  private hostCommand: HostCommand | null = null;
  /** The frame of the snapshot this session uploaded when creating the room. */
  private createdFrame: number | null = null;
  private attached: Promise<void>;
  private markAttached: () => void = () => undefined;

  constructor(
    transport: Transport,
    private readonly relay: RelayOptions,
  ) {
    super(transport, relay);
    this.attached = new Promise((resolve) => (this.markAttached = resolve));
    this.verifier = roomKey(relay.password).then(roomVerifier);
    // Errors surface when the challenge is answered; never leave the promise unhandled.
    this.verifier.catch(() => undefined);
    if (relay.create) {
      relay.create.sequencer.hold();
      relay.create.close();
    }
    transport.onPeerLeave = () => this.hostLost('Lost the connection to the relay server');
  }

  /** True while this player paces the room. */
  get isClock(): boolean {
    return this.pacer !== null;
  }

  override attach(client: ClientPort): void {
    super.attach(client);
    this.markAttached();
  }

  override start(): void {
    super.start();
    if (this.hashTimer === null) this.hashTimer = setInterval(() => this.flushHashes(), HASH_BATCH_MS);
  }

  override close(): void {
    this.stopClock();
    if (this.hashTimer !== null) clearInterval(this.hashTimer);
    this.hashTimer = null;
    super.close();
  }

  // ------------------------------------------------------------ handshake

  protected override sayHello(peer: PeerId): void {
    // The hello waits for the challenge to be answered (see `answer`).
    if (this.authed) super.sayHello(peer);
  }

  private async answer(from: PeerId, nonce: string): Promise<void> {
    let verifier: string;
    let mac: string;
    try {
      verifier = await this.verifier;
      mac = await roomMac(verifier, nonce);
    } catch (err) {
      this.refused(err instanceof Error ? err.message : String(err));
      return;
    }
    if (this.relay.create) {
      await this.attached;
      const first = await this.ownSnapshot();
      this.createdFrame = first.extra.frame;
      this.transport.send(from, { t: 'create', room: this.relay.room, keyHash: verifier });
      this.transport.send(from, { t: 'auth', room: this.relay.room, mac });
      this.transport.send(from, { t: 'snapshot', id: 0, snapshot: toNet(first) });
    } else {
      this.transport.send(from, { t: 'auth', room: this.relay.room, mac });
    }
    this.authed = true;
    this.sayHello(from);
  }

  private refused(detail: string): void {
    this.status = 'refused';
    this.emit({ type: 'status', status: 'refused', detail });
  }

  protected override loadWelcome(w: Extract<NetMessage, { t: 'welcome' }>): void {
    // The room's creator is already running the city it uploaded.
    if (this.createdFrame !== null && w.frame === this.createdFrame && w.playerId === 0) return;
    super.loadWelcome(w);
  }

  // ------------------------------------------------------------ messages

  protected override receive(from: PeerId, msg: NetMessage): void {
    switch (msg.t) {
      case 'challenge':
        if (!this.authed) void this.answer(from, String(msg.nonce));
        return;
      case 'clock':
        if (from === this.host) {
          if (msg.on) this.startClock();
          else this.stopClock();
        }
        return;
      case 'snapshotReq':
        if (from === this.host) void this.ownSnapshot().then((s) => this.transport.send(from, { t: 'snapshot', id: msg.id, snapshot: toNet(s) }));
        return;
      case 'held':
        if (from === this.host && this.hostCommand && this.hostCommand.frame === null) {
          this.hostCommand.frame = msg.frame;
          this.maybeRunHostCommand();
        }
        return;
    }
    super.receive(from, msg);
    if (!this.pacer) return;
    if (msg.t === 'frame' && from === this.host) this.pacer.observe(msg.frame.upTo);
    // A new city or a resync: pace from the snapshot's state, not from the old limit.
    if (msg.t === 'resync' && from === this.host) this.pacer.reset(snapshotReport(msg.snapshot));
  }

  override onWorker(msg: ToClient): void {
    if (msg.t === 'netSnapshot') {
      const fn = this.snapshotWaiters.get(msg.id);
      this.snapshotWaiters.delete(msg.id);
      fn?.(msg.snapshot);
      return;
    }
    if (msg.t === 'hashAt' && this.pacer) {
      // The clock's digests are the reference the others are checked against.
      this.hashBatch.push({ tick: msg.tick, hash: digestOf(msg.slices), slices: msg.slices });
      if (this.hashBatch.length >= HASH_BATCH_MAX) this.flushHashes();
      return;
    }
    super.onWorker(msg);
  }

  protected override reportHash(tick: number, hash: string): void {
    this.hashBatch.push({ tick, hash });
    if (this.hashBatch.length >= HASH_BATCH_MAX) this.flushHashes();
  }

  override onState(state: SimState): void {
    this.maybeRunHostCommand();
    if (!this.pacer || this.status !== 'joined') return;
    this.pacer.report(state);
    if (this.pacer.running) this.pump();
    this.sendState(state, false);
  }

  override onResult(id: number, result: CommandResult<unknown>): void {
    const cmd = this.hostCommand;
    if (!cmd || id !== cmd.id || !cmd.ran) return;
    this.hostCommand = null;
    if (!this.host) return;
    const host = this.host;
    if (!result.ok) {
      this.transport.send(host, { t: 'release' });
      return;
    }
    // The simulation flushed the new city before this result: upload it from a fresh snapshot.
    void this.ownSnapshot().then((s) => {
      this.pacer?.reset(snapshotReport(toNet(s)));
      this.transport.send(host, { t: 'replace', snapshot: toNet(s) });
    });
  }

  // ------------------------------------------------------------ host commands

  override runHost(id: number, name: string, payload: unknown): void {
    if (this.role !== 'host' || this.status !== 'joined' || !this.host) {
      super.runHost(id);
      return;
    }
    if (this.hostCommand) {
      this.client?.resolve(id, fail('The city is already being replaced'));
      return;
    }
    this.hostCommand = { id, name, payload, frame: null, ran: false };
    this.transport.send(this.host, { t: 'hold' });
  }

  /** Runs the host command once this simulation has every frame the relay sent before holding. */
  private maybeRunHostCommand(): void {
    const cmd = this.hostCommand;
    if (!cmd || cmd.ran || cmd.frame === null || !this.client) return;
    if (this.client.state().frame < cmd.frame) return;
    cmd.ran = true;
    this.client.post({ t: 'cmd', id: cmd.id, name: cmd.name, payload: cmd.payload });
  }

  /** Room options (host role only; the relay checks). */
  setOptions(options: Partial<RoomOptions>): void {
    if (this.host) this.transport.send(this.host, { t: 'options', options });
  }

  /** Changes a player's role (host role only; the relay checks). */
  setRole(player: number, role: Exclude<Role, 'host'>): void {
    if (this.host) this.transport.send(this.host, { t: 'role', player, role });
  }

  // ------------------------------------------------------------ clock

  private startClock(): void {
    if (!this.client) return;
    if (!this.pacer) {
      // The pacer never reaches a simulation: what it would emit becomes a tick request.
      this.pacer = new Sequencer({ emit: (frame) => this.requestTicks(frame.upTo), now: this.now });
      this.pacerTimer = setInterval(() => this.clockTick(), 16);
    }
    this.pacer.reset(reportOf(this.client.state()));
    this.lastSent = '';
    this.sendState(this.client.state(), true);
  }

  private stopClock(): void {
    if (this.pacerTimer !== null) clearInterval(this.pacerTimer);
    this.pacerTimer = null;
    this.pacer = null;
    this.flushHashes();
  }

  private clockTick(): void {
    if (!this.pacer || !this.client || this.status !== 'joined') return;
    const state = this.client.state();
    // Requests the relay did not follow (it was holding, or a request was lost): start again
    // from the limit the simulation really has.
    if (this.pacer.limit > state.upTo && this.now() - this.requestedAt > PACER_STALE_MS) this.pacer.reset(reportOf(state));
    this.pump();
  }

  private pump(): void {
    if (this.pumping || !this.pacer) return;
    this.pumping = true;
    try {
      this.pacer.pump();
    } finally {
      this.pumping = false;
    }
  }

  private requestTicks(upTo: number): void {
    if (!this.host || !this.client) return;
    this.requestedAt = this.now();
    this.transport.send(this.host, { t: 'tick', upTo, state: clockState(this.client.state()) });
  }

  /** Tells the relay about speed and founding changes even while no ticks are requested (a pause). */
  private sendState(state: SimState, force: boolean): void {
    if (!this.host) return;
    const key = `${state.speed}:${state.founded}:${state.speedCmds}`;
    if (!force && key === this.lastSent) return;
    this.lastSent = key;
    this.transport.send(this.host, { t: 'tick', upTo: state.upTo, state: clockState(state) });
  }

  private flushHashes(): void {
    const batch = this.hashBatch;
    this.hashBatch = [];
    if (!batch.length || !this.host || this.status !== 'joined') return;
    const reports = batch.length > SLICES_BATCH_MAX ? batch.map((r) => ({ tick: r.tick, hash: r.hash })) : batch;
    this.transport.send(this.host, { t: 'hashes', reports });
  }

  // ------------------------------------------------------------ snapshots

  /** A snapshot of this player's own simulation, taken between frames. */
  private ownSnapshot(): Promise<FollowerSnapshot> {
    return new Promise((resolve) => {
      const id = this.nextSnapshot++;
      this.snapshotWaiters.set(id, resolve);
      this.client?.post({ t: 'snapshotReq', id });
    });
  }
}

function toNet(s: FollowerSnapshot): NetSnapshot {
  return { tick: s.tick, save: s.save, extra: s.extra };
}

function reportOf(s: SimState): FollowerReport {
  return { tick: s.tick, speed: s.speed, founded: s.founded, frame: s.frame, upTo: s.upTo, speedCmds: s.speedCmds, tickMs: s.tickMs };
}

function clockState(s: SimState): { tick: number; speed: number; founded: boolean; frame: number; upTo: number; speedCmds: number } {
  return { tick: s.tick, speed: s.speed, founded: s.founded, frame: s.frame, upTo: s.upTo, speedCmds: s.speedCmds };
}
