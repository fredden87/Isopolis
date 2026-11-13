import { describe, expect, it } from 'vitest';
import { S_NO_POWER, type StructureDef } from '@core/grid';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { BudgetQ, type BudgetQueries, type Dept, type ModifierKey } from '@features/budget/contracts';
import { CrimeQ } from '@features/crime/contracts';
import { TransportQ, type TransportQueries } from '@features/transport/contracts';
import { SERVICE_DEFS, SERVICE_LAYERS, ServicesQ } from './contracts';
import { capacityScale, cultureOf, falloff, prisonLoadOf, stationStrength } from './sim/coverage';
import { registerSim } from './sim/register';

const HOME: StructureDef = { key: 'test.home', owner: 'test', name: 'Home', category: 'zone', w: 1, h: 1, cost: 0 };

function fakeBudget(funding: Partial<Record<Dept, number>> = {}, mods: Partial<Record<ModifierKey, number>> = {}): BudgetQueries {
  return {
    taxRate: () => 7,
    funding: (d) => funding[d] ?? 1,
    ordinance: () => false,
    modifier: (k) => mods[k] ?? (k.startsWith('demand') ? 0 : 1),
    debt: () => 0,
    creditRating: () => 'A',
  };
}

function fakeTransport(access: boolean): TransportQueries {
  return {
    hasAccess: () => access,
    trafficAt: () => 0,
    isRoad: () => false,
    commuteScore: () => 1,
    averageTraffic: () => 0,
    edgeLinks: () => [
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
    ],
    transitShare: () => 0,
  };
}

function makeSim(extra?: (s: SimCore) => void): SimCore {
  return createTestSim({
    register: (s) => {
      registerSim(s);
      s.structures.define(HOME);
      extra?.(s);
    },
  });
}

function place(sim: SimCore, key: string, x: number, y: number, pop = 0) {
  const s = sim.structures.place(key, x, y, pop ? { pop } : {});
  if (typeof s === 'string') throw new Error(s);
  return s;
}

const layer = (sim: SimCore, id: string) => sim.world.layer<Uint8Array>(id).data;

