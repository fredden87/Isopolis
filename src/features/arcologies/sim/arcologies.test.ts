import { describe, expect, it } from 'vitest';
import { S_NO_POWER, S_NO_WATER, type Structure } from '@core/grid';
import { CoreCommands, createTestSim, runMonths, type SimCore } from '@core/sim';
import { DemandQ } from '@features/demand/contracts';
import { PopulationQ, type PopulationQueries } from '@features/population/contracts';
import { nextPopulation } from '../config';
import { ARCOLOGY_DEFS } from '../contracts';
import { registerSim } from './register';

interface World {
  residents: number;
  r: number;
}

function fakePopulation(w: World): PopulationQueries {
  return {
    total: () => w.residents,
    jobsCommercial: () => 0,
    jobsIndustrial: () => 0,
    jobsPublic: () => 0,
    workforce: () => 0,
    unemployment: () => 0,
    lifeExpectancy: () => 75,
    education: () => 100,
  };
}

function rig(w: World, seed = 12345): SimCore {
  return createTestSim({
    size: 64,
    seed,
    funds: 2_000_000,
    startYear: 2100,
    register: (s) => {
      registerSim(s);
      s.queries.provide(PopulationQ, fakePopulation(w));
      s.queries.provide(DemandQ, { r: () => w.r, c: () => 0, i: () => 0 });
    },
  });
}

function place(sim: SimCore, key: string, x: number, y: number): Structure {
  const r = sim.commands.execute(CoreCommands.PlaceStructure, { key, x, y });
  if (!r.ok) throw new Error(r.error);
  return sim.structures.get(r.data.id)!;
}

describe('arcology locks', () => {
  it('unlocks each arcology at its population and keeps it unlocked', () => {
    const w: World = { residents: 0, r: 0 };
    const sim = rig(w);
    expect(sim.lockReason(ARCOLOGY_DEFS.beacon)).toBe('Needs 30,000 residents');
    expect(sim.lockReason(ARCOLOGY_DEFS.aurora)).toBe('Needs 120,000 residents');
    const r = sim.commands.execute(CoreCommands.PlaceStructure, { key: ARCOLOGY_DEFS.beacon, x: 10, y: 10 });
    expect(r.ok).toBe(false);
    w.residents = 55000;
    runMonths(sim, 1);
    expect(sim.lockReason(ARCOLOGY_DEFS.beacon)).toBeNull();
    expect(sim.lockReason(ARCOLOGY_DEFS.verdant)).toBeNull();
    expect(sim.lockReason(ARCOLOGY_DEFS.ironreach)).toBe('Needs 80,000 residents');
    w.residents = 100;
    runMonths(sim, 1);
    expect(sim.lockReason(ARCOLOGY_DEFS.beacon)).toBeNull();
  });

  it('also respects the unlock year', () => {
    const w: World = { residents: 500000, r: 10 };
    const sim = createTestSim({
      startYear: 2000,
      funds: 2_000_000,
      register: (s) => {
        registerSim(s);
        s.queries.provide(PopulationQ, fakePopulation(w));
      },
    });
    runMonths(sim, 1);
    expect(sim.lockReason(ARCOLOGY_DEFS.beacon)).toBeNull();
    expect(sim.lockReason(ARCOLOGY_DEFS.verdant)).toBe('Available in 2030');
  });
});

describe('arcology fill and drain', () => {
  it('follows the monthly rule', () => {
    expect(nextPopulation(0, 8000, 5, true, true)).toBe(400);
    expect(nextPopulation(7900, 8000, 5, true, true)).toBe(8000);
    expect(nextPopulation(1000, 8000, 0, true, true)).toBe(1000);
    expect(nextPopulation(1000, 8000, 5, true, false)).toBe(1000);
    expect(nextPopulation(1000, 8000, 5, false, true)).toBe(600);
    expect(nextPopulation(100, 8000, 5, false, true)).toBe(0);
  });

  it('fills while demand is positive and the arcology is powered and watered, and drains without power', () => {
    const w: World = { residents: 200000, r: 12 };
    const sim = rig(w);
    runMonths(sim, 1);
    const beacon = place(sim, ARCOLOGY_DEFS.beacon, 5, 5);
    const aurora = place(sim, ARCOLOGY_DEFS.aurora, 20, 5);
    expect(beacon.powerUse).toBe(200);
    expect(beacon.waterUse).toBe(100);
    expect(aurora.waterUse).toBe(0);
    runMonths(sim, 1);
    expect(beacon.pop).toBe(400);
    expect(aurora.pop).toBe(1200);
    expect(beacon.powerUse).toBe(200 + 600);
    expect(beacon.waterUse).toBe(100 + 48);
    expect(aurora.powerUse).toBe(200 + 1800);
    expect(aurora.waterUse).toBe(0);
    runMonths(sim, 1);
    expect(beacon.pop).toBe(800);
    // No residential demand: nobody moves.
    w.r = -5;
    runMonths(sim, 1);
    expect(beacon.pop).toBe(800);
    // Dry: the beacon waits, the aurora makes its own water.
    w.r = 12;
    beacon.state |= S_NO_WATER;
    aurora.state |= S_NO_WATER;
    runMonths(sim, 1);
    expect(beacon.pop).toBe(800);
    expect(aurora.pop).toBe(3600);
    // Without power residents leave.
    beacon.state = S_NO_POWER;
    runMonths(sim, 1);
    expect(beacon.pop).toBe(400);
  });

  it('round-trips unlocks and residents', () => {
    const w: World = { residents: 90000, r: 12 };
    const a = rig(w, 6);
    runMonths(a, 1);
    place(a, ARCOLOGY_DEFS.ironreach, 5, 5);
    runMonths(a, 3);
    const save = structuredClone(a.save());
    const b = rig({ residents: 0, r: 12 }, 6);
    b.load(save);
    expect(b.hash()).toBe(a.hash());
    expect(b.lockReason(ARCOLOGY_DEFS.ironreach)).toBeNull();
    expect(b.lockReason(ARCOLOGY_DEFS.aurora)).toBe('Needs 120,000 residents');
    expect(b.structures.ofKey(ARCOLOGY_DEFS.ironreach)[0]!.pop).toBe(2700);
  });
});
