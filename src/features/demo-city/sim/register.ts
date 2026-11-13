import { ok } from '@core/bus';
import type { SimCore } from '@core/sim';
import { DemoCommands } from '../contracts';
import { buildDemoCity } from './build';

/** Registers the simulation part of the demo-city slice. */
export function registerSim(sim: SimCore): void {
  sim.commands.handle(DemoCommands.Load, () => {
    const result = buildDemoCity(sim);
    return ok({ population: result.population });
  });
}
