/**
 * SimHost: drives a SimCore from messages and ships incremental diffs (dirty layer cells,
 * structure changes, read models, forwarded events). The same host runs inside the Web
 * Worker and in-process (tests, fallback).
 *
 * The host is a **follower** (docs/MULTIPLAYER_PLAN.md, phase 1): it never paces itself by
 * the wall clock. A sequencer (`core/net`) sends frames: "run every tick up to `upTo`, and
 * apply these commands at their ticks". In single player the sequencer is a loopback in the
 * main thread; in multiplayer every player's host follows the same frames, so every
 * simulation computes the same city.
 *
 * Rules that keep followers identical:
 *  - a command runs when the clock shows its tick, before the next tick;
 *  - while the game is paused (speed 0, or the city not founded) the host applies queued
 *    commands at once, oldest tick first. Every follower stops at the same tick (a pause is
 *    itself a command or happens inside a tick), so they all apply them at that tick;
 *  - a new game or a load drops queued commands and resets the frame limit to the new clock.
 */
import { fail, ok, type CommandResult } from '../bus/commands';
import { allocLayer } from '../grid/layers';
import { CoreCommands, CoreEvents, CoreModels } from '../sim/contracts';
import type { SimCore, VolatileState } from '../sim/simCore';
import { SPEEDS } from '../tick/clock';
import type { DiffMsg, FollowerSnapshot, FrameCmd, LayerPatch, SimState, SnapshotMsg, ToClient, ToSim } from './protocol';

export type PostFn = (msg: ToClient, transfer: Transferable[]) => void;

/** Longest stretch of ticks run before the host yields to read new messages. */
const SLICE_MS = 11;
const SLICE_TICKS = 96;
const FLUSH_INTERVAL_MS = 66;
const RECENT_KEPT = 64;

export class SimHost {
  speed = 0;
  /** Player id whose frame command results this host reports (0 in single player). */
  player = 0;
  private upTo = 0;
  private frameSeq = 0;
  private late = 0;
  /** Commands waiting for their tick, ordered by tick, then by arrival. */
  private queue: FrameCmd[] = [];
  private results: Array<{ id: number; result: CommandResult<unknown> }> = [];
  /** The latest applied commands of every player (see FollowerSnapshot.recent). */
  private recent: Array<{ player: number; seq: number; result: CommandResult<unknown> }> = [];
  private lastFlush = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private trailing: ReturnType<typeof setTimeout> | null = null;
  private pendingEvents: Array<[string, unknown]> = [];
  private snapshotReason: SnapshotMsg['reason'] | null = null;
  private stopped = false;
  private perfTicks = 0;
  private perfMs = 0;
  private perfSince = -1;
  private speedCmds = 0;
  /** Frames received but not finished, oldest first (seq and limit). */
  private unfinished: Array<{ seq: number; upTo: number }> = [];
  private doneFrame = 0;
  private tickMs = 0.5;
  private pumping = false;
  private again = false;
  /** While a snapshot loads, the old queue is replaced, not failed. */
  private loading = false;
  private heartbeat: ReturnType<typeof setTimeout> | null = null;
  /** Multiplayer: post per-slice hashes at month starts. */
  private hashes = false;
  private hashDue = false;

  constructor(
    readonly sim: SimCore,
    private readonly post: PostFn,
    private readonly now: () => number = () => performance.now(),
  ) {
    sim.events.tap((def, payload) => {
      if (def.client) this.pendingEvents.push([def.name, payload]);
    });
    sim.events.on(CoreEvents.Rebuild, ({ reason }) => {
      if (reason === 'undo') return;
      this.snapshotReason = reason;
      // The city was replaced: commands sequenced for the old one never run.
      if (!this.loading) this.dropQueue('The city was replaced before this command ran');
      this.upTo = sim.clock.tick;
      // Frames of the old city are over.
      this.unfinished = [];
      this.doneFrame = this.frameSeq;
    });
    sim.events.on(CoreEvents.MonthStarted, () => {
      if (this.hashes) this.hashDue = true;
    });
    sim.commands.handle(CoreCommands.SetSpeed, ({ speed }) => {
      this.speed = Math.max(0, Math.min(SPEEDS.length - 1, Math.floor(speed)));
      return ok();
    });
  }

