import { describe, expect, it } from 'vitest';
import { S_NO_POWER, WATER_FRESH, SURFACE_RUBBLE, type StructureDef } from '@core/grid';
import { CoreCommands, CoreEvents, createTestSim, runMonths, type SimCore } from '@core/sim';
import { BudgetQ, type BudgetQueries } from '@features/budget/contracts';
import { ZONE_DEFS } from '@features/zoning/contracts';
import { TUNNEL_ROAD } from './config';
import {
  SURFACE_CROSSING,
  SURFACE_RAIL,
  SURFACE_ROAD,
  TRANSPORT_DEFS,
  TRANSPORT_LAYERS,
  TRANSPORT_TUNNEL_LAYER,
  TransportCommands,
  TransportModels,
  TransportQ,
  type BuildKind,
} from './contracts';
import { bridgeName, planBuild } from './rules';
import { registerSim } from './sim/register';

const ZONE_TEST_DEFS: StructureDef[] = [
  { key: ZONE_DEFS.r, owner: 'zoning', name: 'Home', category: 'zone', w: 1, h: 1, cost: 0 },
  { key: ZONE_DEFS.c, owner: 'zoning', name: 'Shop', category: 'zone', w: 1, h: 1, cost: 0 },
  { key: ZONE_DEFS.i, owner: 'zoning', name: 'Works', category: 'zone', w: 1, h: 1, cost: 0 },
];

function fakeBudget(funding: number, traffic = 1): BudgetQueries {
  return {
    taxRate: () => 7,
    funding: () => funding,
    ordinance: () => false,
    modifier: (k) => (k === 'traffic' ? traffic : k.startsWith('demand') ? 0 : 1),
    debt: () => 0,
    creditRating: () => 'AA',
  };
}

function makeSim(opts: { funding?: number; seed?: number } = {}): SimCore {
  return createTestSim({
    size: 64,
    funds: 200000,
    seed: opts.seed ?? 12345,
    register: (s) => {
      registerSim(s);
      s.structures.define(ZONE_TEST_DEFS);
      if (opts.funding !== undefined) s.queries.provide(BudgetQ, fakeBudget(opts.funding));
    },
  });
}

/** Tiles of a straight line from (x0, y0) to (x1, y1) (one coordinate equal). */
function line(sim: SimCore, x0: number, y0: number, x1: number, y1: number): number[] {
  const out: number[] = [];
  const dx = Math.sign(x1 - x0);
  const dy = Math.sign(y1 - y0);
  let x = x0;
  let y = y0;
  for (;;) {
    out.push(sim.world.idx(x, y));
    if (x === x1 && y === y1) break;
    x += dx;
    y += dy;
  }
  return out;
}

function build(sim: SimCore, kind: BuildKind, tiles: number[], source: 'sim' | 'player' = 'sim') {
  return sim.commands.execute(TransportCommands.Build, { kind, tiles }, source);
}

const layer = (sim: SimCore, id: string): ArrayLike<number> => sim.world.layer(id).data;

