import { describe, expect, it } from 'vitest';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { CrimeQ } from '@features/crime/contracts';
import { PopulationQ, type PopulationQueries } from '@features/population/contracts';
import { FILLERS, PAPERS } from './config';
import { NewspaperModels } from './contracts';
import { approvalOf, buildIssue, headlineOf, ordinal, pickFiller, pollOf, type IssueInput, type PollInputs } from './sim/issue';
import { registerSim } from './sim/register';

interface Town {
  population: number;
  unemployment: number;
}

function fakePopulation(t: Town): PopulationQueries {
  return {
    total: () => t.population,
    jobsCommercial: () => 0,
    jobsIndustrial: () => 0,
    jobsPublic: () => 0,
    workforce: () => t.population * 0.5,
    unemployment: () => t.unemployment,
    lifeExpectancy: () => 74,
    education: () => 95,
  };
}

function makeSim(town: Town = { population: 0, unemployment: 0 }, crime = 0): SimCore {
  return createTestSim({
    register: (s) => {
      registerSim(s);
      s.queries.provide(PopulationQ, fakePopulation(town));
      s.queries.provide(CrimeQ, { at: () => 0, average: () => crime });
    },
  });
}

const calm: PollInputs = { taxes: { r: 7, c: 7, i: 7 }, crime: 20, pollution: 20, traffic: 20, unemployment: 0.04, demandR: 10, lifeExpectancy: 76, education: 100 };

function input(over: Partial<IssueInput> = {}): IssueInput {
  return {
    ...calm,
    paper: PAPERS[0]!,
    date: 'Mar 2004',
    city: 'Testville',
    seed: 9,
    monthIndex: 50,
    size: 64,
    population: 4000,
    lastPopulation: 3990,
    populationYearAgo: 3900,
    funds: 20000,
    fundsChange: 100,
    notices: [],
    recentFillers: [],
    ...over,
  };
}

