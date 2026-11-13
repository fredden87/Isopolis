/** Simulation part of the power slice: plants, lines, flow, ageing. SPEC 9. */
import { fail, ok } from '@core/bus';
import {
  S_BURNING,
  S_CONSTRUCTING,
  S_DISABLED,
  S_NO_POWER,
  SURFACE_NONE,
  SURFACE_RUBBLE,
  SURFACE_STRUCTURE,
  WATER_FRESH,
  type Grid,
  type Structure,
  type StructureDef,
} from '@core/grid';
import { charge, CoreEvents, type InspectRow, type SimCore } from '@core/sim';
import { Phase, TICKS_PER_YEAR } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { ZoningQ } from '@features/zoning/contracts';
import {
  ageFactor,
  BROWNOUT_SHARE,
  crossingAllowed,
  FLOW_INTERVAL,
  isWornOut,
  lifeYears,
  LINE_COST,
  lineAxisAt,
  nameplateMW,
  PLANT_DEFS,
  solarFactor,
  SURFACE_POWER_LINE_KIND,
  WEAR_WARNING_YEARS,
  windFactor,
} from '../config';
import { PLANT_KEYS, POWER_LAYERS, PowerCommands, PowerModels, PowerQ, SURFACE_POWER_LINE, type PowerStats } from '../contracts';
import { powerSerializer } from '../persistence';
import { makeScratch, solveFlow, type FlowScratch, type FlowSource } from './flow';

export const NUCLEAR_BANNED = 'Banned by the Nuclear-Free Zone ordinance';

/** True when the w x h rectangle at (x, y) has water of `type` on a tile touching it (diagonals included). */
export function touchesWater(world: Grid, x: number, y: number, w: number, h: number, type: number): boolean {
  for (let yy = y - 1; yy <= y + h; yy++) {
    for (let xx = x - 1; xx <= x + w; xx++) {
      if (!world.inBounds(xx, yy)) continue;
      if (xx >= x && xx < x + w && yy >= y && yy < y + h) continue;
      if ((world.water.data[yy * world.size + xx] ?? 0) === type) return true;
    }
  }
  return false;
}

