import { describe, expect, it } from 'vitest';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { PopulationQ, type PopulationQueries } from '@features/population/contracts';
import { SECTORS } from './config';
import { IndustryCommands, IndustryModels, IndustryQ } from './contracts';
import { demandModifierOf, drift, pollutionFactorOf, targetShares, taxMultiplierOf } from './sim/mix';
import { registerSim } from './sim/register';

function fakePopulation(education: number, jobsIndustrial = 1000): PopulationQueries {
  return {
    total: () => 5000,
    jobsCommercial: () => 800,
    jobsIndustrial: () => jobsIndustrial,
    jobsPublic: () => 200,
    workforce: () => 2500,
    unemployment: () => 0.05,
    lifeExpectancy: () => 72,
    education: () => education,
  };
}

function makeSim(education: number, startYear = 2000): SimCore {
  return createTestSim({
    startYear,
    register: (s) => {
      registerSim(s);
      s.queries.provide(PopulationQ, fakePopulation(education));
    },
  });
}

const total = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0);
const idx = (key: string): number => SECTORS.findIndex((s) => s.key === key);

describe('industry mix', () => {
  it('keeps shares summing to 1 and leaves out sectors that do not exist yet', () => {
    const zero = SECTORS.map(() => 0);
    for (const [eq, year] of [
      [40, 1900],
      [70, 1960],
      [140, 2050],
    ] as const) {
      const t = targetShares(eq, year, zero);
      expect(total(t)).toBeCloseTo(1, 12);
      t.forEach((v, k) => {
        if (year < SECTORS[k]!.firstYear) expect(v).toBe(0);
        else expect(v).toBeGreaterThan(0);
      });
    }
    const t1900 = targetShares(40, 1900, zero);
    expect(t1900[idx('electronics')]).toBe(0);
    expect(t1900[idx('petro')]).toBe(0);
    const d = drift(t1900, targetShares(140, 2050, zero), 0.3);
    expect(total(d)).toBeCloseTo(1, 12);

    const sim = makeSim(90);
    runMonths(sim, 5);
    const rows = sim.models.get(IndustryModels.Rows)!;
    expect(rows).toHaveLength(8);
    expect(total(rows.map((r) => r.share))).toBeCloseTo(1, 10);
    expect(total(rows.map((r) => r.jobs))).toBeGreaterThan(990);
  });

  it('matches the SPEC pollution factor anchors', () => {
    const zero = SECTORS.map(() => 0);
    expect(pollutionFactorOf(targetShares(40, 1900, zero))).toBeGreaterThan(1.05);
    expect(pollutionFactorOf(targetShares(40, 1900, zero))).toBeLessThan(1.3);
    expect(pollutionFactorOf(targetShares(130, 2000, zero))).toBeGreaterThan(0.4);
    expect(pollutionFactorOf(targetShares(130, 2000, zero))).toBeLessThan(0.65);
  });

  it('shifts toward high tech and cleaner industry as education rises', () => {
    const low = makeSim(40);
    const high = makeSim(140);
    runMonths(low, 36);
    runMonths(high, 36);
    const tech = (sim: SimCore): number => {
      const rows = sim.models.get(IndustryModels.Rows)!;
      return rows[idx('electronics')]!.share + rows[idx('biotech')]!.share;
    };
    expect(tech(high)).toBeGreaterThan(tech(low) + 0.25);
    expect(high.queries.get(IndustryQ).pollutionFactor()).toBeLessThan(low.queries.get(IndustryQ).pollutionFactor() - 0.3);
  });

  it('shows a rising trend for sectors that grew over the year', () => {
    let education = 40;
    const sim = createTestSim({
      register: (s) => {
        registerSim(s);
        s.queries.provide(PopulationQ, { ...fakePopulation(40), education: () => education });
      },
    });
    runMonths(sim, 12);
    education = 140;
    runMonths(sim, 6);
    const rows = sim.models.get(IndustryModels.Rows)!;
    expect(rows[idx('biotech')]!.trend).toBe(1);
    expect(rows[idx('heavy')]!.trend).toBe(-1);
  });

  it('applies per-sector tax adjustments to revenue, demand and the mix', () => {
    const taxed = makeSim(70);
    const plain = makeSim(70);
    runMonths(taxed, 1);
    runMonths(plain, 1);
    expect(taxed.queries.get(IndustryQ).taxMultiplier()).toBeCloseTo(1, 12);
    expect(taxed.queries.get(IndustryQ).demandModifier()).toBeCloseTo(0, 12);
    const r = taxed.commands.execute(IndustryCommands.SetTax, { industry: 'heavy', adjust: 9 });
    expect(r.ok).toBe(true);
    const share = taxed.models.get(IndustryModels.Rows)![idx('heavy')]!.share;
    expect(taxed.models.get(IndustryModels.Rows)![idx('heavy')]!.adjust).toBe(5);
    const q = taxed.queries.get(IndustryQ);
    expect(q.taxMultiplier()).toBeCloseTo(1 + (share * 5) / 7, 10);
    expect(q.demandModifier()).toBeCloseTo(-4 * share * 5, 10);
    runMonths(taxed, 24);
    runMonths(plain, 24);
    const heavyTaxed = taxed.models.get(IndustryModels.Rows)![idx('heavy')]!.share;
    const heavyPlain = plain.models.get(IndustryModels.Rows)![idx('heavy')]!.share;
    expect(heavyTaxed).toBeLessThan(heavyPlain * 0.75);
    expect(taxed.commands.execute(IndustryCommands.SetTax, { industry: 'unicorns', adjust: 1 }).ok).toBe(false);
    // A tax cut raises demand and lowers revenue.
    const shares = SECTORS.map(() => 1 / 8);
    const cut = SECTORS.map(() => -2);
    expect(demandModifierOf(shares, cut)).toBeCloseTo(8, 10);
    expect(taxMultiplierOf(shares, cut)).toBeCloseTo(1 - 2 / 7, 10);
  });

  it('round-trips through save and load', () => {
    const sim = makeSim(110);
    runMonths(sim, 14);
    sim.commands.execute(IndustryCommands.SetTax, { industry: 'textiles', adjust: -3 });
    const copy = makeSim(110);
    copy.load(sim.save());
    expect(copy.hash()).toBe(sim.hash());
    runMonths(sim, 3);
    runMonths(copy, 3);
    expect(copy.hash()).toBe(sim.hash());
  });
});
