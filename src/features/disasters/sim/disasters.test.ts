import { describe, expect, it } from 'vitest';
import { S_BURNING, S_DISABLED, WATER_SALT, type Structure, type StructureDef } from '@core/grid';
import { createTestSim, type SimCore } from '@core/sim';
import { CrimeQ } from '@features/crime/contracts';
import { PopulationQ } from '@features/population/contracts';
import { PortsQ } from '@features/ports/contracts';
import { ServicesQ, type ServiceKind } from '@features/services/contracts';
import { DISASTER_LAYERS, DisastersCommands, DisastersEvents, DisastersModels, DisastersQ, type DisasterKind } from '../contracts';
import type { DisasterEngine } from './engine';
import { registerSim } from './register';
import { monthlyChance, randomAllowed, yearlyChance, type ChanceContext } from './state';

const HOUSE: StructureDef = { key: 'test.house', owner: 'test', name: 'House', category: 'zone', w: 1, h: 1, cost: 0, flammability: 100, pop: 10 };
const NUKE: StructureDef = { key: 'power.nuclear', owner: 'power', name: 'Nuclear', category: 'plant', w: 4, h: 4, cost: 0 };
const ORBITAL: StructureDef = { key: 'power.orbital', owner: 'power', name: 'Orbital', category: 'plant', w: 4, h: 4, cost: 0 };

interface Fakes {
  fireCover: number;
  policeCover: number;
  stations: Record<ServiceKind, number>;
  airport: number;
  population: number;
  crime: number;
  unemployment: number;
}

interface Harness {
  sim: SimCore;
  engine: DisasterEngine;
  fakes: Fakes;
  started: Array<{ kind: DisasterKind; tile: number }>;
  ended: DisasterKind[];
  effects: Array<{ effect: string; tile: number; power: number }>;
}

function setup(over: Partial<Fakes> = {}): Harness {
  const fakes: Fakes = {
    fireCover: 0,
    policeCover: 0,
    stations: { fire: 0, police: 0, health: 0, education: 0 },
    airport: -1,
    population: 0,
    crime: 0,
    unemployment: 0,
    ...over,
  };
  const started: Harness['started'] = [];
  const ended: Harness['ended'] = [];
  const effects: Harness['effects'] = [];
  let engine: DisasterEngine | null = null;
  const sim = createTestSim({
    size: 64,
    funds: 100000,
    register: (s) => {
      engine = registerSim(s);
      s.structures.define([HOUSE, NUKE, ORBITAL]);
      s.queries.provide(ServicesQ, {
        coverage: (kind) => (kind === 'fire' ? fakes.fireCover : kind === 'police' ? fakes.policeCover : 0),
        cityCoverage: (kind) => (kind === 'fire' ? fakes.fireCover / 255 : 0),
        stationCount: (kind) => fakes.stations[kind],
        prisonLoad: () => 0,
        culture: () => 0,
      });
      s.queries.provide(PortsQ, {
        seaportCapacity: () => 0,
        airportCapacity: () => 0,
        hasSeaport: () => false,
        hasAirport: () => fakes.airport >= 0,
        hasMilitaryBase: () => false,
        airportTile: () => fakes.airport,
      });
      s.queries.provide(PopulationQ, {
        total: () => fakes.population,
        jobsCommercial: () => 0,
        jobsIndustrial: () => 0,
        jobsPublic: () => 0,
        workforce: () => 0,
        unemployment: () => fakes.unemployment,
        lifeExpectancy: () => 70,
        education: () => 100,
      });
      s.queries.provide(CrimeQ, { at: () => fakes.crime, average: () => fakes.crime });
      s.events.on(DisastersEvents.Started, (e) => started.push(e));
      s.events.on(DisastersEvents.Ended, (e) => ended.push(e.kind));
      s.events.on(DisastersEvents.Effect, (e) => effects.push(e));
    },
  });
  if (!engine) throw new Error('engine not registered');
  return { sim, engine, fakes, started, ended, effects };
}

/** One disaster step is two ticks. */
const steps = (sim: SimCore, n: number): void => sim.run(n * 2);

