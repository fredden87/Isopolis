import { SURFACE_NONE, SURFACE_RUBBLE, S_ABANDONED, S_CONSTRUCTING, S_DISABLED } from '@core/grid';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { IndustryQ } from '@features/industry/contracts';
import { TransportQ } from '@features/transport/contracts';
import { POLLUTION_LAYER, PollutionQ } from '../contracts';
import { TRAFFIC_FACTOR, ZONE_LEVEL_DIVISOR, pollutionLabel } from '../config';
import { diffuseInto, maskedMean } from './compute';

/** Registers the simulation part of the pollution slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  const layer = world.addLayer<Uint8Array>({ id: POLLUTION_LAYER, type: 'u8', sync: 'demand' });
  let average = 0;
  let field = new Float32Array(0);
  let a = new Float32Array(0);
  let b = new Float32Array(0);

  const builtUp = (i: number): boolean => {
    const k = world.surface.data[i] ?? 0;
    return k !== SURFACE_NONE && k !== SURFACE_RUBBLE;
  };
  const refreshAverage = (): void => {
    average = maskedMean(layer.data, builtUp);
  };

  sim.events.on(CoreEvents.Reset, () => {
    average = 0;
  });
  sim.events.on(CoreEvents.Rebuild, refreshAverage);

  const compute = (): void => {
    const n = world.tileCount;
    if (n === 0) return;
    if (field.length !== n) {
      field = new Float32Array(n);
      a = new Float32Array(n);
      b = new Float32Array(n);
    } else field.fill(0);
    const size = world.size;
    const industry = sim.queries.tryGet(IndustryQ);
    const factor = industry ? industry.pollutionFactor() : 1;
    for (const s of sim.structures.all()) {
      const def = sim.structures.defs.get(s.key);
      if (!def?.pollution) continue;
      if (s.state & (S_CONSTRUCTING | S_ABANDONED | S_DISABLED)) continue;
      let p = def.pollution;
      if (def.category === 'zone') p = (p * s.level * factor) / ZONE_LEVEL_DIVISOR;
      if (p === 0) continue;
      for (let yy = s.y; yy < s.y + s.h; yy++) {
        const row = yy * size;
        for (let xx = s.x; xx < s.x + s.w; xx++) field[row + xx] = field[row + xx]! + p;
      }
    }
    const transport = sim.queries.tryGet(TransportQ);
    if (transport) {
      for (let i = 0; i < n; i++) {
        const t = transport.trafficAt(i);
        if (t > 0) field[i] = field[i]! + TRAFFIC_FACTOR * t;
      }
    }
    const budget = sim.queries.tryGet(BudgetQ);
    diffuseInto(field, a, b, world.trees.data, size, budget ? budget.modifier('pollution') : 1, layer.data);
    layer.touchAll();
    refreshAverage();
  };

  sim.systems.add({ id: 'pollution.map', phase: Phase.Environment, order: 0, every: 'month', run: compute });

  sim.queries.provide(PollutionQ, {
    at: (i) => layer.data[i] ?? 0,
    average: () => average,
  });

  sim.inspect.add((i, rows) => {
    if (world.isWater(i)) return;
    const v = layer.data[i] ?? 0;
    rows.push({ group: 'Environment', label: 'Air pollution', value: `${v} · ${pollutionLabel(v)}` });
  }, 40);
}
