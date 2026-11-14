import { SURFACE_NONE, SURFACE_RUBBLE, S_DISABLED } from '@core/grid';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { LandValueQ } from '@features/land-value/contracts';
import { PopulationQ } from '@features/population/contracts';
import { SERVICE_DEFS, ServicesQ } from '@features/services/contracts';
import { CRIME_LAYER, CrimeQ } from '../contracts';
import { LAND_VALUE_PIVOT, crimeLabel } from '../config';
import { DENSITY_RADIUS, PRESENCE_RADIUS, boxSum, crimeAt, stampFalloff, summedArea } from './compute';

/** Registers the simulation part of the crime slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  const layer = world.addLayer<Uint8Array>({ id: CRIME_LAYER, type: 'u8', sync: 'demand' });
  let average = 0;
  let people = new Float32Array(0);
  let stamps = new Float32Array(0);
  let sat = new Float64Array(0);

  const refreshAverage = (): void => {
    const data = layer.data;
    const surface = world.surface.data;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < data.length; i++) {
      const k = surface[i] ?? 0;
      if (k === SURFACE_NONE || k === SURFACE_RUBBLE) continue;
      sum += data[i]!;
      n++;
    }
    average = n > 0 ? sum / n : 0;
  };

  sim.events.on(CoreEvents.Reset, () => {
    average = 0;
  });
  sim.events.on(CoreEvents.Rebuild, refreshAverage);

  const compute = (): void => {
    const n = world.tileCount;
    if (n === 0) return;
    const size = world.size;
    if (people.length !== n) {
      people = new Float32Array(n);
      stamps = new Float32Array(n);
      sat = new Float64Array((size + 1) * (size + 1));
    } else {
      people.fill(0);
      stamps.fill(0);
    }
    for (const s of sim.structures.all()) {
      // Prison inmates are not residents; prisons count their staff only.
      const count = (s.key === SERVICE_DEFS.prison ? 0 : s.pop) + s.jobs;
      if (count > 0) {
        const per = count / (s.w * s.h);
        for (let yy = s.y; yy < s.y + s.h; yy++) {
          for (let xx = s.x; xx < s.x + s.w; xx++) people[yy * size + xx] = people[yy * size + xx]! + per;
        }
      }
      const def = sim.structures.defs.get(s.key);
      if (def?.crime && def.crimeRadius && !(s.state & S_DISABLED)) {
        stampFalloff(stamps, size, s.x, s.y, s.w, s.h, def.crime, def.crimeRadius);
      }
    }
    summedArea(people, size, sat);
    const q = sim.queries;
    const population = q.tryGet(PopulationQ);
    const lv = q.tryGet(LandValueQ);
    const services = q.tryGet(ServicesQ);
    const budget = q.tryGet(BudgetQ);
    const unemployment = population ? population.unemployment() : 0;
    const prisonLoad = services ? services.prisonLoad() : 0;
    const modifier = budget ? budget.modifier('crime') : 1;
    const data = layer.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const presence = boxSum(sat, size, x, y, PRESENCE_RADIUS);
        if (presence < 0.5) {
          data[i] = 0;
          continue;
        }
        data[i] = crimeAt({
          nearby: boxSum(sat, size, x, y, DENSITY_RADIUS),
          presence,
          unemployment,
          landValue: lv ? lv.at(i) : LAND_VALUE_PIVOT,
          structures: stamps[i]!,
          police: services ? services.coverage('police', i) : 0,
          prisonLoad,
          modifier,
        });
      }
    }
    layer.touchAll();
    refreshAverage();
  };

  sim.systems.add({ id: 'crime.map', phase: Phase.Environment, order: 1, every: 'month', run: compute });

  sim.queries.provide(CrimeQ, {
    at: (i) => layer.data[i] ?? 0,
    average: () => average,
  });

  sim.inspect.add((i, rows) => {
    if (world.isWater(i)) return;
    const v = layer.data[i] ?? 0;
    rows.push({ group: 'Environment', label: 'Crime', value: `${v} · ${crimeLabel(v)}` });
  }, 41);
}