/** Registers the simulation part of the power slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  world.surfaces.define(SURFACE_POWER_LINE_KIND);
  const lines = world.addLayer<Uint8Array>({ id: POWER_LAYERS.lines, type: 'u8', sync: true });
  const powered = world.addLayer<Uint8Array>({ id: POWER_LAYERS.powered, type: 'u8', sync: true });
  sim.structures.define(PLANT_DEFS);

  // Persistent: whether a recompute is due. Derived: scratch buffers.
  let pending = true;
  let cond = new Uint8Array(0);
  let zoned = new Uint8Array(0);
  let reached = new Uint8Array(0);
  let scratch: FlowScratch = makeScratch(0);

  const defOf = (s: Structure): StructureDef | undefined => sim.structures.defs.get(s.key);
  const ageOf = (s: Structure): number => Math.max(0, (sim.clock.tick - s.built) / TICKS_PER_YEAR);
  const nuclearBanned = (): boolean => sim.queries.tryGet(BudgetQ)?.ordinance('nuclearFree') ?? false;
  const updateNuclearLock = (): void => sim.structures.setLock(PLANT_KEYS.nuclear, nuclearBanned() ? NUCLEAR_BANNED : null);

  /** Current output of a plant in MW (0 when it is not working). */
  const outputMW = (s: Structure): number => {
    const def = defOf(s);
    if (!def || def.category !== 'plant') return 0;
    if (s.state & (S_DISABLED | S_CONSTRUCTING | S_BURNING)) return 0;
    const life = lifeYears(def);
    const age = ageOf(s);
    if (isWornOut(age, life)) return 0;
    let mw = nameplateMW(def) * ageFactor(age, life);
    if (s.key === PLANT_KEYS.wind) mw *= windFactor(world.tileMinH(world.idx(s.x, s.y)) - world.seaLevel);
    if (s.key === PLANT_KEYS.solar) mw *= solarFactor(sim.clock.monthIndex, sim.city.seed);
    return mw;
  };

  const capacityMW = (): number => {
    let total = 0;
    for (const s of sim.structures.ofOwner('power')) total += outputMW(s);
    return total;
  };
  const demandMW = (): number => {
    let kw = 0;
    for (const s of sim.structures.all()) kw += s.powerUse > 0 ? s.powerUse : 0;
    return kw / 1000;
  };

  const footprintTiles = (s: Structure): number[] => world.rectTiles(s.x, s.y, s.w, s.h);

  /** SPEC 9.2: recomputes the energised map and S_NO_POWER on every structure. */
  const compute = (): void => {
    const size = world.size;
    const n = world.tileCount;
    if (n === 0) return;
    if (cond.length !== n) {
      cond = new Uint8Array(n);
      zoned = new Uint8Array(n);
      reached = new Uint8Array(n);
      scratch = makeScratch(n);
    }
    const zq = sim.queries.tryGet(ZoningQ);
    const ld = lines.data;
    const sd = world.structure.data;
    for (let i = 0; i < n; i++) {
      const z = zq ? (zq.zoneAt(i) > 0 ? 1 : 0) : 0;
      zoned[i] = z;
      cond[i] = ld[i] === 1 || sd[i] !== 0 || z === 1 ? 1 : 0;
    }
    const sources: FlowSource[] = [];
    for (const s of sim.structures.all()) {
      const def = defOf(s);
      if (def?.conductive === false) {
        for (const i of footprintTiles(s)) cond[i] = ld[i] === 1 || zoned[i] === 1 ? 1 : 0;
      }
      if (def?.owner === 'power' && def.category === 'plant') {
        const kw = Math.round(outputMW(s) * 1000);
        if (kw > 0) sources.push({ id: s.id, tiles: footprintTiles(s), output: kw });
      }
    }
    const demandOf = (id: number): number => sim.structures.get(id)?.powerUse ?? 0;
    const result = solveFlow(size, cond, sd, sources, demandOf, reached, scratch);

    const out = powered.data;
    let unpowered = 0;
    for (let i = 0; i < n; i++) {
      const v = reached[i]!;
      if (out[i] !== v) powered.set(i, v);
      if (v === 1) continue;
      if (zoned[i] === 1) unpowered++;
      else if (sd[i] !== 0 && demandOf(sd[i]!) > 0) unpowered++;
    }
    for (const s of sim.structures.all()) {
      sim.structures.setFlag(s, S_NO_POWER, s.powerUse > 0 && !result.served.has(s.id));
    }
    pending = false;
    publish(unpowered);
  };

  const publish = (unpoweredTiles: number): void => {
    const plants: PowerStats['plants'] = [];
    let capacity = 0;
    for (const s of sim.structures.ofOwner('power')) {
      const def = defOf(s);
      if (!def || def.category !== 'plant') continue;
      const mw = outputMW(s);
      capacity += mw;
      plants.push({ id: s.id, key: s.key, name: def.name, outputMW: Math.round(mw * 10) / 10, ageYears: Math.floor(ageOf(s)), lifeYears: lifeYears(def) });
    }
    sim.models.set(PowerModels.Stats, {
      capacityMW: Math.round(capacity * 10) / 10,
      demandMW: Math.round(demandMW() * 10) / 10,
      unpoweredTiles,
      plants,
    });
  };

  // ------------------------------------------------------------ placement rules

  sim.structures.setValidator(PLANT_KEYS.hydro, (def, x, y) =>
    touchesWater(world, x, y, def.w, def.h, WATER_FRESH) ? null : 'A hydro turbine must touch fresh water (a river or lake)',
  );
  sim.structures.setValidator(PLANT_KEYS.nuclear, () => (nuclearBanned() ? NUCLEAR_BANNED : null));

  // ------------------------------------------------------------ events

  sim.events.on(CoreEvents.Reset, () => {
    pending = true;
  });
  sim.events.on(CoreEvents.Rebuild, ({ reason }) => {
    if (reason !== 'load') pending = true;
    updateNuclearLock();
  });
  sim.events.on(CoreEvents.StructureAdded, ({ id }) => {
    pending = true;
    const s = sim.structures.get(id);
    if (!s) return;
    // A line under a (force-placed) structure is absorbed: the structure conducts itself.
    for (const i of footprintTiles(s)) if (lines.data[i] === 1) lines.set(i, 0);
  });
  sim.events.on(CoreEvents.StructureRemoved, () => {
    pending = true;
  });
  sim.events.on(CoreEvents.TileCleared, ({ i, kind, reason }) => {
    if (kind === SURFACE_POWER_LINE) {
      lines.set(i, 0);
      pending = true;
      return;
    }
    if (lines.data[i] !== 1) return;
    pending = true;
    // SPEC 2.1: a road or rail carrying a line was cleared. The line survives a bulldozer
    // (the tile becomes a plain line again); fire and disasters take it down too.
    const surface = world.surface.data[i] ?? 0;
    if ((reason === 'bulldoze' || reason === 'decay') && (surface === SURFACE_NONE || surface === SURFACE_RUBBLE)) {
      world.surface.set(i, SURFACE_POWER_LINE);
    } else if (surface === SURFACE_NONE || surface === SURFACE_RUBBLE) {
      lines.set(i, 0);
    }
  });

  // ------------------------------------------------------------ commands

  sim.commands.handle(PowerCommands.Line, ({ tiles }) => {
    const size = world.size;
    const n = world.tileCount;
    const seen = new Set<number>();
    const list: number[] = [];
    for (const raw of Array.isArray(tiles) ? tiles : []) {
      const i = Math.floor(Number(raw));
      if (!(i >= 0 && i < n) || seen.has(i)) continue;
      seen.add(i);
      list.push(i);
    }
    if (list.length === 0) return fail('Drag across the map to lay a power line');
    const zq = sim.queries.tryGet(ZoningQ);
    const surface = world.surface.data;
    const build: number[] = [];
    let reason: string | null = null;
    for (let k = 0; k < list.length; k++) {
      const i = list[k]!;
      if (lines.data[i] === 1) continue;
      const kind = surface[i] ?? 0;
      if (kind === SURFACE_STRUCTURE) continue; // buildings conduct by themselves
      if (kind === SURFACE_NONE || kind === SURFACE_RUBBLE) {
        if (zq && zq.zoneAt(i) > 0) continue; // zoned land conducts by itself
        build.push(i);
        continue;
      }
      if (!world.surfaces.get(kind)?.crossable) {
        reason ??= 'A power line cannot pass over that';
        continue;
      }
      if (!crossingAllowed(i, lineAxisAt(list, k, size), size, (j) => surface[j] ?? 0)) {
        reason ??= 'Power lines can only cross roads and rails at a right angle';
        continue;
      }
      build.push(i);
    }
    if (build.length === 0) return fail(reason ?? 'These tiles already carry power');
    const cost = build.length * LINE_COST;
    return charge(sim, cost, 'power', () => {
      for (const i of build) {
        const kind = surface[i] ?? 0;
        if (kind === SURFACE_NONE || kind === SURFACE_RUBBLE) {
          world.surface.set(i, SURFACE_POWER_LINE);
          world.trees.set(i, 0);
        }
        lines.set(i, 1);
      }
      pending = true;
      return ok({ built: build.length }, cost);
    });
  });

  // ------------------------------------------------------------ queries

  sim.queries.provide(PowerQ, {
    isPowered: (i) => powered.data[i] === 1,
    capacity: () => capacityMW(),
    demand: () => demandMW(),
    plantCount: (key) => {
      let count = 0;
      for (const s of sim.structures.ofKey(key)) if (outputMW(s) > 0) count++;
      return count;
    },
  });

  // ------------------------------------------------------------ systems

  sim.systems.add({
    id: 'power.flow',
    phase: Phase.Power,
    every: 1,
    run: () => {
      updateNuclearLock();
      if (pending || sim.clock.tick % FLOW_INTERVAL === 0) compute();
    },
  });

  sim.systems.add({
    id: 'power.ageing',
    phase: Phase.Power,
    order: 1,
    every: 'year',
    run: () => {
      for (const s of sim.structures.ofOwner('power')) {
        const def = defOf(s);
        const life = lifeYears(def);
        if (!def || life <= 0) continue;
        const age = ageOf(s);
        const tile = world.idx(s.x, s.y);
        if (age >= life) {
          if (!(s.state & S_DISABLED)) {
            sim.structures.setFlag(s, S_DISABLED, true);
            pending = true;
          }
          if (age - 1 < life) {
            sim.notify({ text: `${def.name} has worn out and shut down. Bulldoze it and build a new plant.`, kind: 'warn', tile });
          }
        } else if (age >= life - WEAR_WARNING_YEARS && age - 1 < life - WEAR_WARNING_YEARS) {
          sim.notify({ text: `${def.name} will wear out in about ${WEAR_WARNING_YEARS} years. Plan a replacement.`, kind: 'info', tile });
        }
      }
    },
  });

  sim.systems.add({
    id: 'power.notices',
    phase: Phase.Power,
    order: 2,
    every: 'month',
    run: () => {
      const demand = demandMW();
      if (demand <= 0) return;
      const capacity = capacityMW();
      if (capacity <= 0) {
        sim.notify({ text: 'The city has no working power plant. Build one and connect it with power lines.', kind: 'warn', tag: 'power.none', cooldown: 6 });
      } else if (demand > capacity * BROWNOUT_SHARE) {
        sim.notify({
          text: `Brownouts: the city draws ${Math.round(demand)} MW of ${Math.round(capacity)} MW. Build more power plants.`,
          kind: 'warn',
          tag: 'power.brownout',
          cooldown: 6,
        });
      }
    },
  });

  // ------------------------------------------------------------ persistence and inspection

  sim.persistence.register(
    powerSerializer(
      () => ({ pending }),
      (data) => {
        pending = data.pending;
      },
    ),
  );

  sim.inspect.add((i, rows: InspectRow[]) => {
    const s = sim.structures.at(i);
    const def = s ? defOf(s) : undefined;
    if (s && def && def.owner === 'power' && def.category === 'plant') {
      const mw = outputMW(s);
      const life = lifeYears(def);
      const age = ageOf(s);
      rows.push({ group: 'Power', label: 'Output', value: `${mw.toFixed(1)} MW of ${nameplateMW(def)} MW` });
      if (life > 0) {
        const worn = isWornOut(age, life);
        rows.push({ group: 'Power', label: 'Age', value: `${Math.floor(age)} of ${life} years` });
        rows.push({
          group: 'Power',
          label: 'Condition',
          value: worn ? 'Worn out (shut down)' : age > life * 0.8 ? `Ageing (${Math.round(ageFactor(age, life) * 100)}% output)` : 'Good',
        });
      } else {
        rows.push({ group: 'Power', label: 'Lifespan', value: 'Never wears out' });
      }
      if (s.key === PLANT_KEYS.wind) {
        const bonus = windFactor(world.tileMinH(world.idx(s.x, s.y)) - world.seaLevel) - 1;
        rows.push({ group: 'Power', label: 'Height bonus', value: `+${Math.round(bonus * 100)}%` });
      }
      if (s.key === PLANT_KEYS.solar) {
        rows.push({ group: 'Power', label: 'Weather', value: `${Math.round(solarFactor(sim.clock.monthIndex, sim.city.seed) * 100)}% sunshine` });
      }
      return;
    }
    const line = lines.data[i] === 1;
    const zq = sim.queries.tryGet(ZoningQ);
    const conductor = line || s !== undefined || (zq ? zq.zoneAt(i) > 0 : false);
    if (line) {
      const kind = world.surface.data[i] ?? 0;
      rows.push({ group: 'Power', label: 'Power line', value: kind === SURFACE_POWER_LINE ? 'Yes' : 'Crosses overhead' });
    }
    if (!conductor) return;
    const wants = s ? s.powerUse > 0 : true;
    rows.push({
      group: 'Power',
      label: 'Supply',
      value: powered.data[i] === 1 ? 'Energised' : wants ? 'No power' : 'Not connected',
    });
  });
}