function house(sim: SimCore, x: number, y: number): number {
  const s = sim.structures.place('test.house', x, y);
  if (typeof s === 'string') throw new Error(s);
  return s.id;
}

function block(sim: SimCore, x0: number, y0: number, x1: number, y1: number): number[] {
  const ids: number[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ids.push(house(sim, x, y));
  return ids;
}

function fillLand(sim: SimCore): number {
  let n = 0;
  const w = sim.world;
  for (let y = 0; y < w.size; y++) {
    for (let x = 0; x < w.size; x++) {
      const i = w.idx(x, y);
      if (w.isWater(i) || w.structure.data[i]) continue;
      if (typeof sim.structures.place('test.house', x, y) !== 'string') n++;
    }
  }
  return n;
}

const burningTiles = (sim: SimCore): number => Array.from(sim.world.layer(DISASTER_LAYERS.fire).data).filter((v) => v > 0).length;

/** A sea along the west edge: tiles x 0..3 are salt water, the land east of it is dry. */
function westSea(sim: SimCore): void {
  const w = sim.world;
  for (let cy = 0; cy <= w.size; cy++) for (let cx = 0; cx <= 4; cx++) w.heights.data[w.cornerIdx(cx, cy)] = 1;
  for (let y = 0; y < w.size; y++) {
    for (let x = 0; x <= 3; x++) {
      w.water.data[w.idx(x, y)] = WATER_SALT;
      w.waterLevel.data[w.idx(x, y)] = 2;
    }
  }
}

describe('fire', () => {
  it('spreads between buildings without fire coverage and burns them down', () => {
    const { sim, started, ended } = setup();
    const ids = block(sim, 20, 20, 28, 28);
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'fire', tile: sim.world.idx(24, 24) });
    expect(r.ok).toBe(true);
    expect(started).toEqual([{ kind: 'fire', tile: sim.world.idx(24, 24) }]);
    expect(sim.queries.get(DisastersQ).isBurning(sim.world.idx(24, 24))).toBe(true);
    steps(sim, 3);
    const origin = sim.structures.at(sim.world.idx(24, 24));
    expect(origin && origin.state & S_BURNING).toBeTruthy();
    expect(origin!.hp).toBeLessThan(100);
    steps(sim, 57);
    const gone = ids.filter((id) => !sim.structures.get(id)).length;
    expect(gone).toBeGreaterThanOrEqual(2);
    steps(sim, 2100);
    expect(burningTiles(sim)).toBe(0);
    expect(ended).toContain('fire');
    expect(sim.queries.get(DisastersQ).activeCount()).toBe(0);
  });

  it('is put out quickly by strong fire coverage', () => {
    const h = setup({ fireCover: 255 });
    block(h.sim, 20, 20, 28, 28);
    h.sim.commands.execute(DisastersCommands.Trigger, { kind: 'fire', tile: h.sim.world.idx(24, 24) });
    steps(h.sim, 1);
    expect(burningTiles(h.sim)).toBe(0);
    expect(h.ended).toEqual(['fire']);
    expect(h.sim.structures.at(h.sim.world.idx(24, 24))?.hp).toBe(100);

    const g = setup({ fireCover: 200 });
    block(g.sim, 20, 20, 28, 28);
    g.sim.commands.execute(DisastersCommands.Trigger, { kind: 'fire', tile: g.sim.world.idx(24, 24) });
    steps(g.sim, 1);
    expect(burningTiles(g.sim)).toBeGreaterThan(0);
    steps(g.sim, 3);
    expect(burningTiles(g.sim)).toBe(0);
  });

  it('is fought by dispatched fire crews', () => {
    const { sim, engine, ended } = setup({ stations: { fire: 1, police: 0, health: 0, education: 0 } });
    const tile = sim.world.idx(40, 40);
    const id = house(sim, 40, 40);
    sim.commands.execute(DisastersCommands.Trigger, { kind: 'fire', tile });
    const d = sim.commands.execute(DisastersCommands.Dispatch, { unit: 'fire', tile });
    expect(d.ok && d.data.units).toBe(1);
    steps(sim, 6);
    expect(burningTiles(sim)).toBe(0);
    expect(ended).toEqual(['fire']);
    const s = sim.structures.get(id);
    expect(s).toBeDefined();
    expect(s!.hp).toBeGreaterThan(80);
    expect(s!.state & S_BURNING).toBe(0);
    // The crew returns once nothing is burning.
    expect(engine.state.units).toEqual([]);

    const control = setup();
    const lone = house(control.sim, 40, 40);
    control.sim.commands.execute(DisastersCommands.Trigger, { kind: 'fire', tile });
    steps(control.sim, 30);
    expect(control.sim.structures.get(lone)).toBeUndefined();
    steps(control.sim, 20);
    expect(burningTiles(control.sim)).toBe(0);
  });

  it('limits dispatched units to the working stations', () => {
    const { sim, engine } = setup({ stations: { fire: 2, police: 0, health: 0, education: 0 } });
    const w = sim.world;
    expect(sim.commands.execute(DisastersCommands.Dispatch, { unit: 'fire', tile: w.idx(1, 1) }).ok).toBe(false);
    block(sim, 10, 10, 12, 12);
    sim.commands.execute(DisastersCommands.Trigger, { kind: 'fire', tile: w.idx(11, 11) });
    const counts = [w.idx(5, 5), w.idx(6, 6), w.idx(7, 7)].map((tile) => {
      const r = sim.commands.execute(DisastersCommands.Dispatch, { unit: 'fire', tile });
      return r.ok ? r.data.units : -1;
    });
    expect(counts).toEqual([1, 2, 2]);
    expect(engine.state.units.map((u) => u.tile)).toEqual([w.idx(6, 6), w.idx(7, 7)]);
    expect(sim.commands.execute(DisastersCommands.Dispatch, { unit: 'police', tile: w.idx(5, 5) }).ok).toBe(false);
    const model = sim.models.get(DisastersModels.State);
    expect(model?.units.length).toBe(2);
    expect(model?.available).toEqual({ fire: 2, police: 0 });
  });
});

