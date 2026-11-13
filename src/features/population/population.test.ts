import { describe, expect, it } from 'vitest';
import type { StructureDef } from '@core/grid';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { ServicesQ, type ServicesQueries, type ServiceKind } from '@features/services/contracts';
import { AGE_GROUPS, deathRate } from './config';
import { PopulationModels, PopulationQ } from './contracts';
import { ageOneYear, emptyAges, lifeTarget, migrate, sum, unemploymentOf, workforceOf, educationTarget } from './sim/ages';
import { registerSim } from './sim/register';

const def = (key: string, owner: string): StructureDef => ({ key, owner, name: key, category: 'test', w: 1, h: 1, cost: 0 });
const DEFS: StructureDef[] = [def('zoning.res', 'zoning'), def('zoning.com', 'zoning'), def('zoning.ind', 'zoning'), def('services.prison', 'services'), def('test.hall', 'test')];

function fakeServices(cov: Partial<Record<ServiceKind, number>>, culture = 0): ServicesQueries {
  return {
    coverage: () => 0,
    cityCoverage: (k) => cov[k] ?? 0,
    stationCount: () => 0,
    prisonLoad: () => 0,
    culture: () => culture,
  };
}

function makeSim(extra?: (s: SimCore) => void): SimCore {
  return createTestSim({
    register: (s) => {
      registerSim(s);
      s.structures.define(DEFS);
      extra?.(s);
    },
  });
}

function place(sim: SimCore, key: string, x: number, y: number, init: { pop?: number; jobs?: number }) {
  const s = sim.structures.place(key, x, y, init);
  if (typeof s === 'string') throw new Error(s);
  return s;
}

