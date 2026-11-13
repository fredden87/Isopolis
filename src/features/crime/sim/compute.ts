/** Crime map maths (SPEC 15) on reusable typed arrays. */
import {
  DENSITY_FULL,
  DENSITY_RADIUS,
  DENSITY_WEIGHT,
  FULL_PRISON_FACTOR,
  LAND_VALUE_PIVOT,
  LAND_VALUE_WEIGHT,
  POLICE_STRENGTH,
  PRESENCE_RADIUS,
  UNEMPLOYMENT_WEIGHT,
} from '../config';

/** Builds the (size+1)² summed-area table of `src` into `sat`. */
export function summedArea(src: Float32Array, size: number, sat: Float64Array): void {
  const s1 = size + 1;
  for (let x = 0; x < s1; x++) sat[x] = 0;
  for (let y = 0; y < size; y++) {
    let rowSum = 0;
    sat[(y + 1) * s1] = 0;
    for (let x = 0; x < size; x++) {
      rowSum += src[y * size + x]!;
      sat[(y + 1) * s1 + x + 1] = sat[y * s1 + x + 1]! + rowSum;
    }
  }
}

/** Sum of the source over the (2r+1)² window around (x, y), clipped to the map. */
export function boxSum(sat: Float64Array, size: number, x: number, y: number, r: number): number {
  const s1 = size + 1;
  const x0 = Math.max(0, x - r);
  const y0 = Math.max(0, y - r);
  const x1 = Math.min(size, x + r + 1);
  const y1 = Math.min(size, y + r + 1);
  return sat[y1 * s1 + x1]! - sat[y0 * s1 + x1]! - sat[y1 * s1 + x0]! + sat[y0 * s1 + x0]!;
}

/**
 * Adds a linear falloff stamp `value × (1 − d / radius)` around a footprint, where d is the
 * Euclidean distance from the tile to the footprint rectangle (0 on the footprint).
 */
export function stampFalloff(
  field: Float32Array,
  size: number,
  fx: number,
  fy: number,
  fw: number,
  fh: number,
  value: number,
  radius: number,
): void {
  if (value === 0 || radius <= 0) return;
  const r = Math.ceil(radius);
  const x0 = Math.max(0, fx - r);
  const y0 = Math.max(0, fy - r);
  const x1 = Math.min(size - 1, fx + fw - 1 + r);
  const y1 = Math.min(size - 1, fy + fh - 1 + r);
  for (let y = y0; y <= y1; y++) {
    const dy = y < fy ? fy - y : y > fy + fh - 1 ? y - (fy + fh - 1) : 0;
    for (let x = x0; x <= x1; x++) {
      const dx = x < fx ? fx - x : x > fx + fw - 1 ? x - (fx + fw - 1) : 0;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > radius) continue;
      const i = y * size + x;
      field[i] = field[i]! + value * (1 - d / radius);
    }
  }
}

export interface CrimeTileInputs {
  /** Residents + jobs within DENSITY_RADIUS. */
  nearby: number;
  /** Residents + jobs within PRESENCE_RADIUS. */
  presence: number;
  /** City unemployment 0..1. */
  unemployment: number;
  landValue: number;
  /** Σ def.crime falloff on the tile. */
  structures: number;
  /** Police coverage 0..255. */
  police: number;
  /** ServicesQ.prisonLoad(). */
  prisonLoad: number;
  /** BudgetQ.modifier('crime'). */
  modifier: number;
}

/** SPEC 15: crime 0..255 of one tile. */
export function crimeAt(t: CrimeTileInputs): number {
  if (t.presence < 0.5) return 0;
  const density = Math.min(255, (t.nearby * 255) / DENSITY_FULL);
  const base =
    DENSITY_WEIGHT * density +
    UNEMPLOYMENT_WEIGHT * t.unemployment +
    LAND_VALUE_WEIGHT * Math.max(0, LAND_VALUE_PIVOT - t.landValue) +
    t.structures;
  const prisonFactor = t.prisonLoad <= 1 ? 1 : FULL_PRISON_FACTOR;
  const v = base * (1 - ((POLICE_STRENGTH * t.police) / 255) * prisonFactor) * t.modifier;
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

export { DENSITY_RADIUS, PRESENCE_RADIUS };