describe('services coverage', () => {
  it('falls off linearly with distance and stops at the radius', () => {
    const sim = makeSim();
    place(sim, SERVICE_DEFS.police, 10, 10);
    runMonths(sim, 1);
    const police = layer(sim, SERVICE_LAYERS.police);
    // Station centre (11, 11); tile (10, 10) is 0.71 tiles away.
    expect(police[sim.world.idx(10, 10)]).toBe(242);
    // Tile (17, 10): distance hypot(6.5, 0.5) = 6.52 -> 255 * (1 - 6.52 / 14) = 136.
    expect(police[sim.world.idx(17, 10)]).toBe(136);
    expect(police[sim.world.idx(26, 11)]).toBe(0);
    expect(police[sim.world.idx(14, 10)]!).toBeGreaterThan(police[sim.world.idx(18, 10)]!);
    // Only the police layer is painted by a police station.
    expect(layer(sim, SERVICE_LAYERS.fire)[sim.world.idx(10, 10)]).toBe(0);
    expect(falloff(1, 14, 14)).toBe(0);
    expect(falloff(1, 14, 0)).toBe(255);
    expect(falloff(1.2, 14, 0)).toBe(255);
  });

  it('repaints right away when a station is built', () => {
    const sim = makeSim();
    runMonths(sim, 1);
    place(sim, SERVICE_DEFS.fire, 20, 20);
    sim.run(1);
    expect(layer(sim, SERVICE_LAYERS.fire)[sim.world.idx(20, 20)]).toBe(242);
  });

  it('scales coverage by department funding and ordinance modifiers', () => {
    const sim = makeSim((s) => s.queries.provide(BudgetQ, fakeBudget({ police: 0.5, fire: 1.2 }, { fire: 0.5 })));
    place(sim, SERVICE_DEFS.police, 10, 10);
    place(sim, SERVICE_DEFS.fire, 40, 40);
    runMonths(sim, 1);
    // 255 * 0.5 * (1 - 0.707 / 14) = 121
    expect(layer(sim, SERVICE_LAYERS.police)[sim.world.idx(10, 10)]).toBe(121);
    // funding 1.2 x modifier 0.5 = 0.6
    expect(layer(sim, SERVICE_LAYERS.fire)[sim.world.idx(40, 40)]).toBe(Math.round(255 * 0.6 * (1 - Math.SQRT1_2 / 14)));
    expect(stationStrength({ funding: 2, modifier: 1, accessible: true, working: true, capacityScale: 1 })).toBe(1.2);
    expect(stationStrength({ funding: -1, modifier: 1, accessible: true, working: true, capacityScale: 1 })).toBe(0);
  });

  it('gives no coverage without power and half coverage without road access', () => {
    const sim = makeSim((s) => s.queries.provide(TransportQ, fakeTransport(false)));
    const station = place(sim, SERVICE_DEFS.police, 10, 10);
    runMonths(sim, 1);
    expect(layer(sim, SERVICE_LAYERS.police)[sim.world.idx(10, 10)]).toBe(Math.round(255 * 0.5 * (1 - Math.SQRT1_2 / 14)));
    expect(sim.queries.get(ServicesQ).stationCount('police')).toBe(1);
    sim.structures.setFlag(station, S_NO_POWER, true);
    expect(sim.queries.get(ServicesQ).stationCount('police')).toBe(0);
    runMonths(sim, 1);
    expect(layer(sim, SERVICE_LAYERS.police)[sim.world.idx(10, 10)]).toBe(0);
  });

  it('scales health and education by capacity per resident', () => {
    const sim = makeSim();
    place(sim, SERVICE_DEFS.hospital, 30, 30);
    place(sim, HOME.key, 31, 34, 24000);
    runMonths(sim, 1);
    // Hospital centre (31.5, 31.5) is the centre of tile (31, 31); 12,000 beds for 24,000 residents.
    expect(layer(sim, SERVICE_LAYERS.health)[sim.world.idx(31, 31)]).toBe(128);
    expect(capacityScale(12000, 24000)).toBe(0.5);
    expect(capacityScale(12000, 0)).toBe(1);
    expect(capacityScale(12000, 6000)).toBe(1);
    // The resident building sits inside the hospital's reach.
    const q = sim.queries.get(ServicesQ);
    expect(q.cityCoverage('health')).toBeGreaterThan(0);
    expect(q.cityCoverage('health')).toBeLessThanOrEqual(1);
    expect(q.cityCoverage('police')).toBe(0);
  });

  it('computes prison load and fills prisons with inmates', () => {
    const sim = makeSim((s) => s.queries.provide(CrimeQ, { at: () => 0, average: () => 127.5 }));
    place(sim, HOME.key, 5, 5, 10000);
    runMonths(sim, 1);
    // 10,000 x 0.5 x 0.012 = 60 inmates and no prison: counts as 2.
    expect(sim.queries.get(ServicesQ).prisonLoad()).toBe(2);
    const prison = place(sim, SERVICE_DEFS.prison, 20, 20);
    runMonths(sim, 1);
    expect(sim.queries.get(ServicesQ).prisonLoad()).toBeCloseTo(60 / 800, 10);
    expect(prison.pop).toBe(60);
    expect(prisonLoadOf(0, 0, 0)).toBe(0);
    expect(prisonLoadOf(100000, 255, 800)).toBeCloseTo(1.5, 10);
  });

  it('derives culture from libraries and museums', () => {
    const sim = makeSim();
    place(sim, HOME.key, 5, 5, 20000);
    place(sim, SERVICE_DEFS.library, 10, 10);
    runMonths(sim, 1);
    expect(sim.queries.get(ServicesQ).culture()).toBeCloseTo(0.5, 10);
    place(sim, SERVICE_DEFS.museum, 20, 10);
    runMonths(sim, 1);
    expect(sim.queries.get(ServicesQ).culture()).toBe(1);
    expect(cultureOf(0, 100)).toBe(0);
  });

  it('round-trips through save and load', () => {
    const sim = makeSim((s) => s.queries.provide(CrimeQ, { at: () => 0, average: () => 80 }));
    place(sim, HOME.key, 5, 5, 9000);
    place(sim, SERVICE_DEFS.school, 12, 12);
    place(sim, SERVICE_DEFS.prison, 30, 30);
    runMonths(sim, 2);
    const copy = makeSim((s) => s.queries.provide(CrimeQ, { at: () => 0, average: () => 80 }));
    copy.load(sim.save());
    expect(copy.hash()).toBe(sim.hash());
    expect(copy.queries.get(ServicesQ).prisonLoad()).toBe(sim.queries.get(ServicesQ).prisonLoad());
    runMonths(sim, 1);
    runMonths(copy, 1);
    expect(copy.hash()).toBe(sim.hash());
  });
});
