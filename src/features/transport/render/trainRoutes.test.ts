import { describe, expect, it } from 'vitest';
import { pickTrainRoutes, routeKey, stepShuttle, type Shuttle } from './trainRoutes';

describe('pickTrainRoutes', () => {
  it('gives one train to a line found from both of its stations', () => {
    // Station A finds the line to B, station B finds it back to A (ending on another tile).
    const ab = [10, 11, 12, 13, 14];
    const ba = [15, 14, 13, 12, 11];
    expect(pickTrainRoutes([ab, ba], 6)).toEqual([0]);
  });

  it('drops any route that shares a single tile with a picked one', () => {
    expect(pickTrainRoutes([[1, 2, 3], [7, 8, 3], [20, 21]], 6)).toEqual([0, 2]);
  });

  it('keeps separate lines and respects the cap', () => {
    const lines = [[1, 2], [3, 4], [5, 6]];
    expect(pickTrainRoutes(lines, 6)).toEqual([0, 1, 2]);
    expect(pickTrainRoutes(lines, 2)).toEqual([0, 1]);
    expect(pickTrainRoutes(lines, 0)).toEqual([]);
  });
});

describe('routeKey', () => {
  it('tells routes apart by tiles and direction', () => {
    expect(routeKey([1, 2, 3])).toBe(routeKey([1, 2, 3]));
    expect(routeKey([1, 2, 3])).not.toBe(routeKey([3, 2, 1]));
    expect(routeKey([1, 23])).not.toBe(routeKey([12, 3]));
  });
});

describe('stepShuttle', () => {
  const run = (t: Shuttle, seconds: number, length: number): void => {
    for (let k = 0; k < seconds * 60; k++) stepShuttle(t, 1 / 60, length);
  };

  it('stops at the end, then leaves it again', () => {
    const t: Shuttle = { pos: 5, dir: 1, wait: 0 };
    run(t, 10, 10);
    // Reached the far end (9.45) in ~2.8 s, stood 2.5 s and is heading back.
    expect(t.dir).toBe(-1);
    expect(t.pos).toBeLessThan(9.45 - 2);
  });

  it('keeps shuttling between both ends', () => {
    const t: Shuttle = { pos: 1, dir: 1, wait: 0 };
    let min = Infinity;
    let max = -Infinity;
    for (let k = 0; k < 60 * 60; k++) {
      stepShuttle(t, 1 / 60, 10);
      min = Math.min(min, t.pos);
      max = Math.max(max, t.pos);
      expect(t.pos).toBeGreaterThanOrEqual(0.55);
      expect(t.pos).toBeLessThanOrEqual(9.45);
    }
    expect(min).toBe(0.55);
    expect(max).toBe(9.45);
    // A round trip is ~2 × (8.9 / 1.6 + 2.5) ≈ 16 s: after a minute it is still on the move.
    const before = t.pos;
    run(t, 4, 10);
    expect(t.pos).not.toBe(before);
  });

  it('does not move while paused', () => {
    const t: Shuttle = { pos: 3, dir: 1, wait: 0 };
    for (let k = 0; k < 300; k++) stepShuttle(t, 0, 10);
    expect(t).toEqual({ pos: 3, dir: 1, wait: 0 });
  });
});
