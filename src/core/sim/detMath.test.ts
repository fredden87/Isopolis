import { describe, expect, it } from 'vitest';
import { angleOf, ANGLE_STEPS, cosA, cosTurns, dist, expDet, formatInt, formatMoney, sinA, sinTurns, wrapAngle } from './detMath';

describe('deterministic maths', () => {
  it('the angle table matches sin/cos to table precision and is exactly symmetric', () => {
    for (let k = 0; k < ANGLE_STEPS; k++) {
      const rad = (k * 2 * Math.PI) / ANGLE_STEPS;
      expect(sinA(k)).toBeCloseTo(Math.sin(rad), 14);
      expect(cosA(k)).toBeCloseTo(Math.cos(rad), 14);
      expect(sinA(k + 128)).toBe(-sinA(k));
    }
    expect(sinA(-1)).toBe(sinA(255));
    expect(wrapAngle(-257)).toBe(255);
  });

  it('angleOf is the inverse of the table and picks the nearest step', () => {
    for (let k = 0; k < ANGLE_STEPS; k++) expect(angleOf(cosA(k) * 5, sinA(k) * 5)).toBe(k);
    expect(angleOf(1, 0)).toBe(0);
    expect(angleOf(0, 1)).toBe(64);
    expect(angleOf(-1, 0)).toBe(128);
    expect(angleOf(0, -1)).toBe(192);
  });

  it('turn-based sine interpolates the table', () => {
    for (let t = -1; t <= 2; t += 0.0137) {
      expect(sinTurns(t)).toBeCloseTo(Math.sin(t * 2 * Math.PI), 3);
      expect(cosTurns(t)).toBeCloseTo(Math.cos(t * 2 * Math.PI), 3);
    }
  });

  it('expDet agrees with Math.exp to a few ulp over the simulation range', () => {
    for (let x = -20; x <= 20; x += 0.173) {
      const want = Math.exp(x);
      expect(Math.abs(expDet(x) - want) / want).toBeLessThan(1e-14);
    }
    expect(expDet(0)).toBe(1);
    expect(expDet(-1000)).toBe(0);
  });

  it('dist and formatting', () => {
    expect(dist(3, 4)).toBe(5);
    expect(formatInt(0)).toBe('0');
    expect(formatInt(999)).toBe('999');
    expect(formatInt(1000)).toBe('1,000');
    expect(formatInt(1234567.6)).toBe('1,234,568');
    expect(formatInt(-45000)).toBe('-45,000');
    expect(formatMoney(-1500)).toBe('-¤1,500');
    for (const n of [1, 12, 123, 1234, 12345, 123456, 1234567, 98765432]) expect(formatInt(n)).toBe(n.toLocaleString('en-US'));
  });
});
