/** Simulation part of the water slice: pumps, towers, pipes and flow. SPEC 10. */
import { fail, ok } from '@core/bus';
import { S_BURNING, S_CONSTRUCTING, S_DISABLED, S_NO_POWER, S_NO_WATER, SURFACE_STRUCTURE, WATER_FRESH, WATER_SALT, type Grid, type Structure } from '@core/grid';
import { charge, CoreEvents, type SimCore } from '@core/sim';
import { MONTH_NAMES, Phase } from '@core/tick';
import {
  DESAL_OUTPUT,
  FLOW_INTERVAL,
  PIPE_COST,
  PIPE_REMOVE_COST,
  pumpOutput,
  seasonFactor,
  TOWER_STORAGE,
  towerRelease,
  updateTowers,
  WATER_STRUCTURES,
} from '../config';
import { WATER_DEFS, WATER_LAYERS, WaterCommands, WaterModels, WaterQ } from '../contracts';
import { waterSerializer } from '../persistence';
import { makeScratch, solveFlow, type FlowResult, type FlowScratch, type FlowSource } from './flow';

/** True when the w x h rectangle at (x, y) touches water of `type` (diagonals included). */
export function touchesWaterOf(world: Grid, x: number, y: number, w: number, h: number, type: number): boolean {
  for (let yy = y - 1; yy <= y + h; yy++) {
    for (let xx = x - 1; xx <= x + w; xx++) {
      if (!world.inBounds(xx, yy)) continue;
      if (xx >= x && xx < x + w && yy >= y && yy < y + h) continue;
      if ((world.water.data[yy * world.size + xx] ?? 0) === type) return true;
    }
  }
  return false;
}

function sanitize(tiles: unknown, n: number): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const raw of Array.isArray(tiles) ? tiles : []) {
    const i = Math.floor(Number(raw));
    if (!(i >= 0 && i < n) || seen.has(i)) continue;
    seen.add(i);
    out.push(i);
  }
  return out;
}