describe('flood', () => {
  it('rises over the low shore, disables and destroys buildings, then recedes', () => {
    const { sim, started, ended } = setup();
    const w = sim.world;
    for (let cy = 0; cy <= w.size; cy++) {
      for (let cx = 0; cx <= w.size; cx++) w.heights.data[w.cornerIdx(cx, cy)] = cx <= 3 ? 1 : cx <= 8 ? 2 : 4;
    }
    for (let y = 0; y < w.size; y++) {
      for (let x = 0; x <= 2; x++) {
        w.water.data[w.idx(x, y)] = WATER_SALT;
        w.waterLevel.data[w.idx(x, y)] = 2;
      }
    }
    const ids = block(sim, 4, 10, 7, 19);
    expect(ids.length).toBe(40);
    const flood = w.layer(DISASTER_LAYERS.flood);
    const wetCount = (): number => Array.from(flood.data).filter((v) => v > 0).length;
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'flood', tile: w.idx(2, 15) });
    expect(r.ok && r.data.tile).toBe(w.idx(2, 15));
    expect(started.map((s) => s.kind)).toEqual(['flood']);
    const first = wetCount();
    expect(first).toBeGreaterThan(0);
    expect(flood.get(w.idx(3, 15))).toBeGreaterThan(0);
    expect(flood.get(w.idx(6, 15))).toBe(0);
    steps(sim, 6);
    expect(wetCount()).toBeGreaterThan(first);
    expect(flood.get(w.idx(6, 15))).toBeGreaterThan(0);
    expect(flood.get(w.idx(10, 15))).toBe(0);
    for (const id of ids) expect(sim.structures.get(id)!.state & S_DISABLED).toBe(S_DISABLED);
    sim.run(13 * 24);
    expect(wetCount()).toBe(0);
    expect(ended).toContain('flood');
    const survivors = ids.map((id) => sim.structures.get(id)).filter((s): s is Structure => s !== undefined);
    expect(survivors.length).toBeLessThan(40);
    for (const s of survivors) expect(s.state & S_DISABLED).toBe(0);
  });

  it('needs a shore', () => {
    const { sim } = setup();
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'flood' });
    expect(r.ok).toBe(false);
  });
});