describe('population', () => {
  it('counts residents and jobs by sector from the structures, without prisoners', () => {
    const sim = makeSim();
    place(sim, 'zoning.res', 1, 1, { pop: 500 });
    place(sim, 'zoning.com', 3, 1, { jobs: 100 });
    place(sim, 'zoning.ind', 5, 1, { jobs: 200 });
    place(sim, 'test.hall', 7, 1, { jobs: 50 });
    place(sim, 'services.prison', 9, 1, { pop: 300, jobs: 20 });
    runMonths(sim, 1);
    const q = sim.queries.get(PopulationQ);
    expect(q.total()).toBe(500);
    expect(q.jobsCommercial()).toBe(100);
    expect(q.jobsIndustrial()).toBe(200);
    expect(q.jobsPublic()).toBe(70);
    expect(sim.populationProbe()).toBe(500);
    expect(sim.models.get(PopulationModels.State)!.jobs).toBe(370);
  });

  it('keeps the age groups summing to the residents as people move in and out', () => {
    const grown = migrate(emptyAges(), 1000);
    expect(sum(grown)).toBeCloseTo(1000, 9);
    expect(grown[5]).toBeCloseTo(150, 9); // 60% over four groups aged 20-39
    expect(grown[0]).toBeCloseTo(62.5, 9); // 25% over four groups of children
    const shrunk = migrate(grown, 400);
    expect(sum(shrunk)).toBeCloseTo(400, 9);
    expect(shrunk[5]! / shrunk[0]!).toBeCloseTo(150 / 62.5, 9);
    expect(sum(migrate(grown, 0))).toBe(0);

    const sim = makeSim();
    const home = place(sim, 'zoning.res', 1, 1, { pop: 1200 });
    runMonths(sim, 1);
    expect(sum(sim.models.get(PopulationModels.State)!.ages)).toBeGreaterThan(1200 - AGE_GROUPS);
    for (const pop of [3000, 800, 5000, 0, 250]) {
      home.pop = pop;
      runMonths(sim, 1);
      const ages = sim.models.get(PopulationModels.State)!.ages;
      expect(Math.abs(sum(ages) - pop)).toBeLessThanOrEqual(AGE_GROUPS / 2);
      expect(sim.queries.get(PopulationQ).total()).toBe(pop);
    }
  });

  it('ages everyone one fifth of a group per year', () => {
    const ages = emptyAges();
    ages[0] = 1000;
    ages[16] = 500;
    const y = ageOneYear(ages, 75);
    expect(y.ages[0]).toBeCloseTo(800, 9);
    expect(y.ages[1]).toBeCloseTo(200, 9);
    expect(y.births).toBe(0);
    // Group 16 (80-84) keeps 400 minus deaths; 100 move into 85+.
    expect(y.ages[16]).toBeCloseTo(400 * (1 - deathRate(16, 75)), 9);
    expect(y.ages[17]).toBeCloseTo(100 * (1 - deathRate(17, 75)), 9);
  });

  it('has births from young adults and deaths among the old, both set by life expectancy', () => {
    const ages = emptyAges();
    ages[5] = 1000;
    ages[17] = 1000;
    const y = ageOneYear(ages, 75);
    expect(y.births).toBeCloseTo(12, 9);
    expect(y.deaths).toBeCloseTo(1000 * deathRate(17, 75), 9);
    const short = ageOneYear(ages, 55);
    expect(short.births).toBeLessThan(y.births);
    expect(short.deaths).toBeGreaterThan(y.deaths);
    expect(deathRate(5, 75)).toBe(0);
    expect(deathRate(17, 40)).toBe(0.95);
  });

  it('computes the workforce and unemployment', () => {
    const ages = emptyAges();
    for (let k = 4; k <= 12; k++) ages[k] = 100;
    ages[2] = 500;
    ages[15] = 500;
    expect(workforceOf(ages)).toBeCloseTo(666, 9);
    expect(unemploymentOf(333, 666)).toBeCloseTo(0.5, 9);
    expect(unemploymentOf(900, 666)).toBe(0);
    expect(unemploymentOf(10, 0)).toBe(0);

    const sim = makeSim();
    place(sim, 'zoning.res', 1, 1, { pop: 2000 });
    place(sim, 'zoning.ind', 3, 3, { jobs: 300 });
    runMonths(sim, 1);
    const q = sim.queries.get(PopulationQ);
    expect(q.workforce()).toBeGreaterThan(0);
    expect(q.unemployment()).toBeCloseTo(1 - 300 / q.workforce(), 9);
  });

  it('moves life expectancy and education toward their coverage-driven targets', () => {
    expect(lifeTarget({ health: 1, pollution: 0, culture: 0, healthModifier: 1 })).toBe(80);
    expect(lifeTarget({ health: 0, pollution: 255, culture: 0, healthModifier: 1 })).toBe(48);
    expect(lifeTarget({ health: 1, pollution: 0, culture: 1, healthModifier: 1.1 })).toBeCloseTo(86, 9);
    expect(educationTarget(1, 1)).toBe(130);
    expect(educationTarget(0, 0)).toBe(40);

    const served = makeSim((s) => s.queries.provide(ServicesQ, fakeServices({ health: 1, education: 1 })));
    const unserved = makeSim();
    for (const sim of [served, unserved]) place(sim, 'zoning.res', 1, 1, { pop: 1000 });
    runMonths(served, 120);
    runMonths(unserved, 120);
    const a = served.queries.get(PopulationQ);
    const b = unserved.queries.get(PopulationQ);
    expect(a.lifeExpectancy()).toBeGreaterThan(79);
    expect(b.lifeExpectancy()).toBeLessThan(59);
    // Education moves slowly: 2% a month toward 110 from 40.
    expect(a.education()).toBeCloseTo(110 - 70 * Math.pow(0.98, 120), 6);
    expect(b.education()).toBeCloseTo(40, 6);
  });

  it('never produces NaN or negative values', () => {
    const sim = makeSim((s) => s.queries.provide(ServicesQ, fakeServices({ health: 0.4, education: 0.6 }, 0.3)));
    const home = place(sim, 'zoning.res', 1, 1, { pop: 10 });
    place(sim, 'zoning.com', 3, 3, { jobs: 40 });
    for (let m = 0; m < 360; m++) {
      home.pop = Math.round(5000 * (1 + Math.sin(m / 7))) + (m % 13) * 3;
      runMonths(sim, 1);
      const st = sim.models.get(PopulationModels.State)!;
      for (const v of [...st.ages, st.total, st.workforce, st.jobs, st.unemployment, st.lifeExpectancy, st.education]) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
      }
      expect(st.unemployment).toBeLessThanOrEqual(1);
    }
  });

  it('round-trips through save and load', () => {
    const sim = makeSim((s) => s.queries.provide(ServicesQ, fakeServices({ health: 0.5 })));
    place(sim, 'zoning.res', 1, 1, { pop: 4321 });
    runMonths(sim, 15);
    const copy = makeSim((s) => s.queries.provide(ServicesQ, fakeServices({ health: 0.5 })));
    copy.load(sim.save());
    expect(copy.hash()).toBe(sim.hash());
    expect(copy.queries.get(PopulationQ).lifeExpectancy()).toBe(sim.queries.get(PopulationQ).lifeExpectancy());
    runMonths(sim, 14);
    runMonths(copy, 14);
    expect(copy.hash()).toBe(sim.hash());
  });
});
