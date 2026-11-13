/** Simulation part of the recreation slice: park structures and the amenity score. SPEC 17. */
import { S_BURNING, S_CONSTRUCTING, S_DISABLED, type Structure } from '@core/grid';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { PopulationQ } from '@features/population/contracts';
import { amenityPoints, amenityScore, RECREATION_STRUCTURES } from '../config';
import { RECREATION_DEFS, RecreationQ } from '../contracts';
import { recreationSerializer } from '../persistence';

const working = (s: Structure): boolean => (s.state & (S_DISABLED | S_CONSTRUCTING | S_BURNING)) === 0;

/** Registers the simulation part of the recreation slice. */
export function registerSim(sim: SimCore): void {
  sim.structures.define(RECREATION_STRUCTURES);
  let amenity = 0;

  const residents = (): number => {
    const pop = sim.queries.tryGet(PopulationQ);
    if (pop) return pop.total();
    let total = 0;
    for (const s of sim.structures.all()) total += s.pop;
    return total;
  };
  /** Σ def.meta.amenity over every working structure, whichever slice owns it. */
  const points = (): number => {
    let total = 0;
    for (const s of sim.structures.all()) {
      const p = amenityPoints(sim.structures.defs.get(s.key));
      if (p > 0 && working(s)) total += p;
    }
    return total;
  };
  const has = (key: string): boolean => sim.structures.ofKey(key).some(working);

  sim.events.on(CoreEvents.Reset, () => {
    amenity = 0;
  });

  sim.queries.provide(RecreationQ, {
    amenity: () => amenity,
    hasStadium: () => has(RECREATION_DEFS.stadium),
    hasZoo: () => has(RECREATION_DEFS.zoo),
  });

  sim.systems.add({
    id: 'recreation.amenity',
    phase: Phase.Growth,
    order: 2,
    every: 'month',
    run: () => {
      amenity = amenityScore(points(), residents());
    },
  });

  sim.persistence.register(
    recreationSerializer(
      () => ({ amenity }),
      (data) => {
        amenity = data.amenity;
      },
    ),
  );

  sim.inspect.add((i, rows) => {
    const s = sim.structures.at(i);
    const def = s ? sim.structures.defs.get(s.key) : undefined;
    if (!s || !def || def.owner !== 'recreation') return;
    rows.push({ group: 'Recreation', label: 'Amenity', value: `${amenityPoints(def).toLocaleString('en-US')} points` });
    if (def.landValue) rows.push({ group: 'Recreation', label: 'Land value', value: `+${def.landValue} within ${def.landValueRadius ?? 0} tiles` });
    rows.push({ group: 'Recreation', label: 'City amenity', value: `${Math.round(amenity * 100)}%` });
    if (!working(s)) rows.push({ group: 'Recreation', label: 'Note', value: 'Closed' });
  });
}
