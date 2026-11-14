/**
 * The sequencer (docs/MULTIPLAYER_PLAN.md step 1.4): the one place that decides on which tick
 * each player command runs, and how far every simulation may run. It owns wall-clock pacing,
 * which used to live in the worker's loop.
 *
 * Invariants that make every follower compute the same city:
 *  - followers never run past `upTo`, and every command is stamped with a tick >= `upTo`, so a
 *    command can never reach a follower after its tick has passed;
 *  - frames are delivered to every follower in the same order;
 *  - a paused follower applies queued commands at once (see SimHost), and all followers pause at
 *    the same tick, so commands sent while paused take effect at once and identically.
 *
 * The sequencer runs no simulation. It learns the game's speed and founding from reports of
 * one follower it trusts for pacing (the host's own), and from the speed commands it stamps.
 */
import { CoreCommands } from '../sim/contracts';
import { SPEEDS } from '../tick/clock';
import type { FrameCmd, FrameMsg } from '../worker/protocol';
import type { Intent } from './protocol';

export interface SequencerOptions {
  /** Delivers a frame to every follower, in order. */
  emit(frame: FrameMsg): void;
  /** Wall clock in milliseconds. */
  now(): number;
  /** An intent refused before sequencing (it could only fail and would move the limit for nothing). */
  reject?(intent: Intent, error: string): void;
}

/** What the pacing follower reports (a subset of SimState). */
export interface FollowerReport {
  tick: number;
  speed: number;
  founded: boolean;
  frame: number;
  /** The follower's frame limit. */
  upTo: number;
  /** Speed commands the follower has applied (see SimState.speedCmds). */
  speedCmds: number;
  /** The follower's milliseconds of work per tick. */
  tickMs?: number;
}

/** Most ticks issued per pump at the fixed speeds (as the old worker loop: catch up, but not forever). */
const MAX_TICKS_PER_PUMP = 6;
/** At Warp, how many seconds of ticks the frame limit runs ahead of the pacing follower. */
const WARP_LEAD_MIN_S = 0.1;
const WARP_LEAD_MAX_S = 2;
const WARP_LEAD_MIN_TICKS = 24;
/** Longest gap between pumps that is counted as elapsed game time (as the old loop: 250 ms). */
const MAX_DT_MS = 250;
/** Steps a single Step command may advance (as CoreCommands.Step). */
const MAX_STEP = 100000;

export class Sequencer {
  /** Ticks between the frame limit and a command's tick (multiplayer input delay; 0 in single player). */
  inputDelay = 0;
  private upTo = 0;
  private seq = 0;
  private speed = 0;
  private founded = false;
  private follower = 0;
  /** Speed commands stamped (the follower's report is trusted once it has applied them all). */
  private speedCmds = 0;
  /** A Found command was stamped and the follower may not have run it yet. */
  private foundPending = false;
  private held = false;
  private backlog: Intent[] = [];
  private acc = 0;
  private lastPump = -1;
  private interval = 16;
  private tickMs = 0.5;

  constructor(private opts: SequencerOptions) {}

  /** Sends future frames (and refusals) elsewhere: a single-player game becomes a hosted one. */
  retarget(emit: (frame: FrameMsg) => void, reject?: (intent: Intent, error: string) => void): void {
    this.opts = { ...this.opts, emit, reject: reject ?? this.opts.reject };
  }

  /** The frame limit: the highest tick any follower may run to. */
  get limit(): number {
    return this.upTo;
  }
  get frameSeq(): number {
    return this.seq;
  }
  get currentSpeed(): number {
    return this.speed;
  }
  /** True while the sequencer issues ticks (speed above zero and a founded city). */
  get running(): boolean {
    return this.speed > 0 && this.founded;
  }
  get isHeld(): boolean {
    return this.held;
  }

  /** Stamps an intent with its tick and sends it in a frame. Returns the stamped command. */
  submit(intent: Intent): FrameCmd | null {
    if (this.held) {
      this.backlog.push(intent);
      return null;
    }
    // Step needs a founded city. Refused here it never moves the frame limit (which every
    // follower would then run to, unpaced, once the city is founded).
    if (intent.name === CoreCommands.Step.name && !this.founded && !this.foundPending) {
      this.opts.reject?.(intent, 'Found the city first');
      return null;
    }
    const tick = this.upTo + (this.running ? this.inputDelay : 0);
    const cmd: FrameCmd = { tick, player: intent.player, seq: intent.seq, name: intent.name, payload: intent.payload };
    if (intent.name === CoreCommands.Found.name) this.foundPending = true;
    if (intent.name === CoreCommands.SetSpeed.name) {
      const raw = Number((intent.payload as { speed?: unknown } | null)?.speed);
      const speed = Number.isFinite(raw) ? Math.max(0, Math.min(SPEEDS.length - 1, Math.floor(raw))) : 0;
      this.speed = speed;
      this.acc = 0;
      this.speedCmds++;
      // A pause must be reached by every follower, so the limit covers its tick.
      if (tick > this.upTo) this.upTo = tick;
    } else if (intent.name === CoreCommands.Step.name) {
      const raw = Number((intent.payload as { ticks?: unknown } | null)?.ticks);
      const n = Number.isFinite(raw) ? Math.max(0, Math.min(MAX_STEP, Math.floor(raw))) : 0;
      // Followers jump from `tick` to `tick + n` inside the command; later commands come after.
      this.upTo = tick + n;
    }
    this.send([cmd]);
    return cmd;
  }

