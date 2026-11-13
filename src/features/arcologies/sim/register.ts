/** Simulation part of the arcologies slice: unlocks by population and the monthly fill. SPEC 24. */
import { S_BURNING, S_CONSTRUCTING, S_DISABLED, S_NO_POWER, S_NO_WATER, type Structure } from '@core/grid';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { DemandQ } from '@features/demand/contracts';
import { PopulationQ } from '@features/population/contracts';
import { ARCOLOGY_STRUCTURES, capacityOf, drawFor, lockText, needsWater, nextPopulation, residentsNeeded } from '../config';
import { arcologiesSerializer } from '../persistence';

/** Registers the simulation part of the arcologies slice. */
export function registerSim(sim: SimCore): void {
  sim.structures.define(ARCOLOGY_STRUCTURES);
  const unlocked = new Set<string>();

  const applyLocks = (): void => {
    for (const def of ARCOLOGY_STRUCTURES) sim.structures.setLock(def.key, unlocked.has(def.key) ? null : lockText(def));
  };
  applyLocks();

  const residents = (): number => {
    const pop = sim.queries.tryGet(PopulationQ);
    if (pop) return pop.total();
    let total = 0;
    for (const s of sim.structures.all()) total += s.pop;
    return total;
  };

  const working = (s: Structure): boolean => (s.state & (S_DISABLED | S_CONSTRUCTING | S_BURNING)) === 0;

  sim.events.on(CoreEvents.Reset, () => {
    unlocked.clear();
    applyLocks();
  });

  sim.systems.add({
    id: 'arcologies.fill',
    phase: Phase.Growth,
    order: 1,
    every: 'month',
    run: () => {
      const total = residents();
      for (const def of ARCOLOGY_STRUCTURES) {
        if (unlocked.has(def.key) || total < residentsNeeded(def)) continue;
        unlocked.add(def.key);
        applyLocks();
        if (sim.clock.year >= (def.unlockYear ?? 0)) {
          sim.notify({ text: `With ${total.toLocaleString('en-US')} residents the city can now build the ${def.name} arcology (Landmarks).`, kind: 'good' });
        }
      }
      const demandR = sim.queries.tryGet(DemandQ)?.r() ?? 0;
      for (const s of sim.structures.ofOwner('arcologies')) {
        const def = sim.structures.defs.get(s.key);
        if (!def || !working(s)) continue;
        const powered = (s.state & S_NO_POWER) === 0;
        const watered = !needsWater(def) || (s.state & S_NO_WATER) === 0;
        const pop = nextPopulation(s.pop, capacityOf(def), demandR, powered, watered);
        const draw = drawFor(pop, def);
        if (pop === s.pop && draw.powerUse === s.powerUse && draw.waterUse === s.waterUse) continue;
        if (pop === capacityOf(def) && s.pop < pop) {
          sim.notify({ text: `${def.name} is full: ${pop.toLocaleString('en-US')} residents.`, kind: 'good', tile: sim.world.idx(s.x, s.y) });
        }
        s.pop = pop;
        s.powerUse = draw.powerUse;
        s.waterUse = draw.waterUse;
        sim.structures.touch(s);
      }
    },
  });

  sim.persistence.register(
    arcologiesSerializer(
      () => ({ unlocked: [...unlocked] }),
      (data) => {
        unlocked.clear();
        for (const k of data.unlocked) unlocked.add(k);
        applyLocks();
      },
    ),
  );

  sim.inspect.add((i, rows) => {
    const s = sim.structures.at(i);
    const def = s ? sim.structures.defs.get(s.key) : undefined;
    if (!s || !def || def.owner !== 'arcologies') return;
    const cap = capacityOf(def);
    rows.push({ group: 'Arcology', label: 'Residents', value: `${s.pop.toLocaleString('en-US')} of ${cap.toLocaleString('en-US')}` });
    let trend = 'Steady';
    if (!working(s)) trend = 'Closed';
    else if (s.state & S_NO_POWER) trend = 'Emptying: no power';
    else if (needsWater(def) && s.state & S_NO_WATER) trend = 'Waiting for water';
    else if (s.pop >= cap) trend = 'Full';
    else if ((sim.queries.tryGet(DemandQ)?.r() ?? 0) > 0) trend = 'Filling';
    else trend = 'Waiting for residential demand';
    rows.push({ group: 'Arcology', label: 'Trend', value: trend });
    if (!needsWater(def)) rows.push({ group: 'Arcology', label: 'Water', value: 'Makes its own' });
  });
}
