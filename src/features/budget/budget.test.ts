import { describe, expect, it } from 'vitest';
import type { CommandDef, CommandResult } from '@core/bus';
import type { StructureDef } from '@core/grid';
import { CoreEvents, createTestSim, runMonths, SimCore, type Notice } from '@core/sim';
import { IndustryQ } from '@features/industry/contracts';
import { LandValueQ } from '@features/land-value/contracts';
import { PopulationQ, type PopulationQueries } from '@features/population/contracts';
import { ADDITIVE_KEYS, NUCLEAR_KEY, NUCLEAR_LOCK, ORDINANCES } from './config';
import { BudgetCommands, BudgetEvents, BudgetModels, BudgetQ, type ModifierKey } from './contracts';
import { bookAmount, creditRatingOf, interestFor, modifiersOf, monthlyTaxes, ordinanceAmount, ratingFor } from './sim/rules';
import { registerSim } from './sim/register';

const STATION: StructureDef = { key: 'test.station', owner: 'test', name: 'Station', category: 'service', w: 1, h: 1, cost: 0, maintenance: 20, budget: 'police' };
const PLANT: StructureDef = { key: 'test.plant', owner: 'test', name: 'Plant', category: 'plant', w: 1, h: 1, cost: 0, maintenance: 30, budget: 'power' };

interface CityNumbers {
  residents: number;
  commercial: number;
  industrial: number;
  landValue?: number;
  industryMultiplier?: number;
}

function fakePopulation(c: CityNumbers): PopulationQueries {
  return {
    total: () => c.residents,
    jobsCommercial: () => c.commercial,
    jobsIndustrial: () => c.industrial,
    jobsPublic: () => 0,
    workforce: () => c.residents * 0.5,
    unemployment: () => 0.05,
    lifeExpectancy: () => 74,
    education: () => 90,
  };
}

function makeSim(c: CityNumbers = { residents: 0, commercial: 0, industrial: 0 }, funds?: number): SimCore {
  return createTestSim({
    funds,
    register: (s) => {
      registerSim(s);
      s.structures.define([STATION, PLANT]);
      s.queries.provide(PopulationQ, fakePopulation(c));
      s.queries.provide(LandValueQ, { at: () => 0, average: () => c.landValue ?? 90 });
      s.queries.provide(IndustryQ, { pollutionFactor: () => 1, demandModifier: () => 0, taxMultiplier: () => c.industryMultiplier ?? 1 });
    },
  });
}

function exec<P, R>(sim: SimCore, def: CommandDef<P, R>, payload: P): CommandResult<R> {
  return sim.commands.execute(def, payload, 'player');
}
const balanced = (sim: SimCore): boolean => sim.treasury.funds === sim.treasury.opening + sim.treasury.net;

describe('budget: taxes and spending', () => {
  it('collects property taxes monthly by the SPEC formula', () => {
    const sim = makeSim({ residents: 12000, commercial: 3000, industrial: 2000 });
    runMonths(sim, 1);
    expect(sim.treasury.income['tax.r']).toBe(350); // 12,000 x 7 x 0.05 / 12
    expect(sim.treasury.income['tax.c']).toBe(157); // 157.5, the half credit carries over
    expect(sim.treasury.income['tax.i']).toBe(93); // 2,000 x 7 x 0.08 / 12 = 93.33
    runMonths(sim, 1);
    expect(sim.treasury.income['tax.c']).toBe(315);
    exec(sim, BudgetCommands.SetTax, { zone: 'r', rate: 10 });
    runMonths(sim, 1);
    expect(sim.treasury.income['tax.r']).toBe(350 * 2 + 500);
    expect(sim.queries.get(BudgetQ).taxRate('r')).toBe(10);
    expect(exec(sim, BudgetCommands.SetTax, { zone: 'r', rate: 99 }).ok).toBe(true);
    expect(sim.queries.get(BudgetQ).taxRate('r')).toBe(20);

    const rich = monthlyTaxes({ residents: 12000, jobsCommercial: 0, jobsIndustrial: 2000, rates: { r: 7, c: 7, i: 7 }, avgLandValue: 150, industryMultiplier: 1.5 });
    expect(rich.r).toBeCloseTo((4200 * 1.2) / 12, 9);
    expect(rich.i).toBeCloseTo((1120 * 1.5 * 1.2) / 12, 9);
    expect(balanced(sim)).toBe(true);
  });

  it('charges structure upkeep scaled by department funding', () => {
    const sim = makeSim();
    sim.structures.place(STATION.key, 1, 1);
    sim.structures.place(PLANT.key, 3, 3);
    exec(sim, BudgetCommands.SetFunding, { dept: 'police', level: 0.5 });
    runMonths(sim, 1);
    expect(sim.treasury.expense['upkeep.police']).toBe(10);
    expect(sim.treasury.expense['upkeep.power']).toBe(30);
    exec(sim, BudgetCommands.SetFunding, { dept: 'police', level: 1.7 });
    expect(sim.queries.get(BudgetQ).funding('police')).toBe(1.2);
    runMonths(sim, 1);
    expect(sim.treasury.expense['upkeep.police']).toBe(10 + 24);
    expect(sim.queries.get(BudgetQ).funding('transit')).toBe(1);
    expect(exec(sim, BudgetCommands.SetFunding, { dept: 'power' as 'police', level: 0.2 }).ok).toBe(false);
    expect(balanced(sim)).toBe(true);
  });
});