describe('moving disasters', () => {
  it('a tornado destroys what lies on its path and then dies out', () => {
    const { sim, ended } = setup();
    const total = fillLand(sim);
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'tornado', tile: sim.world.idx(32, 32) });
    expect(r.ok).toBe(true);
    expect(sim.models.get(DisastersModels.State)?.actors.map((a) => a.kind)).toEqual(['tornado']);
    steps(sim, 120);
    expect(ended).toContain('tornado');
    expect(total - sim.structures.count).toBeGreaterThanOrEqual(10);
    expect(sim.commands.execute(DisastersCommands.Trigger, { kind: 'tornado', tile: sim.world.idx(32, 32) }).ok).toBe(true);
    expect(sim.commands.execute(DisastersCommands.Trigger, { kind: 'tornado', tile: sim.world.idx(10, 10) }).ok).toBe(false);
  });

  it('Mossback wades ashore, tramples a path and returns to the water', () => {
    const { sim, started, ended } = setup();
    westSea(sim);
    const total = fillLand(sim);
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'mossback' });
    expect(r.ok).toBe(true);
    expect(sim.world.isWater(r.ok ? r.data.tile : -1)).toBe(true);
    expect(started.map((s) => s.kind)).toEqual(['mossback']);
    steps(sim, 800);
    expect(ended).toContain('mossback');
    expect(total - sim.structures.count).toBeGreaterThan(0);
  });

  it('a cyclone comes in from the sea, floods the coast and wrecks buildings', () => {
    const { sim, started, ended } = setup();
    westSea(sim);
    const total = fillLand(sim);
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'cyclone' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(sim.world.water.data[r.data.tile]).toBe(WATER_SALT);
    steps(sim, 260);
    expect(ended).toContain('cyclone');
    expect(started.map((s) => s.kind)).toContain('flood');
    expect(total - sim.structures.count).toBeGreaterThan(0);
  });

  it('a cyclone needs an open sea', () => {
    const { sim } = setup();
    expect(sim.commands.execute(DisastersCommands.Trigger, { kind: 'cyclone' }).ok).toBe(false);
  });
});

describe('strikes', () => {
  it('an earthquake destroys a share of buildings and shakes the camera', () => {
    const { sim, effects, ended } = setup();
    const total = fillLand(sim);
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'earthquake', tile: sim.world.idx(32, 32) });
    expect(r.ok).toBe(true);
    const quake = effects.find((e) => e.effect === 'quake');
    expect(quake).toBeDefined();
    expect(quake!.power).toBeGreaterThanOrEqual(5);
    expect(quake!.power).toBeLessThanOrEqual(8);
    expect(total - sim.structures.count).toBeGreaterThan(20);
    steps(sim, 10);
    expect(ended).toContain('earthquake');
  });

  it('a meltdown destroys the plant and contaminates radius 10 for decades', () => {
    const { sim } = setup();
    expect(sim.commands.execute(DisastersCommands.Trigger, { kind: 'meltdown' }).ok).toBe(false);
    const plant = sim.structures.place('power.nuclear', 30, 30);
    if (typeof plant === 'string') throw new Error(plant);
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'meltdown' });
    expect(r.ok).toBe(true);
    expect(sim.structures.get(plant.id)).toBeUndefined();
    const q = sim.queries.get(DisastersQ);
    const w = sim.world;
    const centre = w.idx(32, 32);
    const hot = q.radiationAt(centre);
    expect(hot).toBeGreaterThan(200);
    expect(q.radiationAt(w.idx(36, 32))).toBeGreaterThan(0);
    expect(q.radiationAt(w.idx(44, 32))).toBe(0);
    expect(q.isBurning(w.idx(31, 31))).toBe(true);
    sim.run(12 * 24);
    expect(q.radiationAt(centre)).toBe(hot - 6);
  });

  it('a beam misfire scorches a line of 12 tiles next to the receiver', () => {
    const { sim, effects } = setup();
    expect(sim.commands.execute(DisastersCommands.Trigger, { kind: 'beamMisfire' }).ok).toBe(false);
    const rcv = sim.structures.place('power.orbital', 30, 30);
    if (typeof rcv === 'string') throw new Error(rcv);
    const total = fillLand(sim);
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'beamMisfire' });
    expect(r.ok).toBe(true);
    expect(sim.structures.get(rcv.id)).toBeDefined();
    expect(total + 1 - sim.structures.count).toBe(12);
    const scorched = effects.filter((e) => e.effect === 'scorch');
    expect(scorched.length).toBe(12);
    for (const e of scorched) expect(sim.queries.get(DisastersQ).isBurning(e.tile)).toBe(true);
  });

  it('a plane crashes within 20 tiles of a working airport', () => {
    const none = setup();
    expect(none.sim.commands.execute(DisastersCommands.Trigger, { kind: 'airCrash' }).ok).toBe(false);
    const { sim, effects } = setup({ airport: 32 * 64 + 32 });
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'airCrash' });
    expect(r.ok).toBe(true);
    const crash = effects.find((e) => e.effect === 'crash');
    expect(crash).toBeDefined();
    const w = sim.world;
    expect(Math.hypot(w.xOf(crash!.tile) - 32, w.yOf(crash!.tile) - 32)).toBeLessThanOrEqual(20);
    expect(sim.queries.get(DisastersQ).isBurning(crash!.tile)).toBe(true);
  });
});

