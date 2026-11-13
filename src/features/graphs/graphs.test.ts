import { describe, expect, it } from 'vitest';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { PopulationQ, type PopulationQueries } from '@features/population/contracts';
import { HISTORY_MONTHS } from './config';
import { GRAPH_SERIES, GraphsCommands } from './contracts';
import { aggregate, History, rangeFor, Ring } from './sim/history';
import { registerSim } from './sim/register';

function fakePopulation(counter: { month: number }): PopulationQueries {
  return {
    total: () => counter.month * 100,
    jobsCommercial: () => counter.month * 10,
    jobsIndustrial: () => counter.month * 20,
    jobsPublic: () => 0,
    workforce: () => 0,
    unemployment: () => 0,
    lifeExpectancy: () => 70 + counter.month / 100,
    education: () => 80,
  };
}

function makeSim(counter: { month: number }): SimCore {
  return createTestSim({
    register: (s) => {
      registerSim(s);
      s.queries.provide(PopulationQ, fakePopulation(counter));
    },
  });
}

/** Runs month by month, bumping the counter before each sample. */
function advance(sim: SimCore, counter: { month: number }, months: number): void {
  for (let k = 0; k < months; k++) {
    counter.month++;
    runMonths(sim, 1);
  }
}

describe('graphs', () => {
  it('samples every series once a month', () => {
    const counter = { month: 0 };
    const sim = makeSim(counter);
    advance(sim, counter, 3);
    const r = sim.commands.execute(GraphsCommands.History, { years: 1 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const s of GRAPH_SERIES) expect(r.data[s]).toHaveLength(3);
    expect(r.data.population).toEqual([100, 200, 300]);
    expect(r.data.residential).toEqual([100, 200, 300]);
    expect(r.data.commercial).toEqual([10, 20, 30]);
    expect(r.data.industrial).toEqual([20, 40, 60]);
    expect(r.data.funds).toEqual([10000, 10000, 10000]);
    expect(r.data.education).toEqual([80, 80, 80]);
    expect(r.data.crime).toEqual([0, 0, 0]);
  });

  it('keeps at most 1,200 months in the ring buffers', () => {
    const ring = new Ring(5);
    for (let k = 1; k <= 8; k++) ring.push(k);
    expect(ring.length).toBe(5);
    expect(ring.toArray()).toEqual([4, 5, 6, 7, 8]);
    ring.push(Number.NaN);
    expect(ring.toArray()).toEqual([5, 6, 7, 8, 0]);

    const counter = { month: 0 };
    const sim = makeSim(counter);
    advance(sim, counter, HISTORY_MONTHS + 30);
    const saved = sim.save().slices['graphs']!.data as Record<string, number[]>;
    expect(saved['population']).toHaveLength(HISTORY_MONTHS);
    expect(saved['population']![0]).toBe(31 * 100);
    expect(saved['population']![HISTORY_MONTHS - 1]).toBe((HISTORY_MONTHS + 30) * 100);
  });

  it('serves 1, 10 and 100 year ranges at monthly, quarterly and yearly resolution', () => {
    const values = Array.from({ length: 1300 }, (_, k) => k + 1);
    const one = aggregate(values, 1);
    expect(one).toHaveLength(12);
    expect(one[11]).toBe(1300);
    const ten = aggregate(values, 10);
    expect(ten).toHaveLength(40);
    expect(ten[39]).toBe((1298 + 1299 + 1300) / 3);
    const hundred = aggregate(values, 100);
    expect(hundred).toHaveLength(100);
    expect(hundred[99]).toBe((1289 + 1300) / 2);
    expect(hundred[0]).toBe((101 + 112) / 2);
    // Short histories: groups align on the newest sample.
    expect(aggregate([1, 2, 3, 4, 5], 10)).toEqual([1.5, 4]);
    expect(rangeFor(5)).toEqual({ years: 10, group: 3 });
    expect(rangeFor(1000)).toEqual({ years: 100, group: 12 });

    const counter = { month: 0 };
    const sim = makeSim(counter);
    advance(sim, counter, 30);
    const get = (years: number) => {
      const r = sim.commands.execute(GraphsCommands.History, { years });
      if (!r.ok) throw new Error(r.error);
      return r.data;
    };
    expect(get(1).population).toEqual(Array.from({ length: 12 }, (_, k) => (19 + k) * 100));
    expect(get(10).population).toHaveLength(10);
    expect(get(10).population[9]).toBe(2900);
    expect(get(100).population).toHaveLength(3);
    expect(get(100).population[2]).toBe(2450);
  });

  it('works before the city is founded and round-trips through save and load', () => {
    const counter = { month: 0 };
    const sim = makeSim(counter);
    advance(sim, counter, 14);
    const copy = makeSim(counter);
    copy.load(sim.save());
    expect(copy.hash()).toBe(sim.hash());
    const a = sim.commands.execute(GraphsCommands.History, { years: 10 });
    const b = copy.commands.execute(GraphsCommands.History, { years: 10 });
    expect(b).toEqual(a);
    const h = new History(3);
    h.load({ population: [1, 2, 3, 4], funds: 'bad' });
    expect(h.save().population).toEqual([2, 3, 4]);
    expect(h.save().funds).toEqual([]);

    const fresh = createTestSim({ unfounded: true, register: registerSim });
    expect(fresh.commands.execute(GraphsCommands.History, { years: 1 }).ok).toBe(true);
  });
});
