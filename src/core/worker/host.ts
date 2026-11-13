/**
 * SimHost: drives a SimCore from messages. It paces ticks by the speed setting,
 * executes player commands and ships incremental diffs (dirty layer cells, structure
 * changes, read models, forwarded events). The same host runs inside the Web Worker
 * and in-process (tests, fallback).
 */
import { ok } from '../bus/commands';
import { allocLayer } from '../grid/layers';
import { CoreCommands, CoreEvents, CoreModels } from '../sim/contracts';
import type { SimCore } from '../sim/simCore';
import { SPEEDS } from '../tick/clock';
import type { DiffMsg, LayerPatch, SimState, SnapshotMsg, ToClient, ToSim } from './protocol';

export type PostFn = (msg: ToClient, transfer: Transferable[]) => void;

const WARP_SLICE_MS = 11;
const FLUSH_INTERVAL_MS = 66;

export class SimHost {
  speed = 0;
  private acc = 0;
  private last = 0;
  private lastFlush = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingEvents: Array<[string, unknown]> = [];
  private snapshotReason: SnapshotMsg['reason'] | null = null;
  private running = false;
  private perfTicks = 0;
  private perfMs = 0;
  private perfSince = 0;

  constructor(
    readonly sim: SimCore,
    private readonly post: PostFn,
    private readonly now: () => number = () => performance.now(),
  ) {
    sim.events.tap((def, payload) => {
      if (def.client) this.pendingEvents.push([def.name, payload]);
    });
    sim.events.on(CoreEvents.Rebuild, ({ reason }) => {
      if (reason !== 'undo') this.snapshotReason = reason;
    });
    sim.commands.handle(CoreCommands.SetSpeed, ({ speed }) => {
      this.speed = Math.max(0, Math.min(SPEEDS.length - 1, Math.floor(speed)));
      this.acc = 0;
      return ok();
    });
  }

  /** Handles one message from the client. */
  receive(msg: ToSim): void {
    if (msg.t === 'hello') {
      this.snapshotReason = 'init';
      this.flush(true);
      return;
    }
    this.sim.logCommand(msg.name, msg.payload);
    const result = this.sim.commands.executeByName(msg.name, msg.payload, 'player');
    const transfer: Transferable[] = [];
    this.post({ t: 'result', id: msg.id, result }, transfer);
    this.flush(true);
  }

  /** Starts the timer-driven tick loop. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = this.now();
    this.perfSince = this.last;
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(() => this.loop(), delay);
  }

  private loop(): void {
    if (!this.running) return;
    const now = this.now();
    const dt = Math.min(250, now - this.last);
    this.last = now;
    let ran = 0;
    const speed = SPEEDS[this.speed] ?? SPEEDS[0];
    if (speed.ticksPerSecond > 0 && this.sim.city.founded) {
      if (speed.ticksPerSecond === Infinity) {
        const until = now + WARP_SLICE_MS;
        const speedAtStart = this.speed;
        do {
          this.sim.tick();
          ran++;
          // A system may pause or slow the game (budget recall, disasters): stop the batch at once.
        } while (this.speed === speedAtStart && this.now() < until && ran < 96);
      } else {
        this.acc += (dt * speed.ticksPerSecond) / 1000;
        let n = Math.floor(this.acc);
        this.acc -= n;
        if (n > 6) n = 6;
        const speedAtStart = this.speed;
        for (let k = 0; k < n && this.speed === speedAtStart; k++) {
          this.sim.tick();
          ran++;
        }
      }
    }
    if (ran > 0) {
      const after = this.now();
      this.perfTicks += ran;
      this.perfMs += after - now;
      if (after - this.perfSince >= 1000) {
        this.sim.models.set(CoreModels.Perf, {
          tickMs: this.perfMs / Math.max(1, this.perfTicks),
          ticksPerSecond: (this.perfTicks * 1000) / (after - this.perfSince),
        });
        this.perfTicks = 0;
        this.perfMs = 0;
        this.perfSince = after;
      }
      this.flush(false);
    }
    this.schedule(speed.ticksPerSecond === Infinity ? 0 : 16);
  }

  /** Runs ticks synchronously and flushes (tests and the in-process connection). */
  advance(ticks: number): void {
    this.sim.run(ticks);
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
    };
  }

  /** Sends pending changes. Unforced flushes are rate limited. */
  flush(force: boolean): void {
    const now = this.now();
    if (!force && now - this.lastFlush < FLUSH_INTERVAL_MS) return;
    this.lastFlush = now;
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
