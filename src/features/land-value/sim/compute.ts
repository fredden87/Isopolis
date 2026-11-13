/** Land value map maths (SPEC 13) on reusable typed arrays. */
import {
  BLUR_RADIUS,
  CENTRE_BONUS,
  HEIGHT_MAX_LEVELS,
  HEIGHT_WEIGHT,
  TREE_CAP,
  TREE_WEIGHT,
  WATER_FAR,
  WATER_FAR_BONUS,
  WATER_NEAR,
  WATER_NEAR_BONUS,
} from '../config';

/** Builds the (size+1)² summed-area table of `src` into `sat`. */
export function summedArea(src: ArrayLike<number>, size: number, sat: Float64Array): void {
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

/** Sum over the (2r+1)² window around (x, y) clipped to the map, and the window's tile count. */
export function boxSum(sat: Float64Array, size: number, x: number, y: number, r: number): number {
  const s1 = size + 1;
  const x0 = Math.max(0, x - r);
  const y0 = Math.max(0, y - r);
  const x1 = Math.min(size, x + r + 1);
  const y1 = Math.min(size, y + r + 1);
  return sat[y1 * s1 + x1]! - sat[y0 * s1 + x1]! - sat[y1 * s1 + x0]! + sat[y0 * s1 + x0]!;
}
export function boxCount(size: number, x: number, y: number, r: number): number {
  return (Math.min(size, x + r + 1) - Math.max(0, x - r)) * (Math.min(size, y + r + 1) - Math.max(0, y - r));
}

/** Chebyshev distance to the nearest source tile (0 on sources), capped at 255. */
export function chebyshevDistance(size: number, isSource: (i: number) => boolean, out: Uint8Array): void {
  const n = size * size;
  for (let i = 0; i < n; i++) out[i] = isSource(i) ? 0 : 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      let d = out[i]!;
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, out[i - 1]! + 1);
      if (y > 0) {
        d = Math.min(d, out[i - size]! + 1);
        if (x > 0) d = Math.min(d, out[i - size - 1]! + 1);
        if (x < size - 1) d = Math.min(d, out[i - size + 1]! + 1);
      }
      out[i] = Math.min(255, d);
    }
  }
  for (let y = size - 1; y >= 0; y--) {
    for (let x = size - 1; x >= 0; x--) {
      const i = y * size + x;
      let d = out[i]!;
      if (d === 0) continue;
      if (x < size - 1) d = Math.min(d, out[i + 1]! + 1);
      if (y < size - 1) {
        d = Math.min(d, out[i + size]! + 1);
        if (x < size - 1) d = Math.min(d, out[i + size + 1]! + 1);
        if (x > 0) d = Math.min(d, out[i + size - 1]! + 1);
      }
      out[i] = Math.min(255, d);
    }
  }
}

/**
 * Adds `value × (1 − d / radius)` around a footprint, d being the Euclidean distance from the
 * tile to the footprint rectangle (0 on the footprint).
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

/** SPEC 13: height term. */
export function heightTerm(levelsAboveSea: number): number {
  return HEIGHT_WEIGHT * Math.min(HEIGHT_MAX_LEVELS, Math.max(0, levelsAboveSea));
}
/** SPEC 13: water term from the distance to the nearest water tile. */
export function waterTerm(distance: number): number {
  return distance <= WATER_NEAR ? WATER_NEAR_BONUS : distance <= WATER_FAR ? WATER_FAR_BONUS : 0;
}
/** SPEC 13: tree term from the sum of tree densities within radius 2. */
export function treeTerm(treeSum: number): number {
  return Math.min(TREE_CAP, TREE_WEIGHT * treeSum);
}
/** SPEC 13: centre bonus at distance d from the population centroid. */
export function centreTerm(d: number, radius: number): number {
  return radius > 0 ? CENTRE_BONUS * Math.max(0, 1 - d / radius) : 0;
}

/** SPEC 13: 2-tile box blur of `raw` into `out` (0..255) with the modifier; `zero(i)` forces 0. */
export function blurInto(
  raw: Float32Array,
  sat: Float64Array,
  size: number,
  modifier: number,
  zero: (i: number) => boolean,
  out: Uint8Array,
): void {
  summedArea(raw, size, sat);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (zero(i)) {
        out[i] = 0;
        continue;
      }
      const v = (boxSum(sat, size, x, y, BLUR_RADIUS) / boxCount(size, x, y, BLUR_RADIUS)) * modifier;
      out[i] = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
    }
  }
}
