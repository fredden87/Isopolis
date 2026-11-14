import { SURFACE_NONE, SURFACE_RUBBLE } from '@core/grid';
import { CoreEvents, dist, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { CrimeQ } from '@features/crime/contracts';
import { DisastersQ } from '@features/disasters/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { SERVICE_DEFS, ServicesQ } from '@features/services/contracts';
import { TransportQ } from '@features/transport/contracts';
import { LAND_VALUE_LAYER, LandValueQ } from '../contracts';
import {
  BASE,
  CENTRE_RADIUS_BASE,
  CENTRE_RADIUS_PER_SQRT_POP,
  CRIME_WEIGHT,
  POLLUTION_WEIGHT,
  SERVICE_WEIGHT,
  TRAFFIC_WEIGHT,
  TREE_RADIUS,
  landValueLabel,
} from '../config';
import {
  blurInto,
  boxSum,
  centreTerm,
  chebyshevDistance,
  heightTerm,
  stampFalloff,
  summedArea,
  treeTerm,
  waterTerm,
} from './compute';

/** Registers the simulation part of the land-value slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  const layer = world.addLayer<Uint8Array>({ id: LAND_VALUE_LAYER, type: 'u8', sync: 'demand' });
  let average = 0;
  let raw = new Float32Array(0);
  let stamps = new Float32Array(0);
  let waterDist = new Uint8Array(0);
  let sat = new Float64Array(0);
  let treeSat = new Float64Array(0);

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
    if (raw.length !== n) {
      raw = new Float32Array(n);
      stamps = new Float32Array(n);
      waterDist = new Uint8Array(n);
      sat = new Float64Array((size + 1) * (size + 1));
      treeSat = new Float64Array((size + 1) * (size + 1));
    } else stamps.fill(0);

    // Structures: land value stamps and the population centroid.
    let popSum = 0;
    let cx = 0;
    let cy = 0;
    for (const s of sim.structures.all()) {
      const def = sim.structures.defs.get(s.key);
      if (def?.landValue && def.landValueRadius) {
        stampFalloff(stamps, size, s.x, s.y, s.w, s.h, def.landValue, def.landValueRadius);
      }
      if (s.pop > 0 && s.key !== SERVICE_DEFS.prison) {
        popSum += s.pop;
        cx += s.pop * (s.x + s.w / 2);
        cy += s.pop * (s.y + s.h / 2);
      }
    }
    if (popSum > 0) {
      cx /= popSum;
      cy /= popSum;
    }
    const centreRadius =
      popSum > 0 ? Math.min(size / 2, CENTRE_RADIUS_BASE + Math.sqrt(popSum) * CENTRE_RADIUS_PER_SQRT_POP) : 0;

    chebyshevDistance(size, (i) => world.isWater(i), waterDist);
    summedArea(world.trees.data, size, treeSat);

    const q = sim.queries;
    const pollution = q.tryGet(PollutionQ);
    const crime = q.tryGet(CrimeQ);
    const transport = q.tryGet(TransportQ);
    const services = q.tryGet(ServicesQ);
    const budget = q.tryGet(BudgetQ);
    const disasters = q.tryGet(DisastersQ);
    const sea = world.seaLevel;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        let v =
          BASE +
          heightTerm(world.tileMinH(i) - sea) +
          waterTerm(waterDist[i]!) +
          treeTerm(boxSum(treeSat, size, x, y, TREE_RADIUS)) +
          stamps[i]!;
        if (services) {
          const cov =
            services.coverage('police', i) +
            services.coverage('fire', i) +
            services.coverage('education', i) +
            services.coverage('health', i);
          v += (SERVICE_WEIGHT * cov) / 4;
        }
        if (pollution) v -= POLLUTION_WEIGHT * pollution.at(i);
        if (crime) v -= CRIME_WEIGHT * crime.at(i);
        if (transport) v -= TRAFFIC_WEIGHT * transport.trafficAt(i);
        if (popSum > 0) v += centreTerm(dist(x + 0.5 - cx, y + 0.5 - cy), centreRadius);
        raw[i] = v;
      }
    }
    blurInto(
      raw,
      sat,
      size,
      budget ? budget.modifier('landValue') : 1,
      disasters ? (i) => disasters.radiationAt(i) > 0 : () => false,
      layer.data,
    );
    layer.touchAll();
    refreshAverage();
  };

  sim.systems.add({ id: 'landValue.map', phase: Phase.Environment, order: 2, every: 'month', run: compute });

  sim.queries.provide(LandValueQ, {
    at: (i) => layer.data[i] ?? 0,
    average: () => average,
  });

  sim.inspect.add((i, rows) => {
    if (world.isWater(i)) return;
    const v = layer.data[i] ?? 0;
    rows.push({ group: 'Environment', label: 'Land value', value: `${v} · ${landValueLabel(v)}` });
  }, 42);
}
