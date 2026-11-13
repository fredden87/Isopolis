import { describe, expect, it } from 'vitest';
import { ok } from '@core/bus';
import { SURFACE_NONE, SURFACE_RUBBLE, WATER_SALT, type StructureDef } from '@core/grid';
import { CoreEvents, createTestSim, type SimCore } from '@core/sim';
import { DisastersCommands } from '@features/disasters/contracts';
import { ZoningCommands, ZoningQ, ZONING_LAYERS } from '@features/zoning/contracts';
import { BulldozerCommands } from '../contracts';
import { registerSim } from './register';

const HOUSE: StructureDef = { key: 'test.house', owner: 'test', name: 'House', category: 'test', w: 1, h: 1, cost: 0 };
const BIG: StructureDef = { key: 'test.big', owner: 'test', name: 'Big', category: 'test', w: 2, h: 3, cost: 0 };
const FORT: StructureDef = { key: 'test.fort', owner: 'test', name: 'Fort', category: 'military', w: 2, h: 2, cost: 0, protected: true };

interface Harness {
  sim: SimCore;
  fires: Array<{ kind: string; tile?: number }>;
  dezoned: number[][];
}

function setup(funds = 10000): Harness {
  const fires: Harness['fires'] = [];
  const dezoned: number[][] = [];
  const sim = createTestSim({
    size: 64,
    funds,
    register: (s) => {
      registerSim(s);
      s.world.surfaces.define({ id: 10, key: 'transport.road', owner: 'transport', name: 'Road', bulldozeCost: 2, crossable: true });
      s.structures.define([HOUSE, BIG, FORT]);
      const zone = s.world.addLayer<Uint8Array>({ id: ZONING_LAYERS.zone, type: 'u8', sync: true });
      s.queries.provide(ZoningQ, { zoneAt: (i) => zone.get(i), zonedTiles: () => [], vacantTiles: () => 0 });
      s.commands.handle(ZoningCommands.Dezone, ({ tiles }) => {
        dezoned.push([...tiles]);
        let n = 0;
        for (const i of tiles) if (zone.set(i, 0)) n++;
        return ok({ dezoned: n });
      });
      s.commands.handle(DisastersCommands.Trigger, (p) => {
        fires.push(p);
        return ok({ tile: p.tile ?? 0 });
      });
    },
  });
  return { sim, fires, dezoned };
}

const place = (sim: SimCore, key: string, x: number, y: number): number => {
  const s = sim.structures.place(key, x, y);
  if (typeof s === 'string') throw new Error(s);
  return s.id;
};

