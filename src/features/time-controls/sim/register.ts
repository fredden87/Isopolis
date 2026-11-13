/** Simulation part of the time-controls slice (SPEC 5). */
import { CoreCommands, CoreEvents, type SimCore } from '@core/sim';

/** SPEC 5: founding a city starts the clock at speed 2 (Jog). */
export const FOUNDING_SPEED = 2;

/**
 * Registers the simulation part of the time-controls slice. Speed changes are handled by the
 * simulation host (CoreCommands.SetSpeed); this slice starts the clock when the city is founded,
 * whichever way the founding happened (New City dialog, `?autostart`, tests).
 */
export function registerSim(sim: SimCore): void {
  sim.events.on(CoreEvents.Founded, () => {
    if (sim.commands.has(CoreCommands.SetSpeed.name)) sim.commands.execute(CoreCommands.SetSpeed, { speed: FOUNDING_SPEED });
  });
}
