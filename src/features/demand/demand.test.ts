import { describe, expect, it } from 'vitest';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { BudgetQ, type ModifierKey } from '@features/budget/contracts';
import { PopulationQ } from '@features/population/contracts';
import { DemandModels, DemandQ } from './contracts';
import { commercialTarget, computeTargets, employmentRatio, pioneerBonus, smooth, type DemandInputs } from './sim/model';
import { registerSim } from './sim/register';

const base: DemandInputs = {
  P: 5000,
  W: 2500,
  Jc: 700,
  Ji: 1500,
  Jp: 100,
  tax: { r: 7, c: 7, i: 7 },
  avgPollution: 0,
  avgCrime: 0,
  amenity: null,
  hasStadium: null,
  airportCapacity: null,
  seaportCapacity: null,
  freightLink: null,
  neighbour: { r: 0, c: 0, i: 0 },
  budget: { r: 0, c: 0, i: 0 },
  industry: 0,
  extraC: 0,
};

describe('demand: formula', () => {
  it('falls when taxes rise', () => {
    const t0 = computeTargets(base);
    const t1 = computeTargets({ ...base, tax: { r: 12, c: 12, i: 12 } });
    expect(t1.r).toBeCloseTo(t0.r - 30, 6);
    expect(t1.c).toBeCloseTo(t0.c - 30, 6);
    expect(t1.i).toBeCloseTo(t0.i - 30, 6);
    const low = computeTargets({ ...base, tax: { r: 4, c: 7, i: 7 } });
    expect(low.r).toBeGreaterThan(t0.r);
  });

  it('follows the employment ratio', () => {
    const t0 = computeTargets(base);
    const moreJobs = computeTargets({ ...base, Ji: 2500 });
    const fewerJobs = computeTargets({ ...base, Ji: 500 });
    expect(moreJobs.r).toBeGreaterThan(t0.r);
    expect(fewerJobs.r).toBeLessThan(t0.r);
    // J/W = 1.29 with the reserve: 55 × (1.2909 − 0.92) × 2.
    expect(moreJobs.r).toBeCloseTo(55 * ((3300 + 250) / (2500 + 250) - 0.92) * 2 + 12, 6);
    expect(employmentRatio(0, 0)).toBe(1);
  });

  it('gives a pioneer bonus to young cities', () => {
    expect(pioneerBonus(0)).toBe(60);
    expect(pioneerBonus(599)).toBe(60);
    expect(pioneerBonus(1300)).toBeCloseTo(30, 6);
    expect(pioneerBonus(2000)).toBe(0);
    const young = computeTargets({ ...base, P: 300, W: 150, Jc: 0, Ji: 0, Jp: 0 });
    expect(young.r).toBeCloseTo(55 * (250 / 400 - 0.92) * 2 + 60 + 12, 6);
    expect(young.r).toBeGreaterThan(20);
    expect(young.notes.some((n) => n.includes('Pioneers'))).toBe(true);
    // An empty city is not read as fully unemployed.
    expect(computeTargets({ ...base, P: 0, W: 0, Jc: 0, Ji: 0, Jp: 0 }).r).toBeGreaterThan(50);
  });

  it('computes the commercial and industrial targets', () => {
    expect(commercialTarget(60000, 0)).toBeCloseTo(60000 * 0.24, 6);
    expect(commercialTarget(0, 5)).toBe(200);
    const t = computeTargets(base);
    const Tc = 5000 * (0.14 + 0.1 * (5000 / 60000));
    expect(t.c).toBeCloseTo((90 * (Tc - 700)) / Tc, 6);
    const Ti = (2500 - Tc - 100) * 1.06;
    expect(t.i).toBeCloseTo((90 * (Ti - 1500)) / Ti, 6);
  });

  it('caps residential without recreation or a stadium', () => {
    const big = { ...base, W: 15000, Jc: 6000, Ji: 11000, Jp: 1000, amenity: 0.2, hasStadium: true };
    const below = computeTargets({ ...big, P: 24000 });
    const capped = computeTargets({ ...big, P: 30000 });
    expect(below.r).toBeGreaterThan(0);
    expect(capped.r).toBeCloseTo(below.r * 0.25, 6);
    expect(capped.notes.some((n) => n.includes('parks'))).toBe(true);
    const parks = { ...big, amenity: 0.5, P: 70000 };
    const withStadium = computeTargets({ ...parks, hasStadium: true });
    const noStadium = computeTargets({ ...parks, hasStadium: false });
    expect(noStadium.r).toBeCloseTo(withStadium.r * 0.25, 6);
    expect(noStadium.notes.some((n) => n.includes('stadium'))).toBe(true);
  });

  it('caps commercial without an airport', () => {
    const c = { ...base, P: 60000, W: 30000, Jc: 10000, Ji: 15000, Jp: 500 };
    const capped = computeTargets({ ...c, airportCapacity: 0 });
    const free = computeTargets({ ...c, airportCapacity: 8000 });
    expect(free.c).toBeGreaterThan(0);
    expect(capped.c).toBeCloseTo(free.c * 0.25, 6);
    expect(capped.notes.some((n) => n.includes('airport'))).toBe(true);
  });

  it('caps industry without a seaport or freight link', () => {
    const i = { ...base, P: 60000, W: 30000, Jc: 14000, Ji: 8000, Jp: 500, seaportCapacity: 0 };
    const capped = computeTargets({ ...i, freightLink: false });
    const linked = computeTargets({ ...i, freightLink: true });
    const seaport = computeTargets({ ...i, freightLink: false, seaportCapacity: 6000 });
    expect(linked.i).toBeGreaterThan(0);
    expect(capped.i).toBeCloseTo(linked.i * 0.25, 6);
    expect(seaport.i).toBeCloseTo(linked.i, 6);
    expect(capped.notes.some((n) => n.includes('seaport'))).toBe(true);
  });

  it('adds modifiers, neighbours and other bonuses', () => {
    const t0 = computeTargets(base);
    const t1 = computeTargets({ ...base, budget: { r: 2, c: 8, i: -5 }, industry: -4, extraC: 3 });
    expect(t1.r).toBeCloseTo(t0.r + 2, 6);
    expect(t1.c).toBeCloseTo(t0.c + 11, 6);
    expect(t1.i).toBeCloseTo(t0.i - 9, 6);
    expect(computeTargets({ ...base, avgPollution: 100, avgCrime: 100 }).r).toBeCloseTo(t0.r - 22, 6);
    expect(computeTargets({ ...base, amenity: 1 }).r).toBeCloseTo(t0.r + 12, 6);
  });

  it('clamps targets and smooths toward them', () => {
    expect(computeTargets({ ...base, tax: { r: 20, c: 20, i: 20 }, avgCrime: 255, Ji: 0 }).r).toBe(-100);
    expect(smooth(0, 100)).toBeCloseTo(35, 9);
    expect(smooth(35, 100)).toBeCloseTo(57.75, 9);
    expect(smooth(-100, -100)).toBe(-100);
    expect(smooth(50, 50)).toBe(50);
  });
});

