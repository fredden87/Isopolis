import { describe, expect, it } from 'vitest';
import type { StructureDef } from '@core/grid';
import { createTestSim, runMonths, type SimCore } from '@core/sim';
import { BudgetQ, type ModifierKey } from '@features/budget/contracts';
import { IndustryQ } from '@features/industry/contracts';
import { TransportQ } from '@features/transport/contracts';
import { POLLUTION_LAYER, PollutionQ } from './contracts';
import { registerSim } from './sim/register';
import { blur3 } from './sim/compute';

const SMELTER: StructureDef = { key: 'test.smelter', owner: 'test', name: 'Smelter', category: 'plant', w: 5, h: 5, cost: 0, pollution: 150 };
const WORKS: StructureDef = { key: 'test.works', owner: 'test', name: 'Works', category: 'zone', w: 3, h: 3, cost: 0, pollution: 150 };
const SCRUBBER: StructureDef = { key: 'test.scrubber', owner: 'test', name: 'Scrubber', category: 'utility', w: 1, h: 1, cost: 0, pollution: -60 };

interface Opts {
  factor?: number;
  modifier?: number;
  traffic?: (i: number) => number;
}

function makeSim(o: Opts = {}): SimCore {
  return createTestSim({
    size: 64,
    register: (s) => {
      registerSim(s);
      s.structures.define([SMELTER, WORKS, SCRUBBER]);
      if (o.factor !== undefined) {
        const f = o.factor;
        s.queries.provide(IndustryQ, { pollutionFactor: () => f, demandModifier: () => 0, taxMultiplier: () => 1 });
      }
      if (o.modifier !== undefined) {
        const m = o.modifier;
        s.queries.provide(BudgetQ, {
          taxRate: () => 7,
          funding: () => 1,
          ordinance: () => false,
          modifier: (k: ModifierKey) => (k === 'pollution' ? m : k.startsWith('demand') ? 0 : 1),
          debt: () => 0,
          creditRating: () => 'A',
        });
      }
      if (o.traffic) {
        const t = o.traffic;
        s.queries.provide(TransportQ, {
          hasAccess: () => true,
          trafficAt: t,
          isRoad: () => false,
          commuteScore: () => 1,
          averageTraffic: () => 0,
          edgeLinks: () => [
            { road: 0, highway: 0, rail: 0 },
            { road: 0, highway: 0, rail: 0 },
            { road: 0, highway: 0, rail: 0 },
            { road: 0, highway: 0, rail: 0 },
          ],
          transitShare: () => 0,
        });
      }
    },
  });
}

const at = (sim: SimCore, x: number, y: number): number => sim.world.layer(POLLUTION_LAYER).data[sim.world.idx(x, y)] ?? 0;

describe('pollution', () => {
  it('spreads from industry and fades with distance', () => {
    const sim = makeSim();
    sim.structures.place(SMELTER.key, 20, 20, {}, true);
    runMonths(sim, 1);
    const centre = at(sim, 22, 22);
    expect(centre).toBeGreaterThan(80);
    expect(at(sim, 26, 22)).toBeGreaterThan(0);
    expect(at(sim, 26, 22)).toBeLessThan(centre);
    expect(at(sim, 34, 22)).toBe(0);
    expect(sim.queries.get(PollutionQ).at(sim.world.idx(22, 22))).toBe(centre);
    // The average covers built-up tiles only (the smelter).
    expect(sim.queries.get(PollutionQ).average()).toBeGreaterThan(50);
  });

  it('scales zone buildings by level and the industry mix', () => {
    const run = (factor: number, level: number): number => {
      const sim = makeSim({ factor });
      sim.structures.place(WORKS.key, 30, 30, { level }, true);
      runMonths(sim, 1);
      return at(sim, 31, 31);
    };
    const full = run(1, 3);
    expect(full).toBeGreaterThan(20);
    expect(Math.abs(run(0.5, 3) - full / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(run(1, 1) - full / 3)).toBeLessThanOrEqual(1);
  });

  it('adds traffic pollution', () => {
    const sim = makeSim({ traffic: (i) => (((i / 64) | 0) === 32 ? 200 : 0) });
    runMonths(sim, 1);
    // One row of 0.35 × 200 = 70, blurred vertically three times: 70 × 7/27 × 0.92³ ≈ 14.
    expect(at(sim, 30, 32)).toBe(14);
    expect(at(sim, 30, 40)).toBe(0);
  });

  it('is cleaned by trees and cleaning structures', () => {
    const sim = makeSim();
    sim.structures.place(SMELTER.key, 20, 20, {}, true);
    sim.world.trees.data[sim.world.idx(19, 22)] = 3;
    runMonths(sim, 1);
    const left = at(sim, 19, 22);
    const right = at(sim, 25, 22);
    expect(right - left).toBeGreaterThanOrEqual(8);
    expect(right - left).toBeLessThanOrEqual(10);

    const sim2 = makeSim();
    sim2.structures.place(SMELTER.key, 20, 20, {}, true);
    sim2.structures.place(SCRUBBER.key, 26, 22, {}, true);
    runMonths(sim2, 1);
    expect(at(sim2, 25, 22)).toBeLessThan(right);
  });

  it('applies the ordinance modifier', () => {
    const base = makeSim();
    base.structures.place(SMELTER.key, 20, 20, {}, true);
    runMonths(base, 1);
    const clean = makeSim({ modifier: 0.85 });
    clean.structures.place(SMELTER.key, 20, 20, {}, true);
    runMonths(clean, 1);
    expect(Math.abs(at(clean, 22, 22) - at(base, 22, 22) * 0.85)).toBeLessThanOrEqual(1);
  });

  it('blurs with edge handling', () => {
    const size = 4;
    const src = new Float32Array(16);
    src[5] = 90;
    const dst = new Float32Array(16);
    blur3(src, dst, new Float32Array(16), size, 1);
    expect(dst[5]).toBeCloseTo(10, 5);
    expect(dst[0]).toBeCloseTo(90 / 4, 5);
    expect(dst[15]).toBe(0);
  });

  it('round-trips through save and load', () => {
    const a = makeSim();
    a.structures.place(SMELTER.key, 10, 10, {}, true);
    runMonths(a, 2);
    const b = makeSim();
    b.load(a.save());
    expect(b.hash()).toBe(a.hash());
    expect(b.queries.get(PollutionQ).average()).toBe(a.queries.get(PollutionQ).average());
  });
});
