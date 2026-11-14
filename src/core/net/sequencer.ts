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
}

/** What the pacing follower reports (a subset of SimState). */
export interface FollowerReport {
  tick: number;
  speed: number;
  founded: boolean;
  frame: number;
}

/** Most ticks issued per pump at the fixed speeds (as the old worker loop: catch up, but not forever). */
const MAX_TICKS_PER_PUMP = 6;
/** At Warp, how many seconds of ticks the frame limit runs ahead of the pacing follower. */
const WARP_LEAD_MIN_S = 0.25;
const WARP_LEAD_MAX_S = 2;
const WARP_LEAD_MIN_TICKS = 96;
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
  private speedFrame = 0;
  private held = false;
  private backlog: Intent[] = [];
  private acc = 0;
  private lastPump = -1;
  private interval = 16;
  private rate = 0;
  private rateTick = 0;
  private rateTime = -1;

  constructor(private opts: SequencerOptions) {}

  /** Sends future frames elsewhere (a single-player game becomes a hosted one). */
  retarget(emit: (frame: FrameMsg) => void): void {
    this.opts = { ...this.opts, emit };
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
    const tick = this.upTo + (this.running ? this.inputDelay : 0);
    const cmd: FrameCmd = { tick, player: intent.player, seq: intent.seq, name: intent.name, payload: intent.payload };
    if (intent.name === CoreCommands.SetSpeed.name) {
      const raw = Number((intent.payload as { speed?: unknown } | null)?.speed);
      const speed = Number.isFinite(raw) ? Math.max(0, Math.min(SPEEDS.length - 1, Math.floor(raw))) : 0;
      this.speed = speed;
      this.acc = 0;
      this.speedFrame = this.seq + 1;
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
    if (r.frame >= this.speedFrame) {
      this.speed = r.speed;
      this.founded = r.founded;
    } else {
      this.founded = r.founded;
    }
    const now = this.opts.now();
    if (this.rateTime < 0 || r.tick < this.rateTick) {
      this.rateTime = now;
      this.rateTick = r.tick;
    } else if (now - this.rateTime >= 500) {
      const measured = ((r.tick - this.rateTick) * 1000) / (now - this.rateTime);
      this.rate = this.rate > 0 ? this.rate * 0.5 + measured * 0.5 : measured;
      this.rateTime = now;
      this.rateTick = r.tick;
    }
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
      // Warp: keep the follower busy for a few pump intervals, so a busy main thread never starves it.
      const leadS = Math.max(WARP_LEAD_MIN_S, Math.min(WARP_LEAD_MAX_S, (3 * this.interval) / 1000));
      const lead = Math.max(WARP_LEAD_MIN_TICKS, Math.ceil(this.rate * leadS));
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
    this.upTo = r.tick;
    this.follower = r.tick;
    this.speed = r.speed;
    this.founded = r.founded;
    this.speedFrame = 0;
    this.acc = 0;
    this.rateTime = -1;
    this.held = false;
    const backlog = this.backlog;
    this.backlog = [];
    for (const intent of backlog) this.submit(intent);
  }

  private send(cmds: FrameCmd[]): void {
    this.seq++;
    this.opts.emit({ t: 'frame', seq: this.seq, upTo: this.upTo, cmds });
  }
}
