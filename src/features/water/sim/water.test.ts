import { describe, expect, it } from 'vitest';
import type { CommandResult } from '@core/bus';
import { S_NO_POWER, S_NO_WATER, WATER_FRESH, WATER_SALT, type Structure, type StructureDef } from '@core/grid';
import { CoreCommands, CoreEvents, createTestSim, runMonths, type SimCore } from '@core/sim';
import { pumpOutput, seasonFactor, TOWER_RELEASE, TOWER_STORAGE, updateTowers } from '../config';
import { WATER_DEFS, WATER_LAYERS, WaterCommands, WaterModels, WaterQ } from '../contracts';
import { registerSim } from './register';

const HOUSE: StructureDef = { key: 'test.house', owner: 'test', name: 'House', category: 'test', w: 1, h: 1, cost: 0, waterUse: 400 };

interface Rig {
  sim: SimCore;
  idx(x: number, y: number): number;
  pipe(x0: number, x1: number, y: number): CommandResult<{ built: number }>;
  place(key: string, x: number, y: number): Structure;
  house(x: number, y: number, use?: number): Structure;
}

function rig(seed = 12345): Rig {
  const sim = createTestSim({
    size: 64,
    seed,
    funds: 1_000_000,
    startYear: 2000,
    register: (s) => {
      registerSim(s);
      s.structures.define(HOUSE);
    },
  });
  const idx = (x: number, y: number): number => sim.world.idx(x, y);
  const pipe = (x0: number, x1: number, y: number): CommandResult<{ built: number }> => {
    const tiles: number[] = [];
    for (let x = x0; x <= x1; x++) tiles.push(idx(x, y));
    return sim.commands.execute(WaterCommands.Pipe, { tiles });
  };
  const place = (key: string, x: number, y: number): Structure => {
    const r = sim.commands.execute(CoreCommands.PlaceStructure, { key, x, y });
    if (!r.ok) throw new Error(`place ${key}: ${r.error}`);
    return sim.structures.get(r.data.id)!;
  };
  const house = (x: number, y: number, use = 400): Structure => {
    const s = sim.structures.place(HOUSE.key, x, y, { waterUse: use });
    if (typeof s === 'string') throw new Error(s);
    return s;
  };
  return { sim, idx, pipe, place, house };
}

describe('water rules', () => {
  it('applies the seasons to pumps', () => {
    expect(seasonFactor(0)).toBe(1);
    expect(seasonFactor(2)).toBe(1.2);
    expect(seasonFactor(4)).toBe(1.2);
    expect(seasonFactor(5)).toBe(0.8);
    expect(seasonFactor(7)).toBe(0.8);
    expect(seasonFactor(8)).toBe(1);
    expect(pumpOutput(false, 0)).toBe(600);
    expect(pumpOutput(true, 0)).toBe(1800);
    expect(pumpOutput(true, 3)).toBe(2160);
    expect(pumpOutput(false, 6)).toBe(480);
  });

  it('buffers surplus in towers and releases at most 800 a month', () => {
    expect(updateTowers([0, 0], 1000, 400)).toEqual([600, 0]);
    expect(updateTowers([3900, 0], 1000, 400)).toEqual([TOWER_STORAGE, 500]);
    expect(updateTowers([3000, 3000], 0, 1000)).toEqual([3000 - TOWER_RELEASE, 2800]);
    expect(updateTowers([300], 500, 1000)).toEqual([0]);
  });
});

describe('water supply', () => {
  it('triples a pump beside fresh water and follows the seasons', () => {
    const r = rig();
    r.place(WATER_DEFS.pump, 10, 10);
    const q = r.sim.queries.get(WaterQ);
    expect(q.supply()).toBe(600);
    const b = rig();
    b.sim.world.water.data[b.idx(11, 11)] = WATER_FRESH;
    b.place(WATER_DEFS.pump, 10, 10);
    const qb = b.sim.queries.get(WaterQ);
    expect(qb.supply()).toBe(1800);
    runMonths(b.sim, 2); // March
    expect(qb.supply()).toBe(2160);
    runMonths(b.sim, 4); // July
    expect(qb.supply()).toBe(1440);
  });

  it('idles pumps without power', () => {
    const r = rig();
    const pump = r.place(WATER_DEFS.pump, 10, 10);
    pump.state |= S_NO_POWER;
    expect(r.sim.queries.get(WaterQ).supply()).toBe(0);
  });

  it('places desalination plants only on the sea shore', () => {
    const r = rig();
    r.sim.world.water.data[r.idx(13, 10)] = WATER_FRESH;
    const fresh = r.sim.commands.execute(CoreCommands.PlaceStructure, { key: WATER_DEFS.desalination, x: 10, y: 10 });
    expect(fresh.ok).toBe(false);
    r.sim.world.water.data[r.idx(13, 11)] = WATER_SALT;
    r.place(WATER_DEFS.desalination, 10, 10);
    expect(r.sim.queries.get(WaterQ).supply()).toBe(2400);
  });
});