describe('transport networks', () => {
  it('charges the SPEC 8.1 cost per tile for each network', () => {
    const sim = makeSim();
    const f0 = sim.treasury.funds;
    expect(build(sim, 'road', line(sim, 5, 5, 7, 5))).toMatchObject({ ok: true, data: { built: 3 }, cost: 30 });
    expect(build(sim, 'highway', line(sim, 5, 8, 6, 8))).toMatchObject({ ok: true, cost: 80 });
    expect(build(sim, 'rail', line(sim, 5, 11, 8, 11))).toMatchObject({ ok: true, cost: 100 });
    expect(build(sim, 'subway', line(sim, 5, 14, 6, 14))).toMatchObject({ ok: true, cost: 200 });
    expect(sim.treasury.funds).toBe(f0 - 30 - 80 - 100 - 200);
    expect(sim.world.surface.data[sim.world.idx(6, 5)]).toBe(SURFACE_ROAD);
    // Building the same network again costs nothing and is refused.
    expect(build(sim, 'road', line(sim, 5, 5, 7, 5)).ok).toBe(false);
    expect(sim.treasury.funds).toBe(f0 - 410);
  });

  it('refuses highways and subways before their unlock years', () => {
    const sim = createTestSim({ startYear: 1900, register: registerSim });
    const r = build(sim, 'highway', line(sim, 5, 5, 8, 5));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('1930');
    expect(build(sim, 'subway', line(sim, 5, 9, 8, 9)).ok).toBe(false);
    expect(build(sim, 'road', line(sim, 5, 12, 8, 12)).ok).toBe(true);
  });

  it('applies the slope rule: flat or a straight ramp along the drag', () => {
    const sim = makeSim();
    const w = sim.world;
    // Tiles (20,20) and (21,20) become a straight ramp rising / falling along x.
    w.heights.data[w.cornerIdx(21, 20)] = 5;
    w.heights.data[w.cornerIdx(21, 21)] = 5;
    // Across the ramp (along y) is refused.
    const perp = planBuild(w, 'rail', line(sim, 20, 22, 20, 18), { year: 2000 });
    expect(perp.errors.get(w.idx(20, 20))).toMatch(/steep/i);
    expect(build(sim, 'road', line(sim, 18, 20, 23, 20))).toMatchObject({ ok: true, data: { built: 6 } });
    // A rail may not cross a road on the ramp either.
    const crossing = planBuild(w, 'rail', line(sim, 20, 22, 20, 18), { year: 2000 });
    expect(crossing.errors.get(w.idx(20, 20))).toMatch(/level ground/i);
    // A corner slope is refused.
    w.heights.data[w.cornerIdx(41, 41)] = 5;
    const r = build(sim, 'road', [w.idx(40, 40)]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/steep/i);
  });

  it('lets road and rail cross at a right angle only', () => {
    const sim = makeSim();
    const w = sim.world;
    expect(build(sim, 'rail', line(sim, 30, 25, 30, 35)).ok).toBe(true);
    expect(build(sim, 'road', line(sim, 25, 30, 35, 30))).toMatchObject({ ok: true, data: { built: 11 } });
    expect(w.surface.data[w.idx(30, 30)]).toBe(SURFACE_CROSSING);
    expect(w.surface.data[w.idx(30, 29)]).toBe(SURFACE_RAIL);
    // A road along the railway is refused.
    const along = planBuild(w, 'road', line(sim, 30, 26, 30, 28), { year: 2000 });
    expect(along.steps.length).toBe(0);
    expect(along.error).toMatch(/right angle/);
    // The highway cannot cross the railway at grade.
    expect(build(sim, 'highway', line(sim, 28, 33, 32, 33)).ok).toBe(true);
    expect(w.surface.data[w.idx(30, 33)]).toBe(SURFACE_RAIL);
  });

  it('builds over a lone power line and keeps the power line layer', () => {
    const sim = makeSim();
    const w = sim.world;
    const lines = w.addLayer({ id: 'power.lines', type: 'u8', sync: true });
    const i = w.idx(12, 12);
    w.surface.data[i] = 20;
    lines.data[i] = 1;
    expect(build(sim, 'road', line(sim, 10, 12, 14, 12)).ok).toBe(true);
    expect(w.surface.data[i]).toBe(SURFACE_ROAD);
    expect(lines.data[i]).toBe(1);
  });
});

