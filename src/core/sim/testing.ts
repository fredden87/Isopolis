/**
 * Test helper: a SimCore with a flat, founded world and no slices registered.
 * Slice tests call their own registerSim(sim) and provide fakes for the queries of
 * the slices they depend on (`sim.queries.provide(PowerQ, {...})`).
 */
import { SimCore } from './simCore';

export interface TestSimOptions {
  size?: number;
  seed?: number;
  funds?: number;
  startYear?: number;
  /** Height level of the flat land (default 4). */
  height?: number;
  /** Leave the city unfounded (terrain-edit mode). */
  unfounded?: boolean;
  /** Called after the core is created and before the new game starts: register slices here. */
  register?: (sim: SimCore) => void;
}

export function createTestSim(opts: TestSimOptions = {}): SimCore {
  const sim = new SimCore();
  opts.register?.(sim);
  sim.newGame({
    size: opts.size ?? 64,
    seed: opts.seed ?? 12345,
    name: 'Testville',
    startYear: opts.startYear ?? 2000,
    difficulty: 1,
    terrain: { flat: true, flatHeight: opts.height ?? 4 },
  });
  // Without a terrain slice the map is all zeros: make it flat dry land.
  if (!sim.world.heights.data.some((h) => h !== 0)) {
    sim.world.heights.data.fill(opts.height ?? 4);
    sim.world.heights.touchAll();
    sim.world.seaLevel = 2;
  }
  if (!opts.unfounded) sim.found();
  if (opts.funds !== undefined) sim.treasury.reset(opts.funds);
  return sim;
}

/** Runs whole months. */
export function runMonths(sim: SimCore, months: number): void {
  sim.run(months * 24);
}