  /** Handles one message from the client or the session. */
  receive(msg: ToSim): void {
    if (msg.t === 'hello') {
      if (msg.player !== undefined) this.player = msg.player;
      if (msg.hashes !== undefined) this.hashes = msg.hashes;
      this.snapshotReason = 'init';
      this.flush(true);
      return;
    }
    if (msg.t === 'net') {
      this.player = msg.player;
      this.hashes = msg.hashes;
      return;
    }
    if (msg.t === 'snapshotReq') {
      this.post({ t: 'netSnapshot', id: msg.id, snapshot: this.snapshot() }, []);
      return;
    }
    if (msg.t === 'loadSnapshot') {
      this.loadSnapshot(msg.snapshot, msg.reason);
      return;
    }
    if (msg.t === 'frame') {
      this.frameSeq = msg.seq;
      this.unfinished.push({ seq: msg.seq, upTo: msg.upTo });
      if (msg.upTo > this.upTo) this.upTo = msg.upTo;
      for (const c of msg.cmds) this.enqueue(c);
      this.pump();
      return;
    }
    // Local and host commands run at once, outside the frame stream.
    const result = this.sim.commands.executeByName(msg.name, msg.payload, 'player', this.player);
    this.flush(true);
    this.post({ t: 'result', id: msg.id, result }, []);
  }

  /** True while ticks may run: a speed above zero and a founded city. */
  get running(): boolean {
    return this.speed > 0 && this.sim.city.founded;
  }

  private enqueue(c: FrameCmd): void {
    const q = this.queue;
    let k = q.length;
    while (k > 0 && q[k - 1]!.tick > c.tick) k--;
    q.splice(k, 0, c);
  }

  private dropQueue(reason: string): void {
    for (const c of this.queue) if (c.player === this.player) this.results.push({ id: c.seq, result: fail(reason) });
    this.queue = [];
  }

  /** Applies the next command if it is due (or the game is paused). Returns false when none is. */
  private applyNext(): boolean {
    const c = this.queue[0];
    if (!c) return false;
    const tick = this.sim.clock.tick;
    if (c.tick > tick && this.running) return false;
    this.queue.shift();
    if (c.tick < tick) {
      this.late++;
      console.warn(`Command ${c.name} of player ${c.player} arrived ${tick - c.tick} ticks late`);
    }
    this.sim.logCommand(c.name, c.payload, c.player);
    if (c.name === CoreCommands.SetSpeed.name) this.speedCmds++;
    const result = this.sim.commands.executeByName(c.name, c.payload, 'player', c.player);
    if (c.player === this.player) this.results.push({ id: c.seq, result });
    this.recent.push({ player: c.player, seq: c.seq, result });
    if (this.recent.length > RECENT_KEPT) this.recent.shift();
    this.reportHash();
    return true;
  }

  /** Posts the per-slice hashes when a month started since the last report (multiplayer). */
  private reportHash(): void {
    if (!this.hashDue) return;
    this.hashDue = false;
    this.post({ t: 'hashAt', tick: this.sim.clock.tick, slices: this.sim.hashBySlice() }, []);
  }

  /** Everything another follower needs to continue from exactly this point. */
  snapshot(): FollowerSnapshot {
    return {
      tick: this.sim.clock.tick,
      save: this.sim.save(),
      extra: {
        speed: this.speed,
        upTo: this.upTo,
        frame: this.frameSeq,
        queue: structuredClone(this.queue),
        volatile: this.sim.saveVolatile(),
        recent: structuredClone(this.recent),
        speedCmds: this.speedCmds,
      },
    };
  }