describe('riots', () => {
  const ctx: ChanceContext = {
    fireCoverage: 0,
    avgCrime: 50,
    unemployment: 0.05,
    month: 2,
    nuclearPlants: 0,
    orbitalReceivers: 0,
    airport: false,
    shore: false,
    sea: false,
    water: false,
    residents: true,
    flammable: true,
  };

  it('arise only from high crime or unemployment, twice as often in summer', () => {
    expect(yearlyChance('riot', ctx)).toBe(0);
    expect(yearlyChance('riot', { ...ctx, avgCrime: 120 })).toBeCloseTo(0.02);
    expect(yearlyChance('riot', { ...ctx, unemployment: 0.2 })).toBeCloseTo(0.02);
    expect(yearlyChance('riot', { ...ctx, avgCrime: 120, month: 6 })).toBeCloseTo(0.04);
    expect(yearlyChance('riot', { ...ctx, avgCrime: 120, residents: false })).toBe(0);
  });

  it('are quelled by police coverage', () => {
    const { sim, ended } = setup({ policeCover: 255 });
    block(sim, 20, 20, 26, 26);
    expect(sim.commands.execute(DisastersCommands.Trigger, { kind: 'riot' }).ok).toBe(true);
    steps(sim, 2);
    expect(Array.from(sim.world.layer(DISASTER_LAYERS.riot).data).every((v) => v === 0)).toBe(true);
    expect(ended).toContain('riot');
  });

  it('spread among occupied buildings and burn out on their own', () => {
    const { sim, ended } = setup();
    block(sim, 20, 20, 26, 26);
    const r = sim.commands.execute(DisastersCommands.Trigger, { kind: 'riot', tile: sim.world.idx(23, 23) });
    expect(r.ok).toBe(true);
    steps(sim, 2);
    expect(sim.world.layer(DISASTER_LAYERS.riot).get(sim.world.idx(23, 23))).toBeGreaterThan(0);
    steps(sim, 400);
    expect(ended).toContain('riot');
    expect(Array.from(sim.world.layer(DISASTER_LAYERS.riot).data).every((v) => v === 0)).toBe(true);
    expect(sim.commands.execute(DisastersCommands.Trigger, { kind: 'riot', tile: sim.world.idx(1, 1) }).ok).toBe(false);
  });
});