describe('bridges and tunnels', () => {
  /** A strip of fresh water `span` tiles wide on row y, starting at x = 6. */
  function water(sim: SimCore, y: number, span: number): void {
    for (let x = 6; x < 6 + span; x++) {
      const i = sim.world.idx(x, y);
      sim.world.water.data[i] = WATER_FRESH;
      sim.world.waterLevel.data[i] = 3;
    }
  }

  it('picks the bridge type by span and prices it (SPEC 8.2)', () => {
    const sim = makeSim();
    const w = sim.world;
    const cases: Array<[number, number, string]> = [
      [4, 50, 'Causeway'],
      [5, 50, 'Causeway'],
      [8, 90, 'Truss bridge'],
      [12, 90, 'Truss bridge'],
      [20, 150, 'Suspension bridge'],
    ];
    cases.forEach(([span, price, name], k) => {
      const y = 4 + k * 3;
      water(sim, y, span);
      const r = build(sim, 'road', line(sim, 5, y, 6 + span, y));
      expect(r).toMatchObject({ ok: true, data: { built: span + 2 }, cost: span * price + 20 });
      expect(layer(sim, TRANSPORT_LAYERS.deck)[w.idx(7, y)]).toBe(1);
      expect(bridgeName(w, w.idx(7, y))).toBe(name);
    });
  });

  it('doubles highway bridges, prices rail bridges at ¤80 and refuses spans over 24', () => {
    const sim = makeSim();
    const w = sim.world;
    water(sim, 10, 6);
    expect(build(sim, 'highway', line(sim, 5, 10, 12, 10))).toMatchObject({ ok: true, cost: 6 * 180 + 80 });
    water(sim, 14, 6);
    expect(build(sim, 'rail', line(sim, 5, 14, 12, 14))).toMatchObject({ ok: true, cost: 6 * 80 + 50 });
    water(sim, 20, 25);
    const plan = planBuild(w, 'road', line(sim, 5, 20, 31, 20), { year: 2000 });
    expect(plan.bridges).toBe(0);
    expect(plan.errors.get(w.idx(10, 20))).toMatch(/Too wide/);
    // A bridge needs land at both ends.
    water(sim, 26, 6);
    const open = planBuild(w, 'road', line(sim, 4, 26, 9, 26), { year: 2000 });
    expect(open.bridges).toBe(0);
    expect(open.error).toMatch(/land at both ends/);
  });

  it('bores a tunnel through a hillside that emerges at the same level', () => {
    const sim = makeSim();
    const w = sim.world;
    for (let cy = 9; cy <= 12; cy++) for (let cx = 10; cx <= 16; cx++) w.heights.data[w.cornerIdx(cx, cy)] = 6;
    const r = build(sim, 'road', line(sim, 5, 10, 20, 10));
    expect(r).toMatchObject({ ok: true, cost: 8 * 10 + 8 * 150 });
    const deck = layer(sim, TRANSPORT_LAYERS.deck);
    const tunnel = layer(sim, TRANSPORT_TUNNEL_LAYER);
    for (let x = 9; x <= 16; x++) {
      const i = w.idx(x, 10);
      expect(deck[i]).toBe(2);
      expect(tunnel[i]).toBe(TUNNEL_ROAD);
      expect(w.surface.data[i]).toBe(0);
    }
    expect(w.surface.data[w.idx(8, 10)]).toBe(SURFACE_ROAD);
    expect(w.surface.data[w.idx(17, 10)]).toBe(SURFACE_ROAD);
    // Bulldozing a portal collapses the bore.
    sim.clearSurface(w.idx(8, 10), 'bulldoze');
    expect(tunnel[w.idx(12, 10)]).toBe(0);
    expect(deck[w.idx(12, 10)]).toBe(0);
  });

  it('keeps subway tubes in their own layer and removes them on request', () => {
    const sim = makeSim();
    const w = sim.world;
    expect(build(sim, 'subway', line(sim, 10, 10, 15, 10)).ok).toBe(true);
    const sub = layer(sim, TRANSPORT_LAYERS.subway);
    expect(sub[w.idx(12, 10)]).toBe(1);
    expect(w.surface.data[w.idx(12, 10)]).toBe(0);
    // Zones and buildings can still use the surface above.
    expect(w.isBuildable(w.idx(12, 10))).toBe(true);
    const r = sim.commands.execute(TransportCommands.RemoveSubway, { tiles: line(sim, 10, 10, 12, 10) });
    expect(r).toMatchObject({ ok: true, data: { removed: 3 } });
    expect(sub[w.idx(11, 10)]).toBe(0);
    expect(sub[w.idx(13, 10)]).toBe(1);
  });
});

