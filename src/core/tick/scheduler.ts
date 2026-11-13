/**
 * Deterministic system scheduler. Every simulation system declares its phase,
 * its order inside the phase and how often it runs (SPEC.md section 3).
 */
import { TICKS_PER_MONTH, TICKS_PER_YEAR } from './clock';

export const Phase = {
  Terrain: 0,
  Transport: 1,
  Power: 2,
  Water: 3,
  Services: 4,
  Environment: 5,
  Demand: 6,
  Growth: 7,
  Population: 8,
  Budget: 9,
  Disasters: 10,
  Events: 11,
} as const;
export type PhaseId = (typeof Phase)[keyof typeof Phase];

export interface SystemDef {
  /** Unique id, e.g. `power.flow`. */
  id: string;
  phase: PhaseId;
  /** Order inside the phase (default 0); ties break by id. */
  order?: number;
  /** Run every N ticks, or at the first tick of each month / year. */
  every: number | 'month' | 'year';
  /** Tick offset for numeric intervals, to spread expensive scans. */
  offset?: number;
  run: () => void;
}

interface Entry {
  def: SystemDef;
  interval: number;
  offset: number;
  ms: number;
  runs: number;
}

export class Scheduler {
  private entries: Entry[] = [];
  private sorted = true;
  /** When true, per-system wall time is measured (soak / perf panel). */
  profile = false;

  add(def: SystemDef): void {
    if (this.entries.some((e) => e.def.id === def.id)) throw new Error(`System ${def.id} is already registered`);
    const interval = def.every === 'month' ? TICKS_PER_MONTH : def.every === 'year' ? TICKS_PER_YEAR : def.every;
    if (!(interval >= 1)) throw new Error(`System ${def.id}: invalid interval`);
    this.entries.push({ def, interval, offset: def.offset ?? 0, ms: 0, runs: 0 });
    this.sorted = false;
  }

  /** Runs every system that is due at `tick`, in phase/order/id order. */
  private sort(): void {
    if (this.sorted) return;
    this.entries.sort(
      (a, b) =>
        a.def.phase - b.def.phase ||
        (a.def.order ?? 0) - (b.def.order ?? 0) ||
        (a.def.id < b.def.id ? -1 : a.def.id > b.def.id ? 1 : 0),
    );
    this.sorted = true;
  }

  run(tick: number): void {
    this.sort();
    for (const e of this.entries) {
      if ((tick + e.interval - (e.offset % e.interval)) % e.interval !== 0) continue;
      if (this.profile) {
        const t0 = performance.now();
        e.def.run();
        e.ms += performance.now() - t0;
        e.runs++;
      } else {
        e.def.run();
      }
    }
  }

  /** Execution order, for documentation and tests. */
  order(): string[] {
    this.sort();
    return this.entries.map((e) => e.def.id);
  }

  stats(): Array<{ id: string; ms: number; runs: number }> {
    return this.entries.map((e) => ({ id: e.def.id, ms: e.ms, runs: e.runs }));
  }
}
