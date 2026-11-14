/** Simulation part of the disasters slice (SPEC 23). */
import { fail } from '@core/bus';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { DISASTER_KINDS, DisastersCommands, DisastersQ } from '../contracts';
import { DisasterEngine } from './engine';
import { loadState, saveState, type DisasterState } from './state';

/** Registers the simulation part of the disasters slice. Returns the engine (tests drive it directly). */
export function registerSim(sim: SimCore): DisasterEngine {
  const engine = new DisasterEngine(sim);

  sim.events.on(CoreEvents.Reset, () => engine.reset());
  sim.events.on(CoreEvents.Rebuild, () => {
    engine.rebuild();
    engine.publish();
  });
  sim.events.on(CoreEvents.StructureRemoved, ({ structure }) => engine.forget(structure.id));

  sim.commands.handle(DisastersCommands.Trigger, ({ kind, tile }) => {
    if (!(DISASTER_KINDS as readonly string[]).includes(kind)) return fail('Unknown disaster');
    const result = engine.trigger(kind, tile);
    engine.publish();
    return result;
  });
  sim.commands.handle(DisastersCommands.SetEnabled, ({ kind, on }) => engine.setEnabled(kind, on === true));
  sim.commands.handle(DisastersCommands.Dispatch, ({ unit, tile }) => engine.dispatch(unit, tile));

  sim.queries.provide(DisastersQ, {
    isBurning: (i) => (engine.fire.data[i] ?? 0) > 0,
    radiationAt: (i) => engine.radiation.data[i] ?? 0,
    activeCount: () => engine.activeCount(),
  });

  sim.systems.add({ id: 'disasters.step', phase: Phase.Disasters, order: 0, every: 2, run: () => engine.step() });
  sim.systems.add({ id: 'disasters.monthly', phase: Phase.Disasters, order: 1, every: 'month', run: () => engine.monthly() });

  sim.persistence.register<DisasterState>({
    key: 'disasters',
    // Version 2: mover headings are integer angles (256 per turn) instead of radians.
    version: 2,
    save: () => saveState(engine.state),
    migrate: (data, from) => loadState(data, from),
    load: (data) => {
      engine.state = loadState(data);
    },
  });

  sim.inspect.add((i, rows) => {
    if (i >= 0 && i < sim.world.tileCount) engine.inspect(i, rows);
  }, 60);

  return engine;
}