describe('budget: ordinances', () => {
  it('books each ordinance’s monthly amount and applies its modifier', () => {
    const c = { residents: 10000, commercial: 2000, industrial: 0 };
    for (const def of ORDINANCES) {
      const sim = makeSim(c);
      expect(exec(sim, BudgetCommands.SetOrdinance, { key: def.key, on: true }).ok).toBe(true);
      runMonths(sim, 1);
      const raw = ordinanceAmount(def, { residents: c.residents, commercial: c.commercial });
      const expected = Math.sign(raw) * Math.floor(Math.abs(raw) + 1e-9);
      const net = (sim.treasury.income['ordinances'] ?? 0) - (sim.treasury.expense['ordinances'] ?? 0);
      expect(net, def.key).toBe(expected);
      const q = sim.queries.get(BudgetQ);
      expect(q.ordinance(def.key)).toBe(true);
      for (const [k, v] of Object.entries(def.mods) as Array<[ModifierKey, number]>) expect(q.modifier(k), `${def.key} ${k}`).toBeCloseTo(v, 12);
    }
    const levy = ORDINANCES.find((o) => o.key === 'salesLevy')!;
    expect(ordinanceAmount(levy, { residents: 0, commercial: 2000 })).toBeCloseTo(8, 12);
    const watch = ORDINANCES.find((o) => o.key === 'watchGroups')!;
    expect(ordinanceAmount(watch, { residents: 100, commercial: 0 })).toBe(-1); // minimum ¤1
    expect(ordinanceAmount(ORDINANCES.find((o) => o.key === 'nuclearFree')!, { residents: 5000, commercial: 0 })).toBe(0);
  });

  it('multiplies multipliers and adds demand modifiers across ordinances', () => {
    const m = modifiersOf(['watchGroups', 'youthSports', 'gamingLicence', 'salesLevy', 'parkingFees', 'tourismAds', 'cleanAir', 'businessGrants']);
    expect(m.crime).toBeCloseTo(0.9 * 0.95 * 1.08, 12);
    expect(m.demandC).toBe(-6 - 2 + 8);
    expect(m.demandI).toBe(-5 + 8);
    expect(m.pollution).toBeCloseTo(0.85, 12);
    expect(m.traffic).toBeCloseTo(0.95, 12);
    const none = modifiersOf([]);
    for (const [k, v] of Object.entries(none) as Array<[ModifierKey, number]>) expect(v).toBe(ADDITIVE_KEYS.includes(k) ? 0 : 1);

    const sim = makeSim();
    exec(sim, BudgetCommands.SetOrdinance, { key: 'transitSubsidy', on: true });
    exec(sim, BudgetCommands.SetOrdinance, { key: 'parkingFees', on: true });
    expect(sim.queries.get(BudgetQ).modifier('traffic')).toBeCloseTo(0.9 * 0.95, 12);
    exec(sim, BudgetCommands.SetOrdinance, { key: 'parkingFees', on: false });
    expect(sim.queries.get(BudgetQ).modifier('traffic')).toBeCloseTo(0.9, 12);
    expect(exec(sim, BudgetCommands.SetOrdinance, { key: 'freeHats', on: true }).ok).toBe(false);
  });

  it('bans nuclear plants while the Nuclear-Free Zone is enacted', () => {
    const sim = makeSim();
    exec(sim, BudgetCommands.SetOrdinance, { key: 'nuclearFree', on: true });
    expect(sim.structures.lockOf(NUCLEAR_KEY)).toBe(NUCLEAR_LOCK);
    const copy = makeSim();
    copy.load(sim.save());
    expect(copy.structures.lockOf(NUCLEAR_KEY)).toBe(NUCLEAR_LOCK);
    exec(sim, BudgetCommands.SetOrdinance, { key: 'nuclearFree', on: false });
    expect(sim.structures.lockOf(NUCLEAR_KEY)).toBeNull();
  });
});