/** Registers the simulation part of the water slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  const pipes = world.addLayer<Uint8Array>({ id: WATER_LAYERS.pipes, type: 'u8', sync: true });
  const watered = world.addLayer<Uint8Array>({ id: WATER_LAYERS.watered, type: 'u8', sync: true });
  sim.structures.define(WATER_STRUCTURES);

  let pending = true;
  let lastTick = -1;
  let cond = new Uint8Array(0);
  let reached = new Uint8Array(0);
  let scratch: FlowScratch = makeScratch(0);

  const works = (s: Structure): boolean => (s.state & (S_DISABLED | S_CONSTRUCTING | S_BURNING)) === 0;

  /** Monthly output of a producer (pumps and desalination need power); towers are handled apart. */
  const productionOf = (s: Structure): number => {
    if (!works(s) || s.state & S_NO_POWER) return 0;
    if (s.key === WATER_DEFS.pump) return Math.round(pumpOutput(world.nearWater(s.x, s.y, 1, WATER_FRESH), sim.clock.month));
    if (s.key === WATER_DEFS.desalination) return DESAL_OUTPUT;
    return 0;
  };
  const towerOutput = (s: Structure): number => (works(s) ? towerRelease(s.value) : 0);

  const supplyTotal = (): number => {
    let total = 0;
    for (const s of sim.structures.ofOwner('water')) total += s.key === WATER_DEFS.tower ? towerOutput(s) : productionOf(s);
    return total;
  };
  const demandTotal = (): number => {
    let total = 0;
    for (const s of sim.structures.all()) total += s.waterUse > 0 ? s.waterUse : 0;
    return total;
  };

  /** SPEC 10: recomputes the pressure map and S_NO_WATER. */
  const compute = (): FlowResult | null => {
    const n = world.tileCount;
    if (n === 0) return null;
    if (cond.length !== n) {
      cond = new Uint8Array(n);
      reached = new Uint8Array(n);
      scratch = makeScratch(n);
    }
    const pd = pipes.data;
    const sd = world.structure.data;
    for (let i = 0; i < n; i++) cond[i] = pd[i] === 1 || sd[i] !== 0 ? 1 : 0;
    const sources: FlowSource[] = [];
    for (const s of sim.structures.ofOwner('water')) {
      if (s.key === WATER_DEFS.tower) sources.push({ id: s.id, tiles: world.rectTiles(s.x, s.y, s.w, s.h), output: towerOutput(s) });
      else if (s.key === WATER_DEFS.pump || s.key === WATER_DEFS.desalination) {
        const out = productionOf(s);
        if (out > 0) sources.push({ id: s.id, tiles: world.rectTiles(s.x, s.y, s.w, s.h), output: out });
      }
    }
    const demandOf = (id: number): number => sim.structures.get(id)?.waterUse ?? 0;
    const result = solveFlow(world.size, cond, sd, sources, demandOf, reached, scratch);
    const out = watered.data;
    let dry = 0;
    for (let i = 0; i < n; i++) {
      const v = reached[i]!;
      if (out[i] !== v) watered.set(i, v);
      if (v === 0 && sd[i] !== 0 && demandOf(sd[i]!) > 0) dry++;
    }
    for (const s of sim.structures.all()) sim.structures.setFlag(s, S_NO_WATER, s.waterUse > 0 && !result.served.has(s.id));
    pending = false;
    lastTick = sim.clock.tick;
    sim.models.set(WaterModels.Stats, { supply: Math.round(supplyTotal()), demand: Math.round(demandTotal()), dryTiles: dry });
    return result;
  };

  /** SPEC 10: monthly tower buffering per connected network. */
  const storeAndRelease = (result: FlowResult): void => {
    for (const comp of result.components) {
      const towers: Structure[] = [];
      let production = 0;
      for (const id of comp.sources) {
        const s = sim.structures.get(id);
        if (!s) continue;
        if (s.key === WATER_DEFS.tower) {
          if (works(s)) towers.push(s);
        } else production += productionOf(s);
      }
      if (towers.length === 0) continue;
      const next = updateTowers(
        towers.map((t) => t.value),
        production,
        comp.demand,
      );
      towers.forEach((t, k) => {
        const v = next[k]!;
        if (v !== t.value) {
          t.value = v;
          sim.structures.touch(t);
        }
      });
    }
  };

  // ------------------------------------------------------------ placement rules

  sim.structures.setValidator(WATER_DEFS.desalination, (def, x, y) =>
    touchesWaterOf(world, x, y, def.w, def.h, WATER_SALT) ? null : 'A desalination plant must touch the sea',
  );

  // ------------------------------------------------------------ events

  sim.events.on(CoreEvents.Reset, () => {
    pending = true;
    lastTick = -1;
  });
  sim.events.on(CoreEvents.Rebuild, ({ reason }) => {
    if (reason !== 'load') pending = true;
    lastTick = -1;
  });
  sim.events.on(CoreEvents.StructureAdded, () => {
    pending = true;
  });
  sim.events.on(CoreEvents.StructureRemoved, () => {
    pending = true;
  });
  sim.events.on(CoreEvents.TerrainChanged, () => {
    pending = true;
  });

  // ------------------------------------------------------------ commands

  sim.commands.handle(WaterCommands.Pipe, ({ tiles }) => {
    const list = sanitize(tiles, world.tileCount);
    if (list.length === 0) return fail('Drag across the map to lay pipes');
    const build = list.filter((i) => pipes.data[i] !== 1 && (world.surface.data[i] ?? 0) !== SURFACE_STRUCTURE);
    if (build.length === 0) return fail('These tiles already carry water');
    const cost = build.length * PIPE_COST;
    return charge(sim, cost, 'water', () => {
      for (const i of build) pipes.set(i, 1);
      pending = true;
      return ok({ built: build.length }, cost);
    });
  });

  sim.commands.handle(WaterCommands.RemovePipes, ({ tiles }) => {
    const list = sanitize(tiles, world.tileCount).filter((i) => pipes.data[i] === 1);
    if (list.length === 0) return fail('There are no pipes here');
    const cost = list.length * PIPE_REMOVE_COST;
    return charge(sim, cost, 'water', () => {
      for (const i of list) pipes.set(i, 0);
      pending = true;
      return ok({ removed: list.length }, cost);
    });
  });

  // ------------------------------------------------------------ queries

  sim.queries.provide(WaterQ, {
    isWatered: (i) => watered.data[i] === 1,
    supply: () => supplyTotal(),
    demand: () => demandTotal(),
  });

  // ------------------------------------------------------------ systems

  sim.systems.add({
    id: 'water.storage',
    phase: Phase.Water,
    order: 0,
    every: 'month',
    run: () => {
      const first = compute();
      if (!first) return;
      storeAndRelease(first);
      compute();
      const demand = demandTotal();
      if (demand <= 0) return;
      const supply = supplyTotal();
      if (supply <= 0) {
        sim.notify({ text: 'Nothing supplies the city with water. Build a water pump and lay pipes.', kind: 'warn', tag: 'water.none', cooldown: 6 });
      } else if (demand > supply) {
        sim.notify({
          text: `Water shortage: the city needs ${Math.round(demand).toLocaleString('en-US')} kL a month but gets ${Math.round(supply).toLocaleString('en-US')}.`,
          kind: 'warn',
          tag: 'water.shortage',
          cooldown: 6,
        });
      }
    },
  });

  sim.systems.add({
    id: 'water.flow',
    phase: Phase.Water,
    order: 1,
    every: 1,
    run: () => {
      if (lastTick === sim.clock.tick) return;
      if (pending || sim.clock.tick % FLOW_INTERVAL === 0) compute();
    },
  });

  // ------------------------------------------------------------ persistence and inspection

  sim.persistence.register(
    waterSerializer(
      () => ({ pending }),
      (data) => {
        pending = data.pending;
      },
    ),
  );

  sim.inspect.add((i, rows) => {
    const s = sim.structures.at(i);
    if (s && s.key === WATER_DEFS.pump) {
      const fresh = world.nearWater(s.x, s.y, 1, WATER_FRESH);
      rows.push({ group: 'Water', label: 'Output', value: `${productionOf(s).toLocaleString('en-US')} kL/mo` });
      rows.push({ group: 'Water', label: 'Source', value: fresh ? 'River or lake beside it (×3)' : 'Ground water' });
      rows.push({ group: 'Water', label: 'Season', value: `${MONTH_NAMES[sim.clock.month]}: ×${seasonFactor(sim.clock.month)}` });
      if (s.state & S_NO_POWER) rows.push({ group: 'Water', label: 'Note', value: 'Idle without power' });
    } else if (s && s.key === WATER_DEFS.desalination) {
      rows.push({ group: 'Water', label: 'Output', value: `${productionOf(s).toLocaleString('en-US')} kL/mo` });
      if (s.state & S_NO_POWER) rows.push({ group: 'Water', label: 'Note', value: 'Idle without power' });
    } else if (s && s.key === WATER_DEFS.tower) {
      rows.push({ group: 'Water', label: 'Stored', value: `${Math.round(s.value).toLocaleString('en-US')} of ${TOWER_STORAGE.toLocaleString('en-US')} kL` });
    } else if (s && s.key === WATER_DEFS.treatment) {
      rows.push({ group: 'Water', label: 'Effect', value: s.state & S_NO_POWER ? 'Idle without power' : 'Cleaner air nearby, longer lives citywide' });
    }
    const pipe = pipes.data[i] === 1;
    if (pipe) rows.push({ group: 'Water', label: 'Pipe', value: 'Yes' });
    if (!pipe && !s) return;
    if (s && s.waterUse <= 0 && !pipe) return;
    rows.push({ group: 'Water', label: 'Pressure', value: watered.data[i] === 1 ? 'Supplied' : 'Dry' });
  });
}
