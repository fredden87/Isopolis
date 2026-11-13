/** Builds the demo city (SPEC 29) by letting the scripted mayor run on a fixed seed. */
import { CoreCommands, type SimCore } from '@core/sim';
import { TICKS_PER_MONTH } from '@core/tick';
import { DisastersCommands } from '@features/disasters/contracts';
import { PopulationQ } from '@features/population/contracts';
import { DEMO } from '../config';
import { Mayor, planOnDryLand, prepareSite } from './mayor';

export interface DemoResult {
  population: number;
  months: number;
  log: string[];
}

/** Replaces the current city with the demo city. Deterministic for the fixed seed in DEMO. */
export function buildDemoCity(sim: SimCore): DemoResult {
  sim.newGame({
    size: DEMO.size,
    seed: DEMO.seed,
    name: DEMO.name,
    startYear: DEMO.startYear,
    difficulty: 0,
    terrain: { ...DEMO.terrain },
  });
  const plan = planOnDryLand(sim, DEMO.blocks);
  prepareSite(sim, plan);
  sim.found();
  // The mayor builds in peace; random disasters are switched back on when the city is ready.
  sim.commands.execute(DisastersCommands.SetEnabled, { kind: 'all', on: false });
  const mayor = new Mayor(sim, plan, { showcase: true });
  mayor.start();
  const population = (): number => sim.queries.tryGet(PopulationQ)?.total() ?? 0;
  let months = 0;
  const done = (): boolean => DEMO.projects.every((id) => mayor.completedProjects.has(id));
  while (months < DEMO.maxYears * 12 && (population() < DEMO.targetPopulation || !done())) {
    sim.run(TICKS_PER_MONTH);
    mayor.month();
    months++;
  }
  sim.commands.execute(DisastersCommands.SetEnabled, { kind: 'all', on: true });
  sim.commands.execute(CoreCommands.SetSpeed, { speed: 0 });
  return { population: population(), months, log: mayor.log };
}