describe('budget: bonds', () => {
  it('issues bonds at the rating rate, charges interest monthly and repays the principal', () => {
    const sim = makeSim();
    const before = sim.treasury.funds;
    const r = exec(sim, BudgetCommands.IssueBond, undefined);
    expect(r.ok && r.data.rate).toBe(6); // a young city is rated A
    expect(sim.treasury.funds).toBe(before + 10000);
    expect(sim.queries.get(BudgetQ).debt()).toBe(10000);
    runMonths(sim, 1);
    expect(sim.treasury.expense['bond.interest']).toBe(50); // 10,000 x 6% / 12
    const id = sim.models.get(BudgetModels.State)!.bonds[0]!.id;
    const funds = sim.treasury.funds;
    expect(exec(sim, BudgetCommands.RepayBond, { id }).ok).toBe(true);
    expect(sim.treasury.funds).toBe(funds - 10000);
    expect(sim.queries.get(BudgetQ).debt()).toBe(0);
    expect(exec(sim, BudgetCommands.RepayBond, { id }).ok).toBe(false);
    for (let k = 0; k < 8; k++) expect(exec(sim, BudgetCommands.IssueBond, undefined).ok).toBe(true);
    expect(exec(sim, BudgetCommands.IssueBond, undefined).ok).toBe(false);
    expect(balanced(sim)).toBe(true);
  });

  it('refuses to repay without the cash', () => {
    const sim = makeSim();
    exec(sim, BudgetCommands.IssueBond, undefined);
    sim.treasury.spend(sim.treasury.funds - 500, 'test');
    const id = sim.models.get(BudgetModels.State)!.bonds[0]!.id;
    expect(exec(sim, BudgetCommands.RepayBond, { id }).ok).toBe(false);
  });

  it('rates credit by debt over yearly income', () => {
    expect(ratingFor(0)).toBe('AAA');
    expect(ratingFor(0.3)).toBe('AAA');
    expect(ratingFor(0.31)).toBe('AA');
    expect(ratingFor(0.6)).toBe('AA');
    expect(ratingFor(1)).toBe('A');
    expect(ratingFor(1.6)).toBe('BBB');
    expect(ratingFor(2.4)).toBe('BB');
    expect(ratingFor(3.5)).toBe('B');
    expect(ratingFor(3.51)).toBe('C');
    expect(['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'C'].map(interestFor)).toEqual([4, 5, 6, 8, 10, 12, 15]);
    expect(creditRatingOf(1e9, 1, 23)).toBe('A');
    expect(creditRatingOf(20000, 10000, 24)).toBe('BB');
    expect(creditRatingOf(0, 0, 40)).toBe('AAA');

    // After two years the real ratio counts: 80,000 of debt on 24,500 of yearly income (3.3 -> B).
    const sim = makeSim({ residents: 70000, commercial: 0, industrial: 0 }, 100000);
    for (let k = 0; k < 8; k++) exec(sim, BudgetCommands.IssueBond, undefined);
    runMonths(sim, 25);
    expect(sim.queries.get(BudgetQ).creditRating()).toBe('B');
  });

  it('starts a Gritty city with a ¤10,000 bond at 8%', () => {
    const sim = new SimCore();
    registerSim(sim);
    sim.newGame({ size: 64, seed: 3, name: 'Grit', startYear: 1950, difficulty: 2 });
    sim.found();
    expect(sim.treasury.funds).toBe(20000);
    const bonds = sim.models.get(BudgetModels.State)!.bonds;
    expect(bonds).toHaveLength(1);
    expect(bonds[0]).toMatchObject({ principal: 10000, rate: 8, issuedYear: 1950 });
    expect(sim.queries.get(BudgetQ).debt()).toBe(10000);
    expect(balanced(sim)).toBe(true);

    const steady = new SimCore();
    registerSim(steady);
    steady.newGame({ size: 64, seed: 3, name: 'Calm', startYear: 1950, difficulty: 1 });
    steady.found();
    expect(steady.queries.get(BudgetQ).debt()).toBe(0);
    expect(steady.treasury.funds).toBe(10000);
  });
});

describe('budget: year close and recall', () => {
  it('closes the books on the first tick of January', () => {
    const sim = makeSim({ residents: 12000, commercial: 3000, industrial: 2000 });
    const closed: Array<{ year: number; income: number; expense: number }> = [];
    sim.events.on(BudgetEvents.YearClosed, (e) => closed.push(e));
    runMonths(sim, 11);
    sim.run(23);
    expect(closed).toHaveLength(0);
    sim.run(1);
    expect(closed).toEqual([{ year: 2000, income: 4200 + 1890 + 1120, expense: 0 }]);
    expect(sim.treasury.lastIncome['tax.r']).toBe(4200);
    expect(sim.treasury.income).toEqual({});
    expect(sim.models.get(BudgetModels.State)!.lastIncome['tax.c']).toBe(1890);
    runMonths(sim, 12);
    expect(closed).toHaveLength(2);
    expect(closed[1]!.year).toBe(2001);
    expect(balanced(sim)).toBe(true);
  });

  it('warns at 3 and 9 months in debt and recalls the mayor after 12', () => {
    const sim = makeSim(undefined, -5000);
    const notices: Notice[] = [];
    const recalls: number[] = [];
    sim.events.on(CoreEvents.Notice, (n) => notices.push(n));
    sim.events.on(BudgetEvents.Recalled, (e) => recalls.push(e.year));
    runMonths(sim, 3);
    expect(notices.filter((n) => n.text.includes('in the red for 3 months'))).toHaveLength(1);
    runMonths(sim, 6);
    expect(notices.filter((n) => n.text.includes('in the red for 9 months'))).toHaveLength(1);
    runMonths(sim, 2);
    expect(recalls).toHaveLength(0);
    runMonths(sim, 1);
    expect(recalls).toHaveLength(1);
    const model = sim.models.get(BudgetModels.State)!;
    expect(model.recalled).toBe(true);
    expect(model.monthsInDebt).toBe(12);
    runMonths(sim, 2);
    expect(recalls).toHaveLength(1);
  });

  it('offers the bailout once per city', () => {
    const sim = makeSim(undefined, -5000);
    expect(exec(sim, BudgetCommands.AcceptBailout, undefined).ok).toBe(false);
    runMonths(sim, 12);
    expect(exec(sim, BudgetCommands.AcceptBailout, undefined).ok).toBe(true);
    expect(sim.treasury.funds).toBe(10000);
    expect(sim.models.get(BudgetModels.State)!.recalled).toBe(false);
    sim.treasury.spend(20000, 'test');
    runMonths(sim, 12);
    expect(sim.models.get(BudgetModels.State)!.recalled).toBe(true);
    const again = exec(sim, BudgetCommands.AcceptBailout, undefined);
    expect(again.ok).toBe(false);
    expect(balanced(sim)).toBe(true);
  });

  it('keeps the books exact: funds = opening + net', () => {
    const sim = makeSim({ residents: 7777, commercial: 1234, industrial: 987, landValue: 113, industryMultiplier: 1.13 });
    sim.structures.place(STATION.key, 1, 1);
    sim.structures.place(PLANT.key, 3, 3);
    exec(sim, BudgetCommands.SetOrdinance, { key: 'freeClinics', on: true });
    exec(sim, BudgetCommands.SetOrdinance, { key: 'salesLevy', on: true });
    exec(sim, BudgetCommands.SetFunding, { dept: 'police', level: 0.73 });
    exec(sim, BudgetCommands.IssueBond, undefined);
    for (let m = 0; m < 30; m++) {
      runMonths(sim, 1);
      if (m === 7) exec(sim, BudgetCommands.SetTax, { zone: 'c', rate: 13 });
      if (m === 15) exec(sim, BudgetCommands.RepayBond, { id: sim.models.get(BudgetModels.State)!.bonds[0]!.id });
      expect(balanced(sim)).toBe(true);
      expect(Number.isInteger(sim.treasury.funds)).toBe(true);
    }
    const carry: Record<string, number> = {};
    let total = 0;
    for (let k = 0; k < 12; k++) total += bookAmount(carry, 'x', 10.25);
    expect(total).toBe(123);
  });
});

describe('budget: persistence and determinism', () => {
  const script = (sim: SimCore): void => {
    exec(sim, BudgetCommands.SetOrdinance, { key: 'tourismAds', on: true });
    exec(sim, BudgetCommands.SetTax, { zone: 'i', rate: 9 });
    exec(sim, BudgetCommands.IssueBond, undefined);
    runMonths(sim, 7);
    exec(sim, BudgetCommands.SetFunding, { dept: 'education', level: 0.8 });
    runMonths(sim, 8);
  };

  it('round-trips through save and load', () => {
    const c = { residents: 6400, commercial: 900, industrial: 1100, landValue: 70 };
    const sim = makeSim(c);
    sim.structures.place(STATION.key, 1, 1);
    script(sim);
    const copy = makeSim(c);
    copy.load(sim.save());
    expect(copy.hash()).toBe(sim.hash());
    expect(copy.queries.get(BudgetQ).modifier('demandC')).toBe(8);
    expect(copy.models.get(BudgetModels.State)!.bonds).toEqual(sim.models.get(BudgetModels.State)!.bonds);
    runMonths(sim, 5);
    runMonths(copy, 5);
    expect(copy.hash()).toBe(sim.hash());
  });

  it('is deterministic for the same commands', () => {
    const c = { residents: 3000, commercial: 500, industrial: 700 };
    const a = makeSim(c);
    const b = makeSim(c);
    script(a);
    script(b);
    runMonths(a, 12);
    runMonths(b, 12);
    expect(a.hash()).toBe(b.hash());
  });
});