describe('stations', () => {
  const place = (sim: SimCore, key: string, x: number, y: number) => sim.commands.execute(CoreCommands.PlaceStructure, { key, x, y });

  it('validates rail stations, subway stations, junctions and bus depots', () => {
    const sim = makeSim();
    expect(place(sim, TRANSPORT_DEFS.railStation, 10, 10)).toMatchObject({ ok: false, error: 'A rail station must touch a rail line' });
    build(sim, 'rail', line(sim, 5, 12, 20, 12));
    expect(place(sim, TRANSPORT_DEFS.railStation, 10, 10).ok).toBe(true);

    expect(place(sim, TRANSPORT_DEFS.subwayStation, 30, 30)).toMatchObject({ ok: false, error: 'A subway station must sit on a subway tube' });
    build(sim, 'subway', line(sim, 28, 30, 34, 30));
    expect(place(sim, TRANSPORT_DEFS.subwayStation, 30, 30).ok).toBe(true);

    expect(place(sim, TRANSPORT_DEFS.junction, 33, 30).ok).toBe(false);
    build(sim, 'rail', line(sim, 33, 31, 33, 36));
    expect(place(sim, TRANSPORT_DEFS.junction, 33, 30).ok).toBe(true);

    expect(place(sim, TRANSPORT_DEFS.busDepot, 40, 40)).toMatchObject({ ok: false, error: 'A bus depot must touch a road' });
    build(sim, 'road', line(sim, 38, 42, 45, 42));
    expect(place(sim, TRANSPORT_DEFS.busDepot, 40, 40).ok).toBe(true);
  });

  it('keeps the subway tube under a station', () => {
    const sim = makeSim();
    build(sim, 'subway', line(sim, 10, 10, 14, 10));
    expect(place(sim, TRANSPORT_DEFS.subwayStation, 12, 10).ok).toBe(true);
    const r = sim.commands.execute(TransportCommands.RemoveSubway, { tiles: [sim.world.idx(12, 10)] });
    expect(r.ok).toBe(false);
  });
});

describe('access', () => {
  it('finds a road within 3 tiles in O(1) and updates after bulldozing', () => {
    const sim = makeSim();
    const w = sim.world;
    const q = sim.queries.get(TransportQ);
    const road = w.idx(20, 20);
    expect(q.hasAccess(w.idx(23, 20))).toBe(false);
    build(sim, 'road', [road]);
    expect(q.hasAccess(w.idx(23, 20))).toBe(true);
    expect(q.hasAccess(w.idx(23, 23))).toBe(true);
    expect(q.hasAccess(w.idx(17, 17))).toBe(true);
    expect(q.hasAccess(w.idx(24, 20))).toBe(false);
    expect(q.hasAccess(w.idx(20, 24))).toBe(false);
    sim.clearSurface(road, 'bulldoze');
    expect(q.hasAccess(w.idx(23, 20))).toBe(false);
    expect(q.hasAccess(road)).toBe(false);
  });

  it('counts stations as access and highways not', () => {
    const sim = makeSim();
    const w = sim.world;
    const q = sim.queries.get(TransportQ);
    build(sim, 'highway', line(sim, 5, 5, 10, 5));
    expect(q.hasAccess(w.idx(7, 7))).toBe(false);
    build(sim, 'rail', line(sim, 30, 12, 40, 12));
    sim.commands.execute(CoreCommands.PlaceStructure, { key: TRANSPORT_DEFS.railStation, x: 34, y: 10 });
    expect(q.hasAccess(w.idx(34, 7))).toBe(true);
    expect(q.hasAccess(w.idx(34, 6))).toBe(false);
  });
});

