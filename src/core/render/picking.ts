/** Analytic tile picking: marches a ray across the heightfield and returns the first tile it hits. */
import { Vector3 } from 'three';
import type { Grid } from '../grid/grid';
import { HEIGHT_STEP } from './constants';

export interface PickResult {
  /** Tile index. */
  i: number;
  x: number;
  y: number;
  /** World-space hit point. */
  point: Vector3;
}

function hitTriangle(o: Vector3, d: Vector3, a: Vector3, b: Vector3, c: Vector3, e1: Vector3, e2: Vector3, p: Vector3, q: Vector3, t: Vector3): number {
  e1.subVectors(b, a);
  e2.subVectors(c, a);
  p.crossVectors(d, e2);
  const det = e1.dot(p);
  if (Math.abs(det) < 1e-9) return -1;
  const inv = 1 / det;
  t.subVectors(o, a);
  const u = t.dot(p) * inv;
  if (u < -1e-6 || u > 1 + 1e-6) return -1;
  q.crossVectors(t, e1);
  const v = d.dot(q) * inv;
  if (v < -1e-6 || u + v > 1 + 1e-6) return -1;
  const dist = e2.dot(q) * inv;
  return dist > 0 ? dist : -1;
}

const va = new Vector3();
const vb = new Vector3();
const vc = new Vector3();
const vd = new Vector3();
const e1 = new Vector3();
const e2 = new Vector3();
const pp = new Vector3();
const qq = new Vector3();
const tt = new Vector3();

/** Finds the tile under a ray. Water tiles are hit at their water surface. */
export function pickTile(world: Grid, origin: Vector3, dir: Vector3): PickResult | null {
  const size = world.size;
  if (size === 0) return null;
  // Clip the ray to the map's XZ bounds.
  let t0 = 0;
  let t1 = Infinity;
  for (const axis of ['x', 'z'] as const) {
    const o = origin[axis];
    const d = dir[axis];
    if (Math.abs(d) < 1e-9) {
      if (o < 0 || o > size) return null;
    } else {
      let a = (0 - o) / d;
      let b = (size - o) / d;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
    }
  }
  if (t0 > t1) return null;
  t0 += 1e-4;
  let x = Math.floor(origin.x + dir.x * t0);
  let y = Math.floor(origin.z + dir.z * t0);
  x = Math.max(0, Math.min(size - 1, x));
  y = Math.max(0, Math.min(size - 1, y));
  const stepX = dir.x > 0 ? 1 : -1;
  const stepY = dir.z > 0 ? 1 : -1;
  const invX = Math.abs(dir.x) < 1e-9 ? Infinity : Math.abs(1 / dir.x);
  const invY = Math.abs(dir.z) < 1e-9 ? Infinity : Math.abs(1 / dir.z);
  const px = origin.x + dir.x * t0;
  const pz = origin.z + dir.z * t0;
  let tMaxX = invX === Infinity ? Infinity : t0 + (stepX > 0 ? x + 1 - px : px - x) * invX;
  let tMaxY = invY === Infinity ? Infinity : t0 + (stepY > 0 ? y + 1 - pz : pz - y) * invY;
  const heights = world.heights.data;
  const water = world.water.data;
  const level = world.waterLevel.data;
  const s1 = size + 1;
  for (let guard = 0; guard < size * 3 + 8; guard++) {
    if (x < 0 || y < 0 || x >= size || y >= size) break;
    const i = y * size + x;
    const base = y * s1 + x;
    let h00 = heights[base] ?? 0;
    let h10 = heights[base + 1] ?? 0;
    let h01 = heights[base + s1] ?? 0;
    let h11 = heights[base + s1 + 1] ?? 0;
    if ((water[i] ?? 0) !== 0) {
      const wl = level[i] ?? 0;
      h00 = Math.max(h00, wl);
      h10 = Math.max(h10, wl);
      h01 = Math.max(h01, wl);
      h11 = Math.max(h11, wl);
    }
    va.set(x, h00 * HEIGHT_STEP, y);
    vb.set(x + 1, h10 * HEIGHT_STEP, y);
    vc.set(x, h01 * HEIGHT_STEP, y + 1);
    vd.set(x + 1, h11 * HEIGHT_STEP, y + 1);
    let dist = hitTriangle(origin, dir, va, vc, vb, e1, e2, pp, qq, tt);
    const d2 = hitTriangle(origin, dir, vb, vc, vd, e1, e2, pp, qq, tt);
    if (dist < 0 || (d2 >= 0 && d2 < dist)) dist = d2;
    if (dist >= 0) {
      return { i, x, y, point: new Vector3().copy(dir).multiplyScalar(dist).add(origin) };
    }
    if (tMaxX < tMaxY) {
      x += stepX;
      tMaxX += invX;
    } else {
      y += stepY;
      tMaxY += invY;
    }
  }
  return null;
}