describe('water flow', () => {
  it('flows through pipes and structures and marks dry consumers', () => {
    const r = rig();
    r.place(WATER_DEFS.pump, 5, 5);
    r.pipe(6, 12, 5);
    const near = r.house(13, 5, 200);
    const touching = r.house(14, 5, 200);
    const far = r.house(40, 40, 400);
    r.sim.run(1);
    const q = r.sim.queries.get(WaterQ);
    expect(q.isWatered(r.idx(13, 5))).toBe(true);
    expect(q.isWatered(r.idx(14, 5))).toBe(true);
    expect(q.isWatered(r.idx(9, 5))).toBe(true);
    expect(near.state & S_NO_WATER).toBe(0);
    expect(touching.state & S_NO_WATER).toBe(0);
    expect(far.state & S_NO_WATER).toBe(S_NO_WATER);
    expect(r.sim.models.get(WaterModels.Stats)).toEqual({ supply: 600, demand: 800, dryTiles: 1 });
  });

  it('serves consumers in BFS order when supply runs short', () => {
    const r = rig();
    r.place(WATER_DEFS.pump, 5, 5);
    r.pipe(6, 20, 5);
    const a = r.house(8, 6, 400);
    const b = r.house(15, 6, 400);
    r.sim.run(1);
    expect(a.state & S_NO_WATER).toBe(0);
    expect(b.state & S_NO_WATER).toBe(S_NO_WATER);
    expect(r.sim.queries.get(WaterQ).isWatered(r.idx(20, 5))).toBe(false);
    const notices: string[] = [];
    r.sim.events.on(CoreEvents.Notice, (n) => notices.push(n.text));
    runMonths(r.sim, 1);
    expect(notices.some((t) => t.startsWith('Water shortage'))).toBe(true);
  });

  it('buffers water in towers across months', () => {
    const r = rig();
    runMonths(r.sim, 8); // September: no seasonal change for the next five months
    r.place(WATER_DEFS.pump, 5, 5);
    r.pipe(6, 10, 5);
    const tower = r.place(WATER_DEFS.tower, 11, 5);
    const house = r.house(13, 5, 400);
    runMonths(r.sim, 1); // October
    expect(tower.value).toBe(200);
    runMonths(r.sim, 2); // December
    expect(tower.value).toBe(600);
    house.waterUse = 900;
    runMonths(r.sim, 1); // January: 300 released
    expect(tower.value).toBe(300);
    expect(house.state & S_NO_WATER).toBe(0);
    runMonths(r.sim, 1); // February: the tower runs empty
    expect(tower.value).toBe(0);
    expect(house.state & S_NO_WATER).toBe(S_NO_WATER);
  });
});

describe('pipes', () => {
  it('lays pipes for ¤4 a tile and removes them', () => {
    const r = rig();
    const before = r.sim.treasury.funds;
    const built = r.pipe(10, 14, 10);
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.data.built).toBe(5);
    expect(r.sim.treasury.funds).toBe(before - 20);
    const layer = r.sim.world.layer(WATER_LAYERS.pipes).data;
    expect(layer[r.idx(12, 10)]).toBe(1);
    expect(r.pipe(10, 14, 10).ok).toBe(false);
    const removed = r.sim.commands.execute(WaterCommands.RemovePipes, { tiles: [r.idx(12, 10), r.idx(13, 10), r.idx(30, 30)] });
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.data.removed).toBe(2);
    expect(layer[r.idx(12, 10)]).toBe(0);
    expect(layer[r.idx(11, 10)]).toBe(1);
    expect(r.sim.commands.execute(WaterCommands.RemovePipes, { tiles: [r.idx(30, 30)] }).ok).toBe(false);
  });

  it('cuts supply when a pipe is removed', () => {
    const r = rig();
    r.place(WATER_DEFS.pump, 5, 5);
    r.pipe(6, 12, 5);
    const house = r.house(13, 5);
    r.sim.run(1);
    expect(house.state & S_NO_WATER).toBe(0);
    r.sim.commands.execute(WaterCommands.RemovePipes, { tiles: [r.idx(9, 5)] });
    r.sim.run(1);
    expect(house.state & S_NO_WATER).toBe(S_NO_WATER);
  });
});

describe('water persistence', () => {
  const build = (seed: number): Rig => {
    const r = rig(seed);
    r.place(WATER_DEFS.pump, 5, 5);
    r.pipe(6, 10, 5);
    r.place(WATER_DEFS.tower, 11, 5);
    r.house(13, 5, 300);
    r.house(30, 30, 300);
    return r;
  };

  it('round-trips through save and load', () => {
    const a = build(3);
    runMonths(a.sim, 5);
    a.pipe(14, 29, 5);
    const save = structuredClone(a.sim.save());
    const hash = a.sim.hash();
    const b = rig(3);
    b.sim.load(save);
    expect(b.sim.hash()).toBe(hash);
    const tower = [...b.sim.structures.ofKey(WATER_DEFS.tower)][0]!;
    expect(tower.value).toBeGreaterThan(0);
    runMonths(a.sim, 4);
    runMonths(b.sim, 4);
    expect(b.sim.hash()).toBe(a.sim.hash());
  });

  it('is deterministic', () => {
    const a = build(4);
    const b = build(4);
    runMonths(a.sim, 13);
    runMonths(b.sim, 13);
    expect(a.sim.hash()).toBe(b.sim.hash());
  });
});
