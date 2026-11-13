import { describe, expect, it } from 'vitest';
import type { StructureDef } from '@core/grid';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { BudgetQ, type ModifierKey } from '@features/budget/contracts';
import { LandValueQ } from '@features/land-value/contracts';
import { PopulationQ } from '@features/population/contracts';
import { ServicesQ } from '@features/services/contracts';
import { CRIME_LAYER, CrimeQ } from './contracts';
import { registerSim } from './sim/register';
import { crimeAt } from './sim/compute';

/** 1,800 residents on a 3×3 footprint: 200 per tile. */
const BLOCK: StructureDef = { key: 'test.block', owner: 'test', name: 'Block', category: 'zone', w: 3, h: 3, cost: 0, pop: 1800 };
const DEN: StructureDef = { key: 'test.den', owner: 'test', name: 'Den', category: 'test', w: 1, h: 1, cost: 0, crime: 30, crimeRadius: 5 };

interface Opts {
  unemployment?: number;
  police?: number;
  prisonLoad?: number;
  landValue?: number;
  modifier?: number;
}

function makeSim(o: Opts = {}): SimCore {
  return createTestSim({
    size: 64,
    register: (s) => {
      registerSim(s);
      s.structures.define([BLOCK, DEN]);
      if (o.unemployment !== undefined) {
        const u = o.unemployment;
        s.queries.provide(PopulationQ, {
          total: () => 1800,
          jobsCommercial: () => 0,
          jobsIndustrial: () => 0,
          jobsPublic: () => 0,
          workforce: () => 900,
          unemployment: () => u,
          lifeExpectancy: () => 70,
          education: () => 60,
        });
      }
      if (o.police !== undefined || o.prisonLoad !== undefined) {
        const p = o.police ?? 0;
        const load = o.prisonLoad ?? 0;
        s.queries.provide(ServicesQ, {
          coverage: (kind) => (kind === 'police' ? p : 0),
          cityCoverage: () => 0,
          stationCount: () => 0,
          prisonLoad: () => load,
          culture: () => 0,
        });
      }
      if (o.landValue !== undefined) {
        const v = o.landValue;
        s.queries.provide(LandValueQ, { at: () => v, average: () => v });
      }
      if (o.modifier !== undefined) {
        const m = o.modifier;
        s.queries.provide(BudgetQ, {
          taxRate: () => 7,
          funding: () => 1,
          ordinance: () => false,
          modifier: (k: ModifierKey) => (k === 'crime' ? m : k.startsWith('demand') ? 0 : 1),
          debt: () => 0,
          creditRating: () => 'A',
        });
      }
    },
  });
}

function crimeNearBlock(o: Opts = {}): { sim: SimCore; centre: number } {
  const sim = makeSim(o);
  sim.structures.place(BLOCK.key, 20, 20, {}, true);
  runMonths(sim, 1);
  return { sim, centre: sim.world.layer(CRIME_LAYER).data[sim.world.idx(21, 21)] ?? 0 };
}

describe('crime', () => {
  it('grows with density and is zero far from people', () => {
    const { sim, centre } = crimeNearBlock();
    // 0.25 × (1,800 × 255 / 3,000) = 38.25
    expect(centre).toBe(38);
    expect(sim.world.layer(CRIME_LAYER).data[sim.world.idx(50, 50)]).toBe(0);
    expect(sim.queries.get(CrimeQ).at(sim.world.idx(21, 21))).toBe(38);
    expect(sim.queries.get(CrimeQ).average()).toBeGreaterThan(20);
  });

  it('rises with unemployment', () => {
    // + 60 × 0.2
    expect(crimeNearBlock({ unemployment: 0.2 }).centre).toBe(50);
  });

  it('rises on cheap land', () => {
    // + 0.2 × (140 − 40)
    expect(crimeNearBlock({ landValue: 40 }).centre).toBe(58);
    expect(crimeNearBlock({ landValue: 200 }).centre).toBe(38);
  });

  it('is reduced by police, less so when prisons are full', () => {
    // × (1 − 0.75)
    expect(crimeNearBlock({ police: 255 }).centre).toBe(10);
    // × (1 − 0.75 × 0.7)
    expect(crimeNearBlock({ police: 255, prisonLoad: 2 }).centre).toBe(18);
    expect(crimeNearBlock({ police: 255, prisonLoad: 1 }).centre).toBe(10);
  });

  it('applies the ordinance modifier', () => {
    expect(crimeNearBlock({ modifier: 0.9 }).centre).toBe(34);
  });

  it('adds def.crime around structures', () => {
    const sim = makeSim();
    sim.structures.place(BLOCK.key, 20, 20, {}, true);
    sim.structures.place(DEN.key, 23, 21, {}, true);
    runMonths(sim, 1);
    expect(sim.world.layer(CRIME_LAYER).data[sim.world.idx(22, 21)]).toBeGreaterThan(38);
  });

  it('computes one tile', () => {
    const t = { nearby: 3000, presence: 3000, unemployment: 0, landValue: 140, structures: 0, police: 0, prisonLoad: 0, modifier: 1 };
    expect(crimeAt(t)).toBe(64);
    expect(crimeAt({ ...t, presence: 0 })).toBe(0);
    expect(crimeAt({ ...t, structures: 400 })).toBe(255);
  });

  it('round-trips through save and load', () => {
    const { sim: a } = crimeNearBlock();
    const b = makeSim();
    b.load(a.save());
    expect(b.hash()).toBe(a.hash());
    expect(b.queries.get(CrimeQ).average()).toBe(a.queries.get(CrimeQ).average());
  });
});
