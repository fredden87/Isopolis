/** Pollution map maths (SPEC 14) on reusable typed arrays. */
import { BLUR_KEEP, BLUR_PASSES, TREE_CLEANING } from '../config';

/**
 * One 3×3 box blur pass (edge tiles average their in-bounds neighbours), scaled by `keep`.
 * Reads `src`, uses `tmp` as scratch, writes `dst` (dst may not alias src or tmp).
 */
export function blur3(src: Float32Array, dst: Float32Array, tmp: Float32Array, size: number, keep: number): void {
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const i = row + x;
      let s = src[i]!;
      let c = 1;
      if (x > 0) {
        s += src[i - 1]!;
        c++;
      }
      if (x < size - 1) {
        s += src[i + 1]!;
        c++;
      }
      tmp[i] = s / c;
    }
  }
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const i = row + x;
      let s = tmp[i]!;
      let c = 1;
      if (y > 0) {
        s += tmp[i - size]!;
        c++;
      }
      if (y < size - 1) {
        s += tmp[i + size]!;
        c++;
      }
      dst[i] = (s / c) * keep;
    }
  }
}

/**
 * SPEC 14: diffuses `field` (three blur passes keeping 92% each), subtracts tree cleaning,
 * applies the ordinance modifier and writes 0..255 into `out`. `a` and `b` are scratch arrays.
 */
export function diffuseInto(
  field: Float32Array,
  a: Float32Array,
  b: Float32Array,
  trees: Uint8Array,
  size: number,
  modifier: number,
  out: Uint8Array,
): void {
  let src = field;
  let dst = a;
  for (let p = 0; p < BLUR_PASSES; p++) {
    blur3(src, dst, b, size, BLUR_KEEP);
    // Ping-pong between `field` and `a` (b is the blur's scratch).
    const t = src;
    src = dst;
    dst = t;
  }
  const n = size * size;
  for (let i = 0; i < n; i++) {
    const v = (src[i]! - TREE_CLEANING * (trees[i] ?? 0)) * modifier;
    out[i] = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
  }
}

/** Mean of `data` over tiles where `mask(i)` holds; 0 when no tile does. */
export function maskedMean(data: Uint8Array, mask: (i: number) => boolean): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i++) {
    if (!mask(i)) continue;
    sum += data[i]!;
    n++;
  }
  return n > 0 ? sum / n : 0;
}