  /** Replaces this simulation with another follower's snapshot (join, resync). */
  loadSnapshot(snap: FollowerSnapshot, reason: 'join' | 'resync' = 'resync'): void {
    const oldOwn = this.queue.filter((c) => c.player === this.player).map((c) => c.seq);
    this.loading = true;
    try {
      this.sim.load(snap.save);
    } catch (err) {
      console.error('Could not load the session snapshot', err);
      return;
    } finally {
      this.loading = false;
    }
    // The load dropped the old queue (CoreEvents.Rebuild); the snapshot's own queue replaces it.
    this.sim.loadVolatile(snap.extra.volatile as VolatileState);
    this.speed = snap.extra.speed;
    this.upTo = snap.extra.upTo;
    this.frameSeq = snap.extra.frame;
    this.doneFrame = snap.extra.frame;
    this.unfinished = [];
    this.queue = structuredClone(snap.extra.queue);
    this.recent = structuredClone(snap.extra.recent ?? []);
    this.speedCmds = snap.extra.speedCmds ?? 0;
    // Our commands that were waiting and are neither in the snapshot's queue nor done in it never run.
    const carried = new Set(this.queue.filter((c) => c.player === this.player).map((c) => c.seq));
    const done = new Set(this.recent.filter((r) => r.player === this.player).map((r) => r.seq));
    for (const seq of oldOwn) {
      if (!carried.has(seq) && !(reason === 'resync' && done.has(seq))) this.results.push({ id: seq, result: fail('The game was resynchronised before this command ran') });
    }
    // Our own commands that the snapshot already contains: report how they went. (Not on a join:
    // a player who rejoins has a new page whose command numbers start again.)
    if (reason === 'resync') for (const r of this.recent) if (r.player === this.player) this.results.push({ id: r.seq, result: r.result });
    this.hashDue = false;
    // A join shows a new city (camera to the centre); a resync keeps the player's view.
    this.snapshotReason = reason === 'join' ? 'load' : 'sync';
    this.flush(true);
    this.pump();
  }

  /** Runs due commands and ticks up to the frame limit, in slices so new messages get read. */
  private pump(): void {
    if (this.timer !== null || this.stopped) return;
    // An in-process session can answer a flush with a frame: never run two pumps at once.
    if (this.pumping) {
      this.again = true;
      return;
    }
    this.pumping = true;
    try {
      this.pumpOnce();
    } finally {
      this.pumping = false;
    }
    if (this.again) {
      this.again = false;
      if (this.timer === null && !this.stopped) this.timer = setTimeout(() => this.resume(), 0);
    }
  }

  private pumpOnce(): void {
    const t0 = this.now();
    let ran = 0;
    let applied = 0;
    let more = false;
    for (;;) {
      if (this.applyNext()) {
        applied++;
        continue;
      }
      if (!this.running || this.sim.clock.tick >= this.upTo) break;
      if (ran >= SLICE_TICKS || this.now() - t0 >= SLICE_MS) {
        more = true;
        break;
      }
      this.sim.tick();
      ran++;
      this.reportHash();
    }
    if (ran > 0) this.measure(t0, ran);
    this.updateDone();
    this.flush(applied > 0 || this.results.length > 0);
    if (more && this.timer === null) this.timer = setTimeout(() => this.resume(), 0);
    // Waiting for the sequencer while the game runs: report again soon. The session paces on
    // these reports too, so the game keeps its speed when the main thread's timers are throttled
    // (a background tab).
    if (!more && this.running && this.sim.clock.tick >= this.upTo && this.heartbeat === null && !this.stopped) {
      this.heartbeat = setTimeout(() => {
        this.heartbeat = null;
        if (this.running && this.sim.clock.tick >= this.upTo) this.flush(true);
      }, 16);
    }
  }

  private resume(): void {
    this.timer = null;
    this.pump();
  }

  private measure(t0: number, ran: number): void {
    const after = this.now();
    if (ran >= 8) this.tickMs = this.tickMs * 0.7 + ((after - t0) / ran) * 0.3;
    if (this.perfSince < 0) this.perfSince = t0;
    this.perfTicks += ran;
    this.perfMs += after - t0;
    if (after - this.perfSince >= 1000) {
      this.sim.models.set(CoreModels.Perf, {
        tickMs: this.perfMs / Math.max(1, this.perfTicks),
        ticksPerSecond: (this.perfTicks * 1000) / (after - this.perfSince),
      });
      this.perfTicks = 0;
      this.perfMs = 0;
      this.perfSince = after;
    }
  }

  /** Moves `doneFrame` past every frame whose ticks have run and whose commands are applied. */
  private updateDone(): void {
    const oldest = this.queue.length > 0 ? Math.min(...this.queue.map((c) => c.tick)) : Infinity;
    const idle = !this.running && this.queue.length === 0;
    while (this.unfinished.length > 0) {
      const f = this.unfinished[0]!;
      if (!idle && (this.sim.clock.tick < f.upTo || oldest <= f.upTo)) break;
      this.doneFrame = f.seq;
      this.unfinished.shift();
    }
  }