describe('traffic', () => {
  /** Home at (10,25), workplace at (40,25), joined by a road on row 26. */
  function commuteCity(opts: { road?: boolean; stations?: boolean } = {}): SimCore {
    const sim = makeSim();
    if (opts.road !== false) build(sim, 'road', line(sim, 10, 26, 40, 26));
    else {
      build(sim, 'road', line(sim, 10, 26, 20, 26));
      build(sim, 'road', line(sim, 30, 26, 40, 26));
    }
    if (opts.stations) {
      build(sim, 'rail', line(sim, 5, 30, 50, 30));
      sim.commands.execute(CoreCommands.PlaceStructure, { key: TRANSPORT_DEFS.railStation, x: 10, y: 28 });
      sim.commands.execute(CoreCommands.PlaceStructure, { key: TRANSPORT_DEFS.railStation, x: 40, y: 28 });
    }
    expect(typeof sim.structures.place(ZONE_DEFS.r, 10, 25, { pop: 50 })).toBe('object');
    expect(typeof sim.structures.place(ZONE_DEFS.c, 40, 25, { jobs: 20 })).toBe('object');
    return sim;
  }

  it('connected home and workplace: trips succeed and load the road', () => {
    const sim = commuteCity();
    runMonths(sim, 1);
    const stats = sim.models.get(TransportModels.Stats)!;
    expect(stats.tripsPerMonth).toBe(4);
    expect(stats.tripSuccess).toBe(1);
    const q = sim.queries.get(TransportQ);
    expect(q.trafficAt(sim.world.idx(25, 26))).toBeGreaterThan(0);
    expect(q.averageTraffic()).toBeGreaterThan(0);
    expect(q.commuteScore(sim.world.idx(10, 25))).toBe(1);
  });

  it('disconnected home and workplace: trips fail and the commute score drops', () => {
    const sim = commuteCity({ road: false });
    runMonths(sim, 1);
    const stats = sim.models.get(TransportModels.Stats)!;
    expect(stats.tripsPerMonth).toBe(4);
    expect(stats.tripSuccess).toBe(0);
    expect(sim.queries.get(TransportQ).trafficAt(sim.world.idx(15, 26))).toBe(0);
    expect(sim.queries.get(TransportQ).commuteScore(sim.world.idx(10, 25))).toBe(0);
  });

  it('congestion rises with trips and decays without them', () => {
    const sim = commuteCity();
    const q = sim.queries.get(TransportQ);
    const tile = sim.world.idx(25, 26);
    runMonths(sim, 1);
    const one = q.trafficAt(tile);
    runMonths(sim, 3);
    const four = q.trafficAt(tile);
    expect(four).toBeGreaterThan(one);
    const home = sim.structures.ofKey(ZONE_DEFS.r)[0]!;
    sim.structures.remove(home.id, 'bulldoze');
    runMonths(sim, 6);
    expect(q.trafficAt(tile)).toBeLessThan(four);
  });

  it('transit lowers road load', () => {
    const car = commuteCity();
    const rail = commuteCity({ stations: true });
    runMonths(car, 2);
    runMonths(rail, 2);
    const tile = car.world.idx(25, 26);
    expect(car.queries.get(TransportQ).trafficAt(tile)).toBeGreaterThan(0);
    expect(rail.queries.get(TransportQ).trafficAt(tile)).toBe(0);
    expect(rail.queries.get(TransportQ).transitShare()).toBe(1);
    expect(rail.models.get(TransportModels.Stats)!.tripSuccess).toBe(1);
  });

  it('stations stop carrying trips while they are out of order and resume when they work again', () => {
    const rail = commuteCity({ stations: true });
    const q = rail.queries.get(TransportQ);
    const tile = rail.world.idx(25, 26);
    runMonths(rail, 2);
    expect(q.transitShare()).toBe(1);
    expect(q.trafficAt(tile)).toBe(0);
    // A blackout: no network tile changes, only the stations' state flags.
    const stations = rail.structures.ofKey(TRANSPORT_DEFS.railStation);
    expect(stations.length).toBeGreaterThanOrEqual(2);
    for (const s of stations) rail.structures.setFlag(s, S_NO_POWER, true);
    runMonths(rail, 2);
    expect(q.transitShare()).toBe(0);
    expect(q.trafficAt(tile)).toBeGreaterThan(0);
    // Power is back: commuters return to the trains.
    for (const s of stations) rail.structures.setFlag(s, S_NO_POWER, false);
    runMonths(rail, 2);
    expect(q.transitShare()).toBe(1);
  });

  it('reports network tiles at each map edge', () => {
    const sim = makeSim();
    build(sim, 'road', line(sim, 10, 0, 10, 5));
    build(sim, 'rail', line(sim, 58, 20, 63, 20));
    build(sim, 'highway', line(sim, 30, 58, 30, 63));
    const links = sim.queries.get(TransportQ).edgeLinks();
    expect(links[0]).toEqual({ road: 1, highway: 0, rail: 0 });
    expect(links[1]).toEqual({ road: 0, highway: 0, rail: 1 });
    expect(links[2]).toEqual({ road: 0, highway: 1, rail: 0 });
    expect(links[3]).toEqual({ road: 0, highway: 0, rail: 0 });
  });
});

