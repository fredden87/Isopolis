import { describe, expect, it } from 'vitest';
import type { CommandResult } from '@core/bus';
import { S_DISABLED, S_NO_POWER, WATER_FRESH, WATER_SALT, type StructureDef } from '@core/grid';
import { CoreCommands, CoreEvents, createTestSim, runMonths, type SimCore } from '@core/sim';
import { TICKS_PER_YEAR } from '@core/tick';
import { BudgetQ, type BudgetQueries } from '@features/budget/contracts';
import { ZoningQ } from '@features/zoning/contracts';
import { ageFactor, crossingAllowed, lineAxisAt, solarFactor, windFactor } from '../config';
import { PLANT_KEYS, POWER_LAYERS, PowerCommands, PowerModels, PowerQ, SURFACE_POWER_LINE } from '../contracts';
import { NUCLEAR_BANNED, registerSim } from './register';

const HOUSE: StructureDef = { key: 'test.house', owner: 'test', name: 'House', category: 'test', w: 1, h: 1, cost: 0, powerUse: 5000 };
const SHED: StructureDef = { key: 'test.shed', owner: 'test', name: 'Shed', category: 'test', w: 1, h: 1, cost: 0 };

function fakeBudget(nuclearFree: boolean): BudgetQueries {
  return {
    taxRate: () => 7,
    funding: () => 1,
    ordinance: (key) => key === 'nuclearFree' && nuclearFree,
    modifier: () => 1,
    debt: () => 0,
    creditRating: () => 'A',
  };
}

interface Rig {
  sim: SimCore;
  zones: Map<number, number>;
  idx(x: number, y: number): number;
  line(x0: number, y0: number, x1: number, y1: number): CommandResult<{ built: number }>;
  place(key: string, x: number, y: number): number;
}

function rig(opts: { nuclearFree?: boolean; seed?: number } = {}): Rig {
  const zones = new Map<number, number>();
  const sim = createTestSim({
    size: 64,
    seed: opts.seed ?? 12345,
    funds: 1_000_000,
    startYear: 2060,
    register: (s) => {
      registerSim(s);
      s.structures.define([HOUSE, SHED]);
      s.world.surfaces.define({ id: 10, key: 'transport.road', owner: 'transport', name: 'Road', bulldozeCost: 2, crossable: true });
      s.world.surfaces.define({ id: 13, key: 'transport.crossing', owner: 'transport', name: 'Level crossing', bulldozeCost: 4 });
      s.queries.provide(ZoningQ, { zoneAt: (i) => zones.get(i) ?? 0, zonedTiles: () => [], vacantTiles: () => 0 });
      if (opts.nuclearFree !== undefined) s.queries.provide(BudgetQ, fakeBudget(opts.nuclearFree));
    },
  });
  const idx = (x: number, y: number): number => sim.world.idx(x, y);
  const line = (x0: number, y0: number, x1: number, y1: number): CommandResult<{ built: number }> => {
    const tiles: number[] = [];
    if (y0 === y1) for (let x = x0; x0 <= x1 ? x <= x1 : x >= x1; x += x0 <= x1 ? 1 : -1) tiles.push(idx(x, y0));
    else for (let y = y0; y0 <= y1 ? y <= y1 : y >= y1; y += y0 <= y1 ? 1 : -1) tiles.push(idx(x0, y));
    return sim.commands.execute(PowerCommands.Line, { tiles });
  };
  const place = (key: string, x: number, y: number): number => {
    const r = sim.commands.execute(CoreCommands.PlaceStructure, { key, x, y });
    if (!r.ok) throw new Error(`place ${key}: ${r.error}`);
    return r.data.id;
  };
  return { sim, zones, idx, line, place };
}

function setCornersHigh(sim: SimCore, x: number, y: number, level: number): void {
  for (let cy = y; cy <= y + 1; cy++) for (let cx = x; cx <= x + 1; cx++) sim.world.heights.data[sim.world.cornerIdx(cx, cy)] = level;
}

