import { describe, expect, it } from 'vitest';
import type { CommandResult } from '@core/bus';
import { CoreCommands, CoreEvents, createTestSim, runMonths, type SimCore } from '@core/sim';
import { PopulationQ, type PopulationQueries } from '@features/population/contracts';
import { ALREADY_BUILT, REWARD_STRUCTURES } from '../config';
import { REWARD_DEFS, RewardsModels } from '../contracts';
import { registerSim } from './register';

function fakePopulation(n: { v: number }): PopulationQueries {
  return {
    total: () => n.v,
    jobsCommercial: () => 0,
    jobsIndustrial: () => 0,
    jobsPublic: () => 0,
    workforce: () => 0,
    unemployment: () => 0,
    lifeExpectancy: () => 75,
    education: () => 100,
  };
}

function rig(n: { v: number }, seed = 12345): SimCore {
  return createTestSim({
    size: 64,
    seed,
    funds: 10000,
    register: (s) => {
      registerSim(s);
      s.queries.provide(PopulationQ, fakePopulation(n));
    },
  });
}

const place = (sim: SimCore, key: string, x: number, y: number): CommandResult<{ id: number }> => sim.commands.execute(CoreCommands.PlaceStructure, { key, x, y });

describe('rewards', () => {
  it('grants each building at its threshold with a notice', () => {
    const n = { v: 0 };
    const sim = rig(n);
    const notices: string[] = [];
    sim.events.on(CoreEvents.Notice, (e) => {
      if (e.kind === 'good') notices.push(e.text);
    });
    for (const def of REWARD_STRUCTURES) expect(sim.lockReason(def.key)).toMatch(/^Needs /);
    const steps: Array<[number, string]> = [
      [2000, REWARD_DEFS.lodge],
      [10000, REWARD_DEFS.hall],
      [30000, REWARD_DEFS.monument],
      [60000, REWARD_DEFS.otter],
      [100000, REWARD_DEFS.plaza],
    ];
    steps.forEach(([threshold, key], k) => {
      n.v = threshold - 1;
      runMonths(sim, 1);
      expect(sim.lockReason(key)).toMatch(/^Needs /);
      n.v = threshold;
      runMonths(sim, 1);
      expect(sim.lockReason(key)).toBeNull();
      expect(notices).toHaveLength(k + 1);
    });
    const rows = sim.models.get(RewardsModels.Rows)!;
    expect(rows.map((r) => r.status)).toEqual(['granted', 'granted', 'granted', 'granted', 'granted']);
  });

  it('allows one of each, and a rebuild after it was destroyed', () => {
    const n = { v: 5000 };
    const sim = rig(n);
    runMonths(sim, 1);
    const first = place(sim, REWARD_DEFS.lodge, 10, 10);
    expect(first.ok).toBe(true);
    expect(sim.treasury.funds).toBe(10000);
    const second = place(sim, REWARD_DEFS.lodge, 20, 20);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error).toBe(ALREADY_BUILT);
    expect(sim.models.get(RewardsModels.Rows)![0]!.status).toBe('built');
    if (first.ok) sim.structures.remove(first.data.id, 'fire');
    expect(sim.lockReason(REWARD_DEFS.lodge)).toBeNull();
    expect(place(sim, REWARD_DEFS.lodge, 10, 10).ok).toBe(true);
    expect(place(sim, REWARD_DEFS.hall, 30, 30).ok).toBe(false);
  });

  it('round-trips grants', () => {
    const n = { v: 12000 };
    const a = rig(n, 2);
    runMonths(a, 1);
    place(a, REWARD_DEFS.hall, 5, 5);
    const save = structuredClone(a.save());
    const b = rig({ v: 0 }, 2);
    b.load(save);
    expect(b.hash()).toBe(a.hash());
    expect(b.lockReason(REWARD_DEFS.lodge)).toBeNull();
    expect(b.lockReason(REWARD_DEFS.hall)).toBe(ALREADY_BUILT);
    expect(b.lockReason(REWARD_DEFS.monument)).toBe('Needs 30,000 residents');
  });
});
