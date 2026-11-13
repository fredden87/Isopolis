/** Simulation part of the rewards slice: milestone buildings granted by population. SPEC 25. */
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { PopulationQ } from '@features/population/contracts';
import { REWARD_STRUCTURES, rewardLock, thresholdOf, type RewardStatus } from '../config';
import { RewardsModels, type RewardRow } from '../contracts';
import { rewardsSerializer } from '../persistence';

/** Registers the simulation part of the rewards slice. */
export function registerSim(sim: SimCore): void {
  sim.structures.define(REWARD_STRUCTURES);
  const granted = new Set<string>();

  const statusOf = (key: string): RewardStatus => {
    if (!granted.has(key)) return 'locked';
    return sim.structures.ofKey(key).length > 0 ? 'built' : 'granted';
  };

  /** Applies the locks and republishes the rows. */
  const refresh = (): void => {
    const rows: RewardRow[] = [];
    for (const def of REWARD_STRUCTURES) {
      const status = statusOf(def.key);
      sim.structures.setLock(def.key, rewardLock(def, status));
      rows.push({ key: def.key, name: def.name, threshold: thresholdOf(def), status });
    }
    sim.models.set(RewardsModels.Rows, rows);
  };
  refresh();

  const residents = (): number => {
    const pop = sim.queries.tryGet(PopulationQ);
    if (pop) return pop.total();
    let total = 0;
    for (const s of sim.structures.all()) total += s.pop;
    return total;
  };

  sim.events.on(CoreEvents.Reset, () => {
    granted.clear();
    refresh();
  });
  sim.events.on(CoreEvents.Rebuild, refresh);
  sim.events.on(CoreEvents.StructureAdded, ({ id }) => {
    if (sim.structures.get(id)?.key.startsWith('rewards.')) refresh();
  });
  sim.events.on(CoreEvents.StructureRemoved, ({ structure }) => {
    if (structure.key.startsWith('rewards.')) refresh();
  });

  sim.systems.add({
    id: 'rewards.grant',
    phase: Phase.Events,
    order: 0,
    every: 'month',
    run: () => {
      const total = residents();
      let changed = false;
      for (const def of REWARD_STRUCTURES) {
        if (granted.has(def.key) || total < thresholdOf(def)) continue;
        granted.add(def.key);
        changed = true;
        sim.notify({
          text: `The city has reached ${thresholdOf(def).toLocaleString('en-US')} residents! The ${def.name} is yours to place for free (Landmarks).`,
          kind: 'good',
        });
      }
      if (changed) refresh();
    },
  });

  sim.persistence.register(
    rewardsSerializer(
      () => ({ granted: [...granted] }),
      (data) => {
        granted.clear();
        for (const k of data.granted) granted.add(k);
      },
    ),
  );

  sim.inspect.add((i, rows) => {
    const s = sim.structures.at(i);
    const def = s ? sim.structures.defs.get(s.key) : undefined;
    if (!def || def.owner !== 'rewards') return;
    rows.push({ group: 'Landmark', label: 'Milestone', value: `${thresholdOf(def).toLocaleString('en-US')} residents` });
    if (def.landValue) rows.push({ group: 'Landmark', label: 'Land value', value: `+${def.landValue} within ${def.landValueRadius ?? 0} tiles` });
    if (def.crime) rows.push({ group: 'Landmark', label: 'Crime', value: `${def.crime} within ${def.crimeRadius ?? 0} tiles` });
    const amenity = def.meta?.['amenity'];
    if (amenity) rows.push({ group: 'Landmark', label: 'Amenity', value: `${amenity.toLocaleString('en-US')} points` });
  });
}