describe('power plants', () => {
  it('delivers the nameplate output of every plant', () => {
    const expected: Array<[string, number]> = [
      [PLANT_KEYS.coal, 220],
      [PLANT_KEYS.oil, 150],
      [PLANT_KEYS.gas, 110],
      [PLANT_KEYS.nuclear, 600],
      [PLANT_KEYS.orbital, 1400],
      [PLANT_KEYS.fusion, 2600],
    ];
    for (const [key, mw] of expected) {
      const r = rig();
      r.place(key, 10, 10);
      expect(r.sim.queries.get(PowerQ).capacity()).toBeCloseTo(mw, 6);
      expect(r.sim.queries.get(PowerQ).plantCount(key)).toBe(1);
    }
  });

  it('hydro needs fresh water beside it and delivers 40 MW', () => {
    const r = rig();
    const bad = r.sim.commands.execute(CoreCommands.PlaceStructure, { key: PLANT_KEYS.hydro, x: 10, y: 10 });
    expect(bad.ok).toBe(false);
    r.sim.world.water.data[r.idx(12, 10)] = WATER_SALT;
    const salt = r.sim.commands.execute(CoreCommands.PlaceStructure, { key: PLANT_KEYS.hydro, x: 10, y: 10 });
    expect(salt.ok).toBe(false);
    if (!salt.ok) expect(salt.error).toMatch(/fresh water/);
    r.sim.world.water.data[r.idx(12, 11)] = WATER_FRESH;
    r.place(PLANT_KEYS.hydro, 10, 10);
    expect(r.sim.queries.get(PowerQ).capacity()).toBeCloseTo(40, 6);
  });

  it('wind output grows with elevation', () => {
    expect(windFactor(0)).toBe(1);
    expect(windFactor(8)).toBe(1.5);
    expect(windFactor(-3)).toBe(1);
    const r = rig();
    r.place(PLANT_KEYS.wind, 5, 5); // flat land 2 levels above the sea
    expect(r.sim.queries.get(PowerQ).capacity()).toBeCloseTo(6 * (1 + 2 / 16), 6);
    const h = rig();
    setCornersHigh(h.sim, 5, 5, 12);
    h.place(PLANT_KEYS.wind, 5, 5);
    expect(h.sim.queries.get(PowerQ).capacity()).toBeCloseTo(6 * (1 + 10 / 16), 6);
  });

  it('solar output varies within ±15% month to month', () => {
    const values = new Set<number>();
    for (let m = 0; m < 120; m++) {
      const f = solarFactor(m, 77);
      expect(f).toBeGreaterThanOrEqual(0.85);
      expect(f).toBeLessThanOrEqual(1.15);
      values.add(Math.round(f * 1000));
    }
    expect(values.size).toBeGreaterThan(20);
    const r = rig();
    r.place(PLANT_KEYS.solar, 10, 10);
    const q = r.sim.queries.get(PowerQ);
    expect(q.capacity()).toBeCloseTo(55 * solarFactor(r.sim.clock.monthIndex, r.sim.city.seed), 6);
    runMonths(r.sim, 1);
    expect(q.capacity()).toBeCloseTo(55 * solarFactor(1, r.sim.city.seed), 6);
  });

  it('nuclear plants are blocked by the nuclear-free ordinance', () => {
    const banned = rig({ nuclearFree: true });
    const r = banned.sim.commands.execute(CoreCommands.PlaceStructure, { key: PLANT_KEYS.nuclear, x: 10, y: 10 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe(NUCLEAR_BANNED);
    expect(banned.sim.lockReason(PLANT_KEYS.nuclear)).toBe(NUCLEAR_BANNED);
    const allowed = rig({ nuclearFree: false });
    allowed.place(PLANT_KEYS.nuclear, 10, 10);
    expect(allowed.sim.lockReason(PLANT_KEYS.nuclear)).toBeNull();
  });

  it('respects unlock years', () => {
    const sim = createTestSim({ startYear: 1900, funds: 100000, register: registerSim });
    const r = sim.commands.execute(CoreCommands.PlaceStructure, { key: PLANT_KEYS.gas, x: 10, y: 10 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('Available in 1950');
  });
});

describe('plant ageing', () => {
  it('follows the ageing curve', () => {
    expect(ageFactor(0, 50)).toBe(1);
    expect(ageFactor(40, 50)).toBe(1);
    expect(ageFactor(45, 50)).toBeCloseTo(0.8, 9);
    expect(ageFactor(49.999, 50)).toBeCloseTo(0.6, 3);
    expect(ageFactor(50, 50)).toBe(0);
    expect(ageFactor(500, 0)).toBe(1);
  });

  it('warns five years ahead and shuts the plant down at the end of its life', () => {
    const notices: string[] = [];
    const r = rig();
    r.sim.events.on(CoreEvents.Notice, (n) => notices.push(n.text));
    const oldId = r.place(PLANT_KEYS.coal, 2, 2);
    const ageingId = r.place(PLANT_KEYS.oil, 20, 2);
    const old = r.sim.structures.get(oldId)!;
    const ageing = r.sim.structures.get(ageingId)!;
    old.built = -Math.round(49.5 * TICKS_PER_YEAR);
    ageing.built = -Math.round(44.5 * TICKS_PER_YEAR);
    const q = r.sim.queries.get(PowerQ);
    expect(q.capacity()).toBeCloseTo(220 * ageFactor(49.5, 50) + 150 * ageFactor(44.5, 50), 6);
    runMonths(r.sim, 12);
    expect(old.state & S_DISABLED).toBe(S_DISABLED);
    expect(ageing.state & S_DISABLED).toBe(0);
    expect(notices.some((t) => t.startsWith('Coal Plant has worn out'))).toBe(true);
    expect(notices.some((t) => t.startsWith('Oil Plant will wear out'))).toBe(true);
    expect(q.plantCount(PLANT_KEYS.coal)).toBe(0);
    expect(q.capacity()).toBeCloseTo(150 * ageFactor(45.5, 50), 6);
  });
});

describe('power lines', () => {
  it('builds lines on open land and charges ¤5 per tile', () => {
    const r = rig();
    const before = r.sim.treasury.funds;
    const res = r.line(10, 10, 12, 10);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data).toEqual({ built: 3 });
    expect(r.sim.treasury.funds).toBe(before - 15);
    const lines = r.sim.world.layer(POWER_LAYERS.lines).data;
    for (let x = 10; x <= 12; x++) {
      expect(lines[r.idx(x, 10)]).toBe(1);
      expect(r.sim.world.surface.data[r.idx(x, 10)]).toBe(SURFACE_POWER_LINE);
    }
    const again = r.line(10, 10, 12, 10);
    expect(again.ok).toBe(false);
  });

  it('crosses roads only at a right angle', () => {
    const r = rig();
    for (let y = 5; y <= 15; y++) r.sim.world.surface.data[r.idx(20, y)] = 10;
    const across = r.line(18, 10, 22, 10);
    expect(across.ok).toBe(true);
    if (across.ok) expect(across.data.built).toBe(5);
    expect(r.sim.world.surface.data[r.idx(20, 10)]).toBe(10);
    expect(r.sim.world.layer(POWER_LAYERS.lines).data[r.idx(20, 10)]).toBe(1);

    const along = r.line(20, 3, 20, 7);
    expect(along.ok).toBe(true);
    if (along.ok) expect(along.data.built).toBe(2);
    const onlyRoad = r.line(20, 12, 20, 14);
    expect(onlyRoad.ok).toBe(false);
    if (!onlyRoad.ok) expect(onlyRoad.error).toMatch(/right angle/);

    r.sim.world.surface.data[r.idx(30, 30)] = 13;
    const blocked = r.line(29, 30, 31, 30);
    expect(blocked.ok).toBe(true);
    if (blocked.ok) expect(blocked.data.built).toBe(2);
    expect(r.sim.world.layer(POWER_LAYERS.lines).data[r.idx(30, 30)]).toBe(0);
  });

  it('computes the line axis and the crossing rule', () => {
    const size = 10;
    expect(lineAxisAt([11, 12, 13], 1, size)).toBe('h');
    expect(lineAxisAt([2, 12, 22], 1, size)).toBe('v');
    expect(lineAxisAt([11, 12, 22], 1, size)).toBe('corner');
    expect(lineAxisAt([55], 0, size)).toBeNull();
    const kinds = new Map<number, number>([
      [45, 10],
      [55, 10],
      [65, 10],
    ]);
    const kindAt = (j: number): number => kinds.get(j) ?? 0;
    expect(crossingAllowed(55, 'h', size, kindAt)).toBe(true);
    expect(crossingAllowed(55, 'v', size, kindAt)).toBe(false);
    expect(crossingAllowed(55, 'corner', size, kindAt)).toBe(false);
    expect(crossingAllowed(55, null, size, kindAt)).toBe(true);
  });

  it('re-claims the tile when a road carrying a line is bulldozed', () => {
    const r = rig();
    for (let y = 5; y <= 15; y++) r.sim.world.surface.data[r.idx(20, y)] = 10;
    r.line(18, 10, 22, 10);
    r.line(18, 12, 22, 12);
    const lines = r.sim.world.layer(POWER_LAYERS.lines).data;
    r.sim.clearSurface(r.idx(20, 10), 'bulldoze');
    expect(r.sim.world.surface.data[r.idx(20, 10)]).toBe(SURFACE_POWER_LINE);
    expect(lines[r.idx(20, 10)]).toBe(1);
    r.sim.clearSurface(r.idx(20, 12), 'fire');
    expect(lines[r.idx(20, 12)]).toBe(0);
    r.sim.clearSurface(r.idx(18, 10), 'bulldoze');
    expect(lines[r.idx(18, 10)]).toBe(0);
    expect(r.sim.world.surface.data[r.idx(18, 10)]).toBe(0);
  });
});

describe('power flow', () => {
  it('flows through lines and structures to consumers', () => {
    const r = rig();
    r.place(PLANT_KEYS.coal, 2, 2);
    r.line(6, 3, 12, 3);
    const near = r.sim.structures.place(HOUSE.key, 13, 3) as { id: number; state: number };
    const far = r.sim.structures.place(HOUSE.key, 40, 40) as { id: number; state: number };
    r.sim.run(1);
    const q = r.sim.queries.get(PowerQ);
    expect(q.isPowered(r.idx(13, 3))).toBe(true);
    expect(q.isPowered(r.idx(9, 3))).toBe(true);
    expect(q.isPowered(r.idx(3, 3))).toBe(true);
    expect(near.state & S_NO_POWER).toBe(0);
    expect(far.state & S_NO_POWER).toBe(S_NO_POWER);
    expect(q.isPowered(r.idx(40, 40))).toBe(false);
    expect(q.demand()).toBeCloseTo(10, 6);
    const stats = r.sim.models.get(PowerModels.Stats)!;
    expect(stats.capacityMW).toBe(220);
    expect(stats.plants).toHaveLength(1);
  });

  it('flows through zoned tiles', () => {
    const r = rig();
    r.place(PLANT_KEYS.coal, 2, 2);
    for (let x = 6; x <= 20; x++) r.zones.set(r.idx(x, 3), 1);
    const house = r.sim.structures.place(HOUSE.key, 21, 3) as { state: number };
    r.sim.run(1);
    expect(house.state & S_NO_POWER).toBe(0);
    expect(r.sim.queries.get(PowerQ).isPowered(r.idx(10, 3))).toBe(true);
    r.zones.delete(r.idx(12, 3));
    r.sim.run(12);
    expect(house.state & S_NO_POWER).toBe(S_NO_POWER);
    expect(r.sim.models.get(PowerModels.Stats)!.unpoweredTiles).toBeGreaterThan(0);
  });

  it('keeps separate components apart and serves consumers in BFS order', () => {
    const r = rig();
    r.place(PLANT_KEYS.coal, 40, 40); // a big plant that is not connected to the small grid
    r.place(PLANT_KEYS.wind, 5, 20); // 6.75 MW
    r.line(6, 20, 20, 20);
    const a = r.sim.structures.place(HOUSE.key, 9, 21) as { id: number; state: number };
    const b = r.sim.structures.place(HOUSE.key, 16, 21) as { id: number; state: number };
    r.sim.run(1);
    const q = r.sim.queries.get(PowerQ);
    expect(a.state & S_NO_POWER).toBe(0);
    expect(b.state & S_NO_POWER).toBe(S_NO_POWER);
    expect(q.isPowered(r.idx(9, 21))).toBe(true);
    expect(q.isPowered(r.idx(16, 21))).toBe(false);
    expect(q.isPowered(r.idx(20, 20))).toBe(false);
    expect(q.isPowered(r.idx(41, 41))).toBe(true);
    // A second turbine in the same component covers both houses.
    r.place(PLANT_KEYS.wind, 5, 21);
    r.sim.run(1);
    expect(b.state & S_NO_POWER).toBe(0);
    expect(q.isPowered(r.idx(20, 20))).toBe(true);
  });

  it('sets S_NO_POWER only on structures that draw power', () => {
    const r = rig();
    const shed = r.sim.structures.place(SHED.key, 30, 30) as { state: number };
    const house = r.sim.structures.place(HOUSE.key, 32, 30) as { state: number };
    r.sim.run(1);
    expect(shed.state & S_NO_POWER).toBe(0);
    expect(house.state & S_NO_POWER).toBe(S_NO_POWER);
  });

  it('recomputes right after a structure is removed', () => {
    const r = rig();
    const plant = r.place(PLANT_KEYS.coal, 2, 2);
    r.line(6, 3, 12, 3);
    const house = r.sim.structures.place(HOUSE.key, 13, 3) as { state: number };
    r.sim.run(1);
    expect(house.state & S_NO_POWER).toBe(0);
    r.sim.structures.remove(plant, 'bulldoze');
    r.sim.run(1);
    expect(house.state & S_NO_POWER).toBe(S_NO_POWER);
  });
});

describe('power persistence', () => {
  const build = (seed: number): Rig => {
    const r = rig({ seed });
    r.place(PLANT_KEYS.coal, 2, 2);
    r.place(PLANT_KEYS.solar, 2, 30);
    r.line(6, 3, 20, 3);
    for (let x = 21; x <= 30; x++) r.zones.set(r.idx(x, 3), 1);
    r.sim.structures.place(HOUSE.key, 31, 3);
    r.sim.structures.place(HOUSE.key, 50, 50);
    return r;
  };

  it('round-trips through save and load', () => {
    const a = build(5);
    runMonths(a.sim, 4);
    a.line(5, 30, 5, 40);
    const save = structuredClone(a.sim.save());
    const hash = a.sim.hash();
    const b = rig({ seed: 5 });
    for (let x = 21; x <= 30; x++) b.zones.set(b.idx(x, 3), 1);
    b.sim.load(save);
    expect(b.sim.hash()).toBe(hash);
    runMonths(a.sim, 3);
    runMonths(b.sim, 3);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(b.sim.queries.get(PowerQ).isPowered(b.idx(31, 3))).toBe(true);
  });

  it('is deterministic', () => {
    const a = build(9);
    const b = build(9);
    runMonths(a.sim, 14);
    runMonths(b.sim, 14);
    expect(a.sim.hash()).toBe(b.sim.hash());
  });
});