describe('random occurrence', () => {
  const ctx: ChanceContext = {
    fireCoverage: 0,
    avgCrime: 0,
    unemployment: 0,
    month: 0,
    nuclearPlants: 2,
    orbitalReceivers: 0,
    airport: false,
    shore: false,
    sea: false,
    water: false,
    residents: true,
    flammable: true,
  };

  it('follows the yearly chances and the difficulty factor', () => {
    expect(yearlyChance('fire', ctx)).toBeCloseTo(0.12);
    expect(yearlyChance('fire', { ...ctx, fireCoverage: 1 })).toBeCloseTo(0.06);
    expect(yearlyChance('meltdown', ctx)).toBeCloseTo(0.01);
    expect(yearlyChance('flood', ctx)).toBe(0);
    expect(yearlyChance('flood', { ...ctx, shore: true })).toBeCloseTo(0.02);
    expect(yearlyChance('airCrash', ctx)).toBe(0);
    expect(monthlyChance('tornado', ctx, 2)).toBeCloseTo((0.02 * 1.5) / 12);
    expect(monthlyChance('tornado', ctx, 0)).toBeCloseTo((0.02 * 0.5) / 12);
    expect(randomAllowed(true, 36, 1500)).toBe(true);
    expect(randomAllowed(false, 36, 1500)).toBe(false);
    expect(randomAllowed(true, 35, 1500)).toBe(false);
    expect(randomAllowed(true, 36, 1499)).toBe(false);
  });

  it('is blocked by the master and per-kind switches', () => {
    const roll = (prepare: (sim: SimCore) => void): number => {
      const h = setup({ population: 100000, crime: 200 });
      block(h.sim, 10, 10, 30, 30);
      prepare(h.sim);
      h.sim.clock.tick = 40 * 24;
      for (let k = 0; k < 1000; k++) h.engine.monthly();
      return h.started.length;
    };
    expect(roll(() => undefined)).toBeGreaterThan(0);
    expect(
      roll((sim) => {
        sim.commands.execute(DisastersCommands.SetEnabled, { kind: 'all', on: false });
      }),
    ).toBe(0);
    expect(
      roll((sim) => {
        for (const kind of ['fire', 'flood', 'tornado', 'earthquake', 'cyclone', 'riot', 'meltdown', 'beamMisfire', 'airCrash', 'mossback'] as const) {
          sim.commands.execute(DisastersCommands.SetEnabled, { kind, on: false });
        }
      }),
    ).toBe(0);
    const h = setup({ population: 100000 });
    h.sim.commands.execute(DisastersCommands.SetEnabled, { kind: 'tornado', on: false });
    const model = h.sim.models.get(DisastersModels.State);
    expect(model?.enabled).toBe(true);
    expect(model?.kinds.tornado).toBe(false);
    expect(model?.kinds.fire).toBe(true);
  });

  it('waits three years', () => {
    const h = setup({ population: 100000, crime: 200 });
    block(h.sim, 10, 10, 30, 30);
    h.sim.clock.tick = 35 * 24;
    for (let k = 0; k < 500; k++) h.engine.monthly();
    expect(h.started.length).toBe(0);
  });
});

describe('persistence and determinism', () => {
  function scenario(): Harness {
    const h = setup({ stations: { fire: 1, police: 1, health: 0, education: 0 } });
    westSea(h.sim);
    block(h.sim, 10, 10, 30, 30);
    const w = h.sim.world;
    h.sim.commands.execute(DisastersCommands.Trigger, { kind: 'fire', tile: w.idx(15, 15) });
    h.sim.commands.execute(DisastersCommands.Trigger, { kind: 'tornado', tile: w.idx(40, 40) });
    h.sim.commands.execute(DisastersCommands.Trigger, { kind: 'flood', tile: w.idx(3, 20) });
    h.sim.commands.execute(DisastersCommands.Trigger, { kind: 'riot', tile: w.idx(25, 25) });
    h.sim.commands.execute(DisastersCommands.Dispatch, { unit: 'fire', tile: w.idx(14, 14) });
    steps(h.sim, 10);
    return h;
  }

  it('restores a city in the middle of several disasters (save -> load -> same hash, same future)', () => {
    const a = scenario();
    expect(a.engine.activeCount()).toBeGreaterThanOrEqual(3);
    const save = a.sim.save();
    const b = setup({ stations: { fire: 1, police: 1, health: 0, education: 0 } });
    b.sim.load(save);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(b.engine.state.active.map((x) => x.kind)).toEqual(a.engine.state.active.map((x) => x.kind));
    steps(a.sim, 40);
    steps(b.sim, 40);
    expect(b.sim.hash()).toBe(a.sim.hash());
  });

  it('is deterministic: the same seed and commands give the same hash', () => {
    const a = scenario();
    const b = scenario();
    steps(a.sim, 50);
    steps(b.sim, 50);
    expect(a.sim.hash()).toBe(b.sim.hash());
  });
});