  /** The pacing follower's latest state. */
  report(r: FollowerReport): void {
    this.follower = r.tick;
    // A follower past the limit means the limit is stale (a city loaded or stepped outside the
    // frame stream, e.g. in tests): never stamp a command below a tick that already ran.
    if (r.tick > this.upTo) this.upTo = r.tick;
    // The reported speed is the truth (it includes pauses from inside a tick) once the follower
    // has applied every speed command stamped so far; before that it is out of date.
    if (r.speedCmds >= this.speedCmds) this.speed = r.speed;
    this.founded = r.founded;
    if (r.founded) this.foundPending = false;
    if (r.tickMs !== undefined && r.tickMs > 0) this.tickMs = r.tickMs;
  }

  /** Advances the frame limit by the elapsed wall time at the current speed. Call often (every frame). */
  pump(): void {
    const now = this.opts.now();
    const dt = this.lastPump < 0 ? 0 : Math.min(MAX_DT_MS, now - this.lastPump);
    if (this.lastPump >= 0) this.interval = this.interval * 0.8 + (now - this.lastPump) * 0.2;
    this.lastPump = now;
    if (this.held || !this.running) {
      this.acc = 0;
      return;
    }
    const tps = SPEEDS[this.speed]?.ticksPerSecond ?? 0;
    if (tps === Infinity) {
      // Warp: give the follower enough work for a few pump intervals (and longer than one report
      // interval), sized by what a tick costs it, so a busy main thread never starves it. Commands
      // at Warp take effect that much later: about 0.1 s of wall time in the normal case.
      const leadS = Math.max(WARP_LEAD_MIN_S, Math.min(WARP_LEAD_MAX_S, (3 * this.interval) / 1000));
      const lead = Math.max(WARP_LEAD_MIN_TICKS, Math.ceil((leadS * 1000) / Math.max(0.01, this.tickMs)));
      const target = this.follower + lead;
      if (target > this.upTo) {
        this.upTo = target;
        this.send([]);
      }
      return;
    }
    this.acc += (dt * tps) / 1000;
    let n = Math.floor(this.acc);
    this.acc -= n;
    if (n > MAX_TICKS_PER_PUMP) n = MAX_TICKS_PER_PUMP;
    // Never run far ahead of a follower that cannot keep up: drop the time instead (as before).
    const maxAhead = Math.max(2, Math.ceil(tps / 2));
    n = Math.min(n, this.follower + maxAhead - this.upTo);
    if (n > 0) {
      this.upTo += n;
      this.send([]);
    }
  }

  /** Stops sequencing (a host command is replacing the city); intents wait in a backlog. */
  hold(): void {
    this.held = true;
  }

  /** Restarts from a follower state after a new game or a load, then stamps the backlog. */
  reset(r: FollowerReport): void {
    // A host command that failed left the follower's limit where it was: never go below it.
    this.upTo = Math.max(r.tick, r.upTo);
    this.follower = r.tick;
    this.speed = r.speed;
    this.founded = r.founded;
    this.speedCmds = r.speedCmds;
    this.foundPending = false;
    this.acc = 0;
    this.held = false;
    const backlog = this.backlog;
    this.backlog = [];
    for (const intent of backlog) this.submit(intent);
  }

  /**
   * Ends a hold without a reset (a host command failed, or its sender left before it ran) and
   * stamps the backlog. The city was not replaced, so the limit and the speed stay as they were.
   */
  resume(): void {
    if (!this.held) return;
    this.held = false;
    const backlog = this.backlog;
    this.backlog = [];
    for (const intent of backlog) this.submit(intent);
  }

  // ------------------------------------------------------------ relay (phase 4.3)

  /**
   * Relay pacing: raises the frame limit to `upTo` (at most `maxStep` above the current limit)
   * and emits a frame. The relay runs no wall clock of its own; its clock client asks for ticks.
   * Ignored while held, and when it would not raise the limit. Returns true when a frame went out.
   */
  extendTo(upTo: number, maxStep = 20000): boolean {
    if (this.held || !Number.isFinite(upTo)) return false;
    const target = Math.min(Math.floor(upTo), this.upTo + maxStep);
    if (target <= this.upTo) return false;
    this.upTo = target;
    this.send([]);
    return true;
  }

  /**
   * A pacer (the clock client's local sequencer, which never sends frames to followers) learns
   * the relay's limit from the frames it receives. Never lowers the limit.
   */
  observe(upTo: number): void {
    if (Number.isFinite(upTo) && upTo > this.upTo) this.upTo = Math.floor(upTo);
  }

  /** Numbers future frames after `frame` (a relay that continues from a snapshot or its log). */
  continueFrom(frame: number): void {
    if (Number.isFinite(frame) && frame > this.seq) this.seq = Math.floor(frame);
  }

  private send(cmds: FrameCmd[]): void {
    this.seq++;
    this.opts.emit({ t: 'frame', seq: this.seq, upTo: this.upTo, cmds });
  }
}
