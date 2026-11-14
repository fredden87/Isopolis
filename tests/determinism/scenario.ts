/**
 * The cross-browser determinism scenario (docs/MULTIPLAYER_PLAN.md step 0.6): a generated map
 * with hills, coast, a river and lakes, the scripted mayor building it for 50 years and random
 * disasters on. `recordScenario` runs it in Node and returns the mayor's command log and the
 * state hash at every year start; the end-to-end test replays the log in Chromium, Firefox and
 * WebKit through the real worker and compares the hashes.
 */
import type { LoggedCommand } from '@core/bus';
import type { NewGameOptions, SimCore } from '@core/sim';
import { createSim } from '@core/worker';
import { Mayor, planOnDryLand, prepareSite } from '@features/demo-city/sim/mayor';
import { SIM_SLICES } from '../../src/app/simSlices';

export const SCENARIO_YEARS = 50;
export const SCENARIO_NEW_GAME: Partial<NewGameOptions> = {
  size: 64,
  seed: 4242,
  name: 'Lockstep',
  startYear: 1990,
  difficulty: 0,
  terrain: { hills: 0.25, water: 0.35, trees: 0.4, coast: true, river: true },
};

/** Disasters forced at the start of these years, so that every moving disaster's maths runs. */
const FORCED: ReadonlyArray<readonly [number, string]> = [
  [6, 'tornado'],
  [9, 'cyclone'],
  [12, 'mossback'],
  [15, 'earthquake'],
  [18, 'flood'],
  [21, 'fire'],
  [30, 'tornado'],
  [36, 'mossback'],
];

export interface ScenarioGolden {
  newGame: Partial<NewGameOptions>;
  years: number;
  /** Player commands with the tick they ran at (before that tick's simulation step). */
  log: LoggedCommand[];
  /** Hash at tick 288 · k for k = 0..years, taken before the commands of that tick. */
  hashes: string[];
}

export function recordScenario(years = SCENARIO_YEARS): ScenarioGolden & { sim: SimCore; forced: string[] } {
  const sim = createSim(SIM_SLICES);
  const forced: string[] = [];
  const log: LoggedCommand[] = [];
  // Only the commands the scripted player issues are logged (top level, outside the ticks);
  // commands that slices issue to each other while handling them are replayed by the handlers.
  let recording = false;
  let depth = 0;
  const original = sim.commands.executeByName.bind(sim.commands);
  sim.commands.executeByName = (name, payload, source) => {
    if (recording && depth === 0) log.push({ tick: sim.clock.tick, name, payload: structuredClone(payload) });
    depth++;
    try {
      return original(name, payload, source);
    } finally {
      depth--;
    }
  };
  const asPlayer = (fn: () => void): void => {
    recording = true;
    fn();
    recording = false;
  };
  sim.newGame(SCENARIO_NEW_GAME);
  const hashes = [sim.hash()];
  const plan = planOnDryLand(sim, 6);
  asPlayer(() => prepareSite(sim, plan));
  asPlayer(() => sim.commands.executeByName('core.found', undefined, 'player'));
  const mayor = new Mayor(sim, plan);
  asPlayer(() => mayor.start());
  for (let m = 1; m <= years * 12; m++) {
    sim.run(24);
    if (m % 12 === 0) hashes.push(sim.hash());
    asPlayer(() => {
      for (const [year, kind] of FORCED) if (m === year * 12 && sim.commands.executeByName('disasters.trigger', { kind }, 'player').ok) forced.push(kind);
      mayor.month();
    });
  }
  return { sim, forced, newGame: SCENARIO_NEW_GAME, years, log, hashes };
}
