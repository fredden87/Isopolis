import { describe, expect, it } from 'vitest';
import { Grid, WATER_FRESH, WATER_NONE, WATER_SALT } from '@core/grid';
import type { TerrainParams } from '../contracts';
import { generateTerrain, normalizeParams } from './generate';
import { isWetAt } from './water';

function make(size: number, seed: number, params: Partial<TerrainParams> = {}): Grid {
  const g = new Grid();
  g.reset(size, 0);
  generateTerrain(g, seed, params);
  return g;
}

/** Largest height difference between neighbouring corners (8-neighbourhood). */
function maxCornerStep(g: Grid): number {
  let worst = 0;
  for (let y = 0; y <= g.size; y++) {
    for (let x = 0; x <= g.size; x++) {
      const h = g.cornerH(x, y);
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [1, 1],
        [-1, 1],
      ] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx > g.size || ny > g.size) continue;
        worst = Math.max(worst, Math.abs(h - g.cornerH(nx, ny)));
      }
    }
  }
  return worst;
}

describe('terrain generator', () => {
  it('is deterministic for a seed', () => {
    const a = make(64, 99);
    const b = make(64, 99);
    expect(Array.from(a.heights.data)).toEqual(Array.from(b.heights.data));
    expect(Array.from(a.water.data)).toEqual(Array.from(b.water.data));
    expect(Array.from(a.waterLevel.data)).toEqual(Array.from(b.waterLevel.data));
    expect(Array.from(a.trees.data)).toEqual(Array.from(b.trees.data));
    const c = make(64, 100);
    expect(Array.from(c.heights.data)).not.toEqual(Array.from(a.heights.data));
  });

  it('keeps every corner within one level of its neighbours', () => {
    const variants: Array<Partial<TerrainParams>> = [
      {},
      { hills: 1, water: 1, trees: 1 },
      { hills: 0, water: 0, trees: 0, coast: false, river: false },
      { hills: 1, water: 0.2, coast: false, river: true },
    ];
    for (const params of variants) {
      for (const seed of [1, 7, 42]) {
        for (const size of [64, 128]) {
          const g = make(size, seed, params);
          expect(maxCornerStep(g)).toBeLessThanOrEqual(1);
          expect(Math.max(...g.heights.data)).toBeLessThanOrEqual(31);
          let steepest = 0;
          for (let i = 0; i < g.tileCount; i++) steepest = Math.max(steepest, g.tileSlope(i));
          expect(steepest).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('produces consistent water: every water tile lies below its surface and has no trees', () => {
    for (const seed of [3, 11, 25]) {
      const g = make(128, seed, { hills: 0.7, water: 0.7 });
      expect(g.seaLevel).toBe(4);
      const bad: number[] = [];
      for (let i = 0; i < g.tileCount; i++) {
        const w = g.water.data[i] ?? 0;
        if (w === WATER_NONE) continue;
        const ok =
          isWetAt(g, i, g.waterLevel.data[i] ?? 0) && g.trees.data[i] === 0 && (w !== WATER_SALT || g.waterLevel.data[i] === g.seaLevel);
        if (!ok) bad.push(i);
      }
      expect(bad).toEqual([]);
    }
  });

  it('has a salt sea with the coast on and none without it', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const coast = make(64, seed, { coast: true });
      expect(Array.from(coast.water.data).filter((w) => w === WATER_SALT).length).toBeGreaterThan(0);
      const inland = make(64, seed, { coast: false, river: true });
      expect(Array.from(inland.water.data).filter((w) => w === WATER_SALT).length).toBe(0);
      expect(Array.from(inland.water.data).filter((w) => w === WATER_FRESH).length).toBeGreaterThan(0);
    }
  });

  it('lets rivers step down in waterfalls on hilly maps', () => {
    let falls = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const g = make(128, seed, { hills: 1, water: 0.5, coast: true, river: true });
      for (let i = 0; i < g.tileCount; i++) {
        if (g.water.data[i] !== WATER_FRESH) continue;
        g.forNeighbors4(i, (n) => {
          if (g.water.data[n] === WATER_FRESH && (g.waterLevel.data[n] ?? 0) < (g.waterLevel.data[i] ?? 0)) falls++;
        });
      }
    }
    expect(falls).toBeGreaterThan(0);
  });

  it('plants more forest with the trees slider up', () => {
    const count = (g: Grid): number => Array.from(g.trees.data).reduce((a, b) => a + b, 0);
    const sparse = make(128, 8, { trees: 0 });
    const dense = make(128, 8, { trees: 1 });
    expect(count(dense)).toBeGreaterThan(count(sparse));
    for (const t of dense.trees.data) expect(t).toBeLessThanOrEqual(3);
  });

  it('makes flat test maps', () => {
    const g = make(64, 5, { flat: true });
    expect(new Set(g.heights.data)).toEqual(new Set([4]));
    expect(g.seaLevel).toBe(2);
    expect(Array.from(g.water.data).every((w) => w === WATER_NONE)).toBe(true);
    expect(Array.from(g.trees.data).every((t) => t === 0)).toBe(true);
    const high = make(64, 5, { flat: true, flatHeight: 7 });
    expect(new Set(high.heights.data)).toEqual(new Set([7]));
    expect(high.seaLevel).toBe(5);
  });

  it('reads loosely typed NewGame options', () => {
    expect(normalizeParams({ flat: true })).toMatchObject({ flat: true, flatHeight: 4 });
    expect(normalizeParams({ hills: 3, water: -1, coast: 0 })).toMatchObject({ hills: 1, water: 0, coast: false, river: true });
    expect(normalizeParams(undefined).flat).toBeUndefined();
  });
});
