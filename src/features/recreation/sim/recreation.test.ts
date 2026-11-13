import { describe, expect, it } from 'vitest';
import { S_DISABLED, type StructureDef } from '@core/grid';
import { CoreCommands, createTestSim, runMonths, type SimCore } from '@core/sim';
import { PopulationQ, type PopulationQueries } from '@features/population/contracts';
import { amenityScore } from '../config';
import { RECREATION_DEFS, RecreationQ } from '../contracts';
import { registerSim } from './register';

const PAVILION: StructureDef = { key: 'test.pavilion', owner: 'test', name: 'Pavilion', category: 'reward', w: 1, h: 1, cost: 0, meta: { amenity: 15000 } };

function fakePopulation(total: () => number): PopulationQueries {
  return {
    total,
    jobsCommercial: () => 0,
    jobsIndustrial: () => 0,
    jobsPublic: () => 0,
    workforce: () => 0,
    unemployment: () => 0,
    lifeExpectancy: () => 75,
    education: () => 100,
  };
}

function rig(residents: { n: number }, seed = 12345): SimCore {
  return createTestSim({
    size: 64,
    seed,
    funds: 1_000_000,
    startYear: 2000,
    register: (s) => {
      registerSim(s);
      s.structures.define(PAVILION);
      s.queries.provide(PopulationQ, fakePopulation(() => residents.n));
    },
  });
}

function place(sim: SimCore, key: string, x: number, y: number): number {
  const r = sim.commands.execute(CoreCommands.PlaceStructure, { key, x, y });
  if (!r.ok) throw new Error(r.error);
  return r.data.id;
}

describe('amenity', () => {
  it('follows the formula', () => {
    expect(amenityScore(0, 0)).toBe(0);
    expect(amenityScore(150, 0)).toBe(1);
    expect(amenityScore(1800, 3600)).toBe(0.5);
    expect(amenityScore(50000, 1000)).toBe(1);
  });

  it('sums the points of every working structure monthly, the Otter Pavilion included', () => {
    const residents = { n: 100000 };
    const sim = rig(residents);
    const q = sim.queries.get(RecreationQ);
    place(sim, RECREATION_DEFS.smallPark, 5, 5);
    place(sim, RECREATION_DEFS.zoo, 10, 10);
    sim.structures.place(PAVILION.key, 30, 30);
    expect(q.amenity()).toBe(0);
    runMonths(sim, 1);
    expect(q.amenity()).toBeCloseTo((150 + 12000 + 15000) / 100000, 9);
    expect(q.hasZoo()).toBe(true);
    expect(q.hasStadium()).toBe(false);
    const zoo = [...sim.structures.ofKey(RECREATION_DEFS.zoo)][0]!;
    sim.structures.setFlag(zoo, S_DISABLED, true);
    runMonths(sim, 1);
    expect(q.amenity()).toBeCloseTo((150 + 15000) / 100000, 9);
    expect(q.hasZoo()).toBe(false);
    residents.n = 1000;
    runMonths(sim, 1);
    expect(q.amenity()).toBe(1);
  });

  it('round-trips the amenity score', () => {
    const residents = { n: 40000 };
    const a = rig(residents, 8);
    place(a, RECREATION_DEFS.stadium, 10, 10);
    runMonths(a, 2);
    expect(a.queries.get(RecreationQ).hasStadium()).toBe(true);
    const save = structuredClone(a.save());
    const b = rig(residents, 8);
    b.load(save);
    expect(b.hash()).toBe(a.hash());
    expect(b.queries.get(RecreationQ).amenity()).toBe(0.5);
  });
});