describe('newspaper', () => {
  it('produces an issue every month from a rotating set of papers', () => {
    const sim = makeSim({ population: 800, unemployment: 0.05 });
    const dates: string[] = [];
    const papers: string[] = [];
    for (let m = 0; m < 4; m++) {
      runMonths(sim, 1);
      const issue = sim.models.get(NewspaperModels.Latest)!;
      dates.push(issue.date);
      papers.push(issue.paper);
      expect(issue.articles.length).toBeGreaterThanOrEqual(3);
      expect(issue.articles.length).toBeLessThanOrEqual(5);
      expect(issue.articles.filter((a) => a.kind === 'opinion')).toHaveLength(1);
      expect(issue.articles.filter((a) => a.kind === 'filler')).toHaveLength(1);
      expect(issue.articles.some((a) => a.kind === 'news')).toBe(true);
    }
    expect(dates).toEqual(['Feb 2000', 'Mar 2000', 'Apr 2000', 'May 2000']);
    expect(new Set(papers).size).toBe(3);
    expect(papers[0]).not.toBe(papers[1]);
  });

  it('has a poll that sums to 1 and an approval between 0 and 1', () => {
    const cases: PollInputs[] = [
      calm,
      { ...calm, crime: 255, pollution: 255, traffic: 255, unemployment: 0.6, demandR: 100, lifeExpectancy: 45, education: 0, taxes: { r: 20, c: 20, i: 20 } },
      { ...calm, crime: 0, pollution: 0, traffic: 0, unemployment: 0, demandR: -100, lifeExpectancy: 92, education: 150, taxes: { r: 0, c: 0, i: 0 } },
      { ...calm, crime: Number.NaN, unemployment: Number.POSITIVE_INFINITY },
    ];
    for (const p of cases) {
      const poll = pollOf(p);
      expect(poll).toHaveLength(8);
      expect(poll.reduce((a, r) => a + r.share, 0)).toBeCloseTo(1, 12);
      for (const r of poll) expect(r.share).toBeGreaterThan(0);
      const a = approvalOf(p, 1000);
      expect(a).toBeGreaterThan(0);
      expect(a).toBeLessThan(1);
    }
    const crimeTop = pollOf({ ...calm, crime: 230 });
    expect(crimeTop.reduce((best, r) => (r.share > best.share ? r : best)).issue).toBe('Crime');
    expect(approvalOf({ ...calm, crime: 230 }, 1000)).toBeLessThan(approvalOf(calm, 1000));
    expect(approvalOf(calm, -500)).toBeLessThan(approvalOf(calm, 500));

    const sim = makeSim({ population: 3000, unemployment: 0.3 });
    runMonths(sim, 1);
    const issue = sim.models.get(NewspaperModels.Latest)!;
    expect(issue.poll.reduce((a, r) => a + r.share, 0)).toBeCloseTo(1, 12);
    expect(issue.poll.reduce((best, r) => (r.share > best.share ? r : best)).issue).toBe('Jobs');
  });

  it('turns a disaster notice into a story with its tile', () => {
    const sim = makeSim({ population: 2000, unemployment: 0.03 });
    const tile = sim.world.idx(17, 31);
    sim.notify({ text: 'Fire breaks out at the old mill. Crews are on their way.', kind: 'alert', tile });
    runMonths(sim, 1);
    const issue = sim.models.get(NewspaperModels.Latest)!;
    const lead = issue.articles[0]!;
    expect(lead.kind).toBe('news');
    expect(lead.headline).toBe('FIRE BREAKS OUT AT THE OLD MILL!');
    expect(lead.tile).toBe(tile);
    expect(lead.body).toContain('grid 17, 31');
    // The notice is not repeated next month.
    runMonths(sim, 1);
    expect(sim.models.get(NewspaperModels.Latest)!.articles.some((a) => a.tile === tile)).toBe(false);
  });

  it('writes headlines from the state of the city', () => {
    const town = { population: 400, unemployment: 0.02 };
    const sim = makeSim(town);
    runMonths(sim, 1);
    town.population = 1200;
    runMonths(sim, 1);
    expect(sim.models.get(NewspaperModels.Latest)!.articles[0]!.headline).toBe('Testville Passes 1,000 Residents');

    const broke = buildIssue(input({ funds: -3200, fundsChange: -900 })).issue;
    expect(broke.articles.map((a) => a.headline)).toContain('City Coffers Run Dry');
    const dark = buildIssue(input({ power: { capacity: 100, demand: 160 } })).issue;
    expect(dark.articles[0]!.headline).toBe('Brownouts Sweep Testville');
    const jobless = buildIssue(input({ unemployment: 0.25 })).issue;
    expect(jobless.articles.map((a) => a.headline)).toContain('Jobless Rate Climbs to 25%');
    const quiet = buildIssue(input()).issue;
    expect(quiet.articles[0]!.headline).toBe('A Quiet Month in Testville');
    expect(quiet.articles).toHaveLength(3);
    const busy = buildIssue(input({ funds: -10, unemployment: 0.3, crime: 200, pollution: 200, traffic: 200 })).issue;
    expect(busy.articles).toHaveLength(5);
    expect(busy.articles.filter((a) => a.kind === 'news')).toHaveLength(3);
  });

  it('has at least 24 fillers and does not repeat one within a year', () => {
    expect(FILLERS.length).toBeGreaterThanOrEqual(24);
    const ctx = { city: 'Testville', street: 'Lantern Row', n: 42, nth: '42nd' };
    const headlines = new Set(FILLERS.map((f) => f(ctx).headline));
    expect(headlines.size).toBe(FILLERS.length);
    for (const f of FILLERS) expect(f(ctx).body.length).toBeGreaterThan(60);
    const recent: number[] = [];
    for (let m = 0; m < 60; m++) {
      const k = pickFiller(5, m, recent);
      expect(recent.includes(k)).toBe(false);
      recent.push(k);
      while (recent.length > 12) recent.shift();
    }
    expect(ordinal(1)).toBe('1st');
    expect(ordinal(12)).toBe('12th');
    expect(ordinal(23)).toBe('23rd');
    expect(ordinal(111)).toBe('111th');
    expect(headlineOf('Short one', false)).toBe('Short one');
  });

  it('round-trips through save and load', () => {
    const sim = makeSim({ population: 1500, unemployment: 0.1 }, 90);
    runMonths(sim, 3);
    sim.notify({ text: 'A new road link to the neighbours opened.', kind: 'good' });
    const copy = makeSim({ population: 1500, unemployment: 0.1 }, 90);
    copy.load(sim.save());
    expect(copy.hash()).toBe(sim.hash());
    expect(copy.models.get(NewspaperModels.Latest)).toEqual(sim.models.get(NewspaperModels.Latest));
    runMonths(sim, 2);
    runMonths(copy, 2);
    expect(copy.hash()).toBe(sim.hash());
  });
});