describe('demand: simulation', () => {
  function makeSim(tax: number): SimCore {
    return createTestSim({
      register: (s) => {
        registerSim(s);
        s.queries.provide(PopulationQ, {
          total: () => 5000,
          jobsCommercial: () => 700,
          jobsIndustrial: () => 1500,
          jobsPublic: () => 100,
          workforce: () => 2500,
          unemployment: () => 0.1,
          lifeExpectancy: () => 70,
          education: () => 60,
        });
        s.queries.provide(BudgetQ, {
          taxRate: () => tax,
          funding: () => 1,
          ordinance: () => false,
          modifier: (k: ModifierKey) => (k.startsWith('demand') ? 0 : 1),
          debt: () => 0,
          creditRating: () => 'A',
        });
      },
    });
  }

  it('updates monthly with smoothing and publishes the read model', () => {
    const sim = makeSim(7);
    const target = computeTargets(base);
    runMonths(sim, 1);
    const q = sim.queries.get(DemandQ);
    expect(q.r()).toBeCloseTo(target.r * 0.35, 2);
    expect(q.c()).toBeCloseTo(target.c * 0.35, 2);
    expect(q.i()).toBeCloseTo(target.i * 0.35, 2);
    const model = sim.models.get(DemandModels.Demand);
    expect(model?.r).toBe(q.r());
    runMonths(sim, 1);
    expect(q.c()).toBeCloseTo(target.c * (1 - 0.65 * 0.65), 2);
  });

  it('responds to higher taxes', () => {
    const low = makeSim(7);
    const high = makeSim(12);
    runMonths(low, 3);
    runMonths(high, 3);
    const a = low.queries.get(DemandQ);
    const b = high.queries.get(DemandQ);
    expect(b.r()).toBeLessThan(a.r());
    expect(b.c()).toBeLessThan(a.c());
    expect(b.i()).toBeLessThan(a.i());
  });

  it('round-trips through save and load', () => {
    const a = makeSim(9);
    runMonths(a, 4);
    const save = a.save();
    const b = makeSim(9);
    b.load(save);
    expect(b.hash()).toBe(a.hash());
    expect(b.queries.get(DemandQ).r()).toBe(a.queries.get(DemandQ).r());
    expect(b.models.get(DemandModels.Demand)?.notes).toEqual(a.models.get(DemandModels.Demand)?.notes);
  });
});
