import { describe, expect, it } from 'vitest';
import { WATER_SALT, type StructureDef } from '@core/grid';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { BudgetQ, type ModifierKey } from '@features/budget/contracts';
import { CrimeQ } from '@features/crime/contracts';
import { DisastersQ } from '@features/disasters/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { LAND_VALUE_LAYER, LandValueQ } from './contracts';
import { registerSim } from './sim/register';
import { centreTerm, heightTerm, treeTerm, waterTerm } from './sim/compute';

const PARK: StructureDef = {
  key: 'test.park',
  owner: 'test',
  name: 'Park',
  category: 'park',
  w: 1,
  h: 1,
  cost: 0,
  landValue: 18,
  landValueRadius: 6,
};

function makeSim(extra: (s: SimCore) => void = () => undefined): SimCore {
  return createTestSim({
    size: 64,
    register: (s) => {
      registerSim(s);
      s.structures.define(PARK);
      extra(s);
    },
  });
}

const lv = (sim: SimCore, x: number, y: number): number => sim.world.layer(LAND_VALUE_LAYER).data[sim.world.idx(x, y)] ?? 0;

describe('land value', () => {
  it('has the base value on flat open land', () => {
    const sim = makeSim();
    runMonths(sim, 1);
    // 45 + 2 × (4 − 2) levels above the sea.
    expect(lv(sim, 40, 40)).toBe(49);
    expect(sim.queries.get(LandValueQ).at(sim.world.idx(40, 40))).toBe(49);
  });

  it('rises near water', () => {
    const sim = makeSim();
    for (let y = 0; y < 64; y++) for (let x = 0; x < 2; x++) sim.world.water.data[sim.world.idx(x, y)] = WATER_SALT;
    runMonths(sim, 1);
    expect(lv(sim, 4, 32)).toBeGreaterThan(lv(sim, 40, 32) + 15);
    expect(lv(sim, 40, 32)).toBe(49);
  });

  it('rises with height', () => {
    const sim = makeSim();
    for (let cy = 20; cy <= 31; cy++) for (let cx = 20; cx <= 31; cx++) sim.world.heights.data[sim.world.cornerIdx(cx, cy)] = 10;
    runMonths(sim, 1);
    const diff = lv(sim, 25, 25) - lv(sim, 50, 50);
    expect(diff).toBeGreaterThanOrEqual(11);
    expect(diff).toBeLessThanOrEqual(13);
  });

  it('rises near trees, capped', () => {
    const sim = makeSim();
    for (let y = 40; y <= 50; y++) for (let x = 10; x <= 20; x++) sim.world.trees.data[sim.world.idx(x, y)] = 3;
    runMonths(sim, 1);
    expect(lv(sim, 15, 45) - lv(sim, 50, 20)).toBe(24);
  });

  it('rises around parks (def.landValue falloff)', () => {
    const sim = makeSim();
    sim.structures.place(PARK.key, 40, 10, {}, true);
    runMonths(sim, 1);
    expect(lv(sim, 41, 10)).toBeGreaterThan(lv(sim, 40, 40) + 5);
    expect(lv(sim, 41, 10)).toBeGreaterThan(lv(sim, 48, 10));
  });

  it('falls with pollution and crime', () => {
    const sim = makeSim((s) => {
      s.queries.provide(PollutionQ, { at: (i) => (i % 64 < 32 ? 40 : 0), average: () => 20 });
      s.queries.provide(CrimeQ, { at: (i) => (((i / 64) | 0) < 32 ? 50 : 0), average: () => 25 });
    });
    runMonths(sim, 1);
    // Top-left: both; top-right: crime only; bottom-right: neither.
    const both = lv(sim, 10, 10);
    const crimeOnly = lv(sim, 50, 10);
    const none = lv(sim, 50, 50);
    expect(none).toBe(49);
    expect(none - crimeOnly).toBeGreaterThanOrEqual(17);
    expect(none - crimeOnly).toBeLessThanOrEqual(18);
    expect(crimeOnly - both).toBe(18);
  });

  it('applies the ordinance modifier and zeroes radiated land', () => {
    const sim = makeSim((s) => {
      s.queries.provide(BudgetQ, {
        taxRate: () => 7,
        funding: () => 1,
        ordinance: () => false,
        modifier: (k: ModifierKey) => (k === 'landValue' ? 2 : k.startsWith('demand') ? 0 : 1),
        debt: () => 0,
        creditRating: () => 'A',
      });
      s.queries.provide(DisastersQ, { isBurning: () => false, radiationAt: (i) => (i === 0 ? 10 : 0), activeCount: () => 0 });
    });
    runMonths(sim, 1);
    expect(lv(sim, 40, 40)).toBe(98);
    expect(lv(sim, 0, 0)).toBe(0);
  });

  it('computes the terms', () => {
    expect(heightTerm(-3)).toBe(0);
    expect(heightTerm(20)).toBe(24);
    expect(waterTerm(3)).toBe(30);
    expect(waterTerm(6)).toBe(15);
    expect(waterTerm(7)).toBe(0);
    expect(treeTerm(2)).toBe(8);
    expect(treeTerm(50)).toBe(24);
    expect(centreTerm(0, 20)).toBe(25);
    expect(centreTerm(20, 20)).toBe(0);
  });

  it('round-trips through save and load', () => {
    const a = makeSim();
    a.world.trees.data[100] = 2;
    runMonths(a, 2);
    const b = makeSim();
    b.load(a.save());
    expect(b.hash()).toBe(a.hash());
    expect(b.queries.get(LandValueQ).average()).toBe(a.queries.get(LandValueQ).average());
  });
});