describe('upkeep and decay', () => {
  function hundredRoads(sim: SimCore): void {
    expect(build(sim, 'road', line(sim, 0, 5, 49, 5)).ok).toBe(true);
    expect(build(sim, 'road', line(sim, 0, 8, 49, 8)).ok).toBe(true);
  }

  it('charges network upkeep monthly, scaled by transit funding', () => {
    const full = makeSim({ funding: 1 });
    hundredRoads(full);
    const before = full.treasury.expense['transit'] ?? 0;
    runMonths(full, 1);
    expect((full.treasury.expense['transit'] ?? 0) - before).toBe(10);

    const half = makeSim({ funding: 0.5 });
    hundredRoads(half);
    runMonths(half, 1);
    expect(half.treasury.expense['transit'] ?? 0).toBe(5);
  });

  it('crumbles roads to rubble when transit funding is below 80%', () => {
    const sim = makeSim({ funding: 0.5 });
    hundredRoads(sim);
    build(sim, 'road', line(sim, 0, 11, 49, 11));
    build(sim, 'road', line(sim, 0, 14, 49, 14));
    let notices = 0;
    sim.events.on(CoreEvents.Notice, () => notices++);
    runMonths(sim, 12);
    let rubble = 0;
    for (const v of sim.world.surface.data) if (v === SURFACE_RUBBLE) rubble++;
    expect(rubble).toBeGreaterThan(0);
    expect(notices).toBeGreaterThan(0);
    const healthy = makeSim({ funding: 1 });
    hundredRoads(healthy);
    runMonths(healthy, 12);
    let none = 0;
    for (const v of healthy.world.surface.data) if (v === SURFACE_RUBBLE) none++;
    expect(none).toBe(0);
  });
});

describe('undo, persistence and determinism', () => {
  it('undoes a build within the month and refunds it', () => {
    const sim = makeSim();
    const f0 = sim.treasury.funds;
    const r = build(sim, 'road', line(sim, 5, 5, 14, 5), 'player');
    expect(r.ok).toBe(true);
    expect(sim.treasury.funds).toBe(f0 - 100);
    const u = sim.commands.execute(CoreCommands.Undo, undefined, 'player');
    expect(u).toMatchObject({ ok: true, data: { refund: 100 } });
    expect(sim.treasury.funds).toBe(f0);
    expect(sim.world.surface.data[sim.world.idx(8, 5)]).toBe(0);
    expect(sim.queries.get(TransportQ).hasAccess(sim.world.idx(8, 6))).toBe(false);
  });

  function scenario(seed = 12345): SimCore {
    const sim = makeSim({ funding: 0.7, seed });
    build(sim, 'road', line(sim, 10, 26, 40, 26));
    build(sim, 'rail', line(sim, 5, 30, 50, 30));
    build(sim, 'subway', line(sim, 20, 40, 30, 40));
    sim.structures.place(ZONE_DEFS.r, 10, 25, { pop: 80 });
    sim.structures.place(ZONE_DEFS.r, 12, 25, { pop: 40 });
    sim.structures.place(ZONE_DEFS.c, 40, 25, { jobs: 20 });
    sim.structures.place(ZONE_DEFS.i, 30, 27, { jobs: 30 });
    return sim;
  }

  it('round-trips through save and load with an equal hash', () => {
    const sim = scenario();
    runMonths(sim, 3);
    sim.run(7);
    const hash = sim.hash();
    const save = sim.save();
    const copy = makeSim({ funding: 0.7 });
    copy.load(save);
    expect(copy.hash()).toBe(hash);
    // Both continue identically.
    runMonths(sim, 2);
    runMonths(copy, 2);
    expect(copy.hash()).toBe(sim.hash());
    expect(copy.queries.get(TransportQ).commuteScore(copy.world.idx(10, 25))).toBe(sim.queries.get(TransportQ).commuteScore(sim.world.idx(10, 25)));
  });

  it('is deterministic for equal seeds and commands', () => {
    const a = scenario(77);
    const b = scenario(77);
    runMonths(a, 14);
    runMonths(b, 14);
    expect(a.hash()).toBe(b.hash());
  });
});