describe('bulldozer', () => {
  it('removes a whole structure once for ¤3 per footprint tile', () => {
    const { sim } = setup();
    const id = place(sim, 'test.big', 10, 10);
    const w = sim.world;
    const r = sim.commands.execute(BulldozerCommands.Clear, { tiles: [w.idx(10, 10), w.idx(11, 12), w.idx(10, 11)] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.cost).toBe(18);
      expect(r.data.cleared).toBe(1);
    }
    expect(sim.structures.get(id)).toBeUndefined();
    expect(w.surface.data[w.idx(10, 10)]).toBe(SURFACE_NONE);
    expect(sim.treasury.funds).toBe(10000 - 18);
  });

  it('refuses protected structures', () => {
    const { sim } = setup();
    const id = place(sim, 'test.fort', 20, 20);
    const r = sim.commands.execute(BulldozerCommands.Clear, { tiles: [sim.world.idx(20, 20)] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('This building cannot be demolished');
    expect(sim.structures.get(id)).toBeDefined();
    expect(sim.treasury.funds).toBe(10000);
  });

  it('clears networks, rubble and trees at their prices and de-zones empty zoned land for free', () => {
    const { sim, dezoned } = setup();
    const w = sim.world;
    const road = w.idx(5, 5);
    const rubble = w.idx(6, 5);
    const trees = w.idx(7, 5);
    const zoned = w.idx(8, 5);
    w.surface.set(road, 10);
    w.surface.set(rubble, SURFACE_RUBBLE);
    w.trees.set(trees, 3);
    w.layer(ZONING_LAYERS.zone).set(zoned, 1);
    const cleared: number[] = [];
    sim.events.on(CoreEvents.TileCleared, (e) => cleared.push(e.i));
    const r = sim.commands.execute(BulldozerCommands.Clear, { tiles: [road, rubble, trees, zoned, w.idx(9, 5)] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.cost).toBe(2 + 1 + 2);
      expect(r.data.cleared).toBe(4);
    }
    expect(w.surface.data[road]).toBe(SURFACE_NONE);
    expect(w.surface.data[rubble]).toBe(SURFACE_NONE);
    expect(w.trees.data[trees]).toBe(0);
    expect(w.layer(ZONING_LAYERS.zone).get(zoned)).toBe(0);
    expect(dezoned).toEqual([[zoned]]);
    expect(cleared).toEqual([road]);
    expect(sim.treasury.funds).toBe(10000 - 5);
  });

  it('skips water and reports when there is nothing to clear', () => {
    const { sim } = setup();
    const w = sim.world;
    const sea = w.idx(1, 1);
    w.water.set(sea, WATER_SALT);
    w.trees.set(sea, 2);
    const r = sim.commands.execute(BulldozerCommands.Clear, { tiles: [sea, w.idx(2, 1)] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('Nothing to clear here');
    expect(w.trees.data[sea]).toBe(2);
  });

  it('changes nothing when the city cannot pay', () => {
    const { sim } = setup(10);
    const id = place(sim, 'test.big', 10, 10);
    const w = sim.world;
    w.trees.set(w.idx(30, 30), 1);
    const r = sim.commands.execute(BulldozerCommands.Clear, { tiles: [w.idx(10, 10), w.idx(30, 30)] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('Not enough funds');
    expect(sim.structures.get(id)).toBeDefined();
    expect(w.trees.data[w.idx(30, 30)]).toBe(1);
    expect(sim.treasury.funds).toBe(10);
    const blast = sim.commands.execute(BulldozerCommands.Blast, { i: w.idx(10, 10) });
    expect(blast.ok).toBe(false);
    expect(sim.structures.get(id)).toBeDefined();
  });

  it('blasts everything touching the 3x3 around the tile into rubble', () => {
    const { sim } = setup();
    const w = sim.world;
    const inside = [
      [29, 29],
      [30, 29],
      [31, 29],
      [30, 30],
      [31, 30],
      [30, 31],
    ].map(([x, y]) => place(sim, 'test.house', x!, y!));
    const big = place(sim, 'test.big', 28, 30);
    const outside = place(sim, 'test.house', 32, 30);
    const fort = place(sim, 'test.fort', 25, 25);
    w.surface.set(w.idx(31, 31), 10);
    const r = sim.commands.execute(BulldozerCommands.Blast, { i: w.idx(30, 30) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.cost).toBe(50);
      expect(r.data.destroyed).toBe(8);
    }
    for (const id of [...inside, big]) expect(sim.structures.get(id)).toBeUndefined();
    expect(sim.structures.get(outside)).toBeDefined();
    expect(sim.structures.get(fort)).toBeDefined();
    expect(w.surface.data[w.idx(30, 30)]).toBe(SURFACE_RUBBLE);
    expect(w.surface.data[w.idx(31, 31)]).toBe(SURFACE_RUBBLE);
    expect(sim.treasury.funds).toBe(10000 - 50);
  });

  it('starts a fire with about one blast in three', () => {
    const { sim, fires } = setup(100000);
    const tile = sim.world.idx(40, 40);
    for (let k = 0; k < 40; k++) expect(sim.commands.execute(BulldozerCommands.Blast, { i: tile }).ok).toBe(true);
    expect(fires.length).toBeGreaterThan(2);
    expect(fires.length).toBeLessThan(30);
    for (const f of fires) expect(f).toEqual({ kind: 'fire', tile });
  });
});