  /** Kept for the worker entry; the host has no timers of its own until frames arrive. */
  start(): void {
    this.stopped = false;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) clearTimeout(this.timer);
    if (this.trailing !== null) clearTimeout(this.trailing);
    if (this.heartbeat !== null) clearTimeout(this.heartbeat);
    this.timer = null;
    this.trailing = null;
    this.heartbeat = null;
  }

  /** Runs ticks synchronously and flushes (tests). The frame limit follows the clock. */
  advance(ticks: number): void {
    this.sim.run(ticks);
    if (this.sim.clock.tick > this.upTo) this.upTo = this.sim.clock.tick;
    this.flush(true);
  }

  state(): SimState {
    const sim = this.sim;
    return {
      tick: sim.clock.tick,
      year: sim.clock.year,
      month: sim.clock.month,
      speed: this.speed,
      founded: sim.city.founded,
      name: sim.city.name,
      funds: sim.treasury.funds,
      size: sim.world.size,
      seaLevel: sim.world.seaLevel,
      difficulty: sim.city.difficulty,
      seed: sim.city.seed,
      frame: this.frameSeq,
      doneFrame: this.doneFrame,
      upTo: this.upTo,
      late: this.late,
      speedCmds: this.speedCmds,
      tickMs: this.tickMs,
    };
  }

  /**
   * Sends pending changes, then the results of the commands that caused them (so a command's
   * promise resolves after the client mirror shows its effect). Unforced flushes are rate
   * limited; a skipped one is sent at the end of the interval, so the last state always arrives.
   */
  flush(force: boolean): void {
    const now = this.now();
    if (!force && now - this.lastFlush < FLUSH_INTERVAL_MS) {
      if (this.trailing === null && !this.stopped) {
        this.trailing = setTimeout(() => {
          this.trailing = null;
          this.flush(true);
        }, FLUSH_INTERVAL_MS - (now - this.lastFlush));
      }
      return;
    }
    if (this.trailing !== null) {
      clearTimeout(this.trailing);
      this.trailing = null;
    }
    this.lastFlush = now;
    this.send();
    const results = this.results;
    this.results = [];
    for (const r of results) this.post({ t: 'result', id: r.id, result: r.result }, []);
  }

  private send(): void {
    const sim = this.sim;
    const transfer: Transferable[] = [];
    if (this.snapshotReason) {
      const reason = this.snapshotReason;
      this.snapshotReason = null;
      const layers: LayerPatch[] = [];
      for (const layer of sim.world.layers.values()) {
        if (!layer.spec.sync) continue;
        layer.takeDirty();
        const copy = layer.data.slice();
        transfer.push(copy.buffer as ArrayBuffer);
        layers.push({ id: layer.id, all: copy });
      }
      sim.structures.takeDirty();
      const structures = [...sim.structures.all()].map((s) => ({ ...s }));
      const events = this.pendingEvents;
      this.pendingEvents = [];
      this.post({ t: 'snapshot', reason, state: this.state(), layers, structures, models: sim.models.all() }, transfer);
      if (events.length) {
        this.post({ t: 'diff', state: this.state(), layers: [], structures: null, models: [], events }, []);
      }
      return;
    }
    const layers: LayerPatch[] = [];
    for (const layer of sim.world.layers.values()) {
      const dirty = layer.takeDirty();
      if (dirty === null) continue;
      if (dirty === 'all') {
        const copy = layer.data.slice();
        transfer.push(copy.buffer as ArrayBuffer);
        layers.push({ id: layer.id, all: copy });
      } else {
        const idx = Uint32Array.from(dirty);
        const val = allocLayer(layer.spec.type, dirty.length);
        const data = layer.data;
        for (let k = 0; k < dirty.length; k++) val[k] = data[dirty[k]!] ?? 0;
        transfer.push(idx.buffer as ArrayBuffer, val.buffer as ArrayBuffer);
        layers.push({ id: layer.id, idx, val });
      }
    }
    const msg: DiffMsg = {
      t: 'diff',
      state: this.state(),
      layers,
      structures: sim.structures.takeDirty(),
      models: sim.models.takeDirty(),
      events: this.pendingEvents,
    };
    this.pendingEvents = [];
    this.post(msg, transfer);
  }
}
