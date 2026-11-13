/**
 * Terrain sculpting rules (SPEC 6.3) as pure functions over a corner height array, so the
 * simulation applies them and the client previews the exact cost with the same code.
 */
import { HEIGHT_MAX, SURFACE_RUBBLE, type Grid } from '@core/grid';
import { SCULPT_COST } from '../config';
import type { SculptTool } from '../contracts';

/** True when the corner (cx, cy) must not move. */
export type CornerLock = (cx: number, cy: number) => boolean;

/** Layers (by id) whose tiles pin their corners: pipes and subway tubes run under the ground. */
export const LOCKING_LAYERS = ['water.pipes', 'transport.subway'] as const;

/**
 * Corners under structures, networks (surface kinds >= 10, power lines included), pipes or
 * subway tubes never move. `world` may be the simulation grid or the client mirror.
 */
export function makeCornerLock(world: Grid): CornerLock {
  const size = world.size;
  const extra: Array<ArrayLike<number>> = [];
  for (const id of LOCKING_LAYERS) if (world.hasLayer(id)) extra.push(world.layer(id).data);
  const surface = world.surface.data;
  const structure = world.structure.data;
  const tileLocked = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= size || y >= size) return false;
    const i = y * size + x;
    if ((structure[i] ?? 0) !== 0) return true;
    const s = surface[i] ?? 0;
    if (s !== 0 && s !== SURFACE_RUBBLE) return true;
    for (const layer of extra) if ((layer[i] ?? 0) !== 0) return true;
    return false;
  };
  return (cx, cy) => tileLocked(cx - 1, cy - 1) || tileLocked(cx, cy - 1) || tileLocked(cx - 1, cy) || tileLocked(cx, cy);
}

/** Corner indices of tile (x, y) in NW, NE, SW, SE order. */
export function tileCorners(size: number, x: number, y: number): [number, number, number, number] {
  const s1 = size + 1;
  const a = y * s1 + x;
  return [a, a + 1, a + s1, a + s1 + 1];
}

/**
 * Moves one corner by `dir` (+1 or -1) and relaxes its neighbours (8-neighbourhood) so that no
 * step exceeds one level. All-or-nothing: when the corner or a corner the relaxation needs is
 * locked or out of range, `h` is left unchanged and false is returned. `original` records the
 * first value of every corner touched (for counting moved corners).
 */
export function moveCorner(
  h: Uint8Array,
  size: number,
  k: number,
  dir: 1 | -1,
  locked: CornerLock,
  original: Map<number, number>,
): boolean {
  const s1 = size + 1;
  const undo: Array<[number, number]> = [];
  const set = (c: number, v: number): void => {
    undo.push([c, h[c] ?? 0]);
    if (!original.has(c)) original.set(c, h[c] ?? 0);
    h[c] = v;
  };
  const rollback = (): false => {
    for (let u = undo.length - 1; u >= 0; u--) h[undo[u]![0]] = undo[u]![1];
    return false;
  };
  const start = (h[k] ?? 0) + dir;
  if (start < 0 || start > HEIGHT_MAX) return false;
  if (locked(k % s1, (k / s1) | 0)) return false;
  set(k, start);
  const queue: number[] = [k];
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q]!;
    const hc = h[c] ?? 0;
    const cx = c % s1;
    const cy = (c / s1) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx > size || ny > size) continue;
        const n = ny * s1 + nx;
        const hn = h[n] ?? 0;
        const need = dir > 0 ? (hn < hc - 1 ? hc - 1 : -1) : hn > hc + 1 ? hc + 1 : -1;
        if (need < 0) continue;
        if (locked(nx, ny)) return rollback();
        set(n, need);
        queue.push(n);
      }
    }
  }
  return true;
}

export interface SculptPlan {
  /** Corner indices whose height changes, with old and new values. */
  corners: Array<{ k: number; from: number; to: number }>;
  /** Some corner could not move because something is built there. */
  blocked: boolean;
  /** Water tool only: the water surface level of the new tile. */
  waterLevel: number;
}

/**
 * Plans raise / lower / level / water on a scratch copy of the heights. Each corner of the tile
 * is moved in turn (NW, NE, SW, SE); a corner whose move would disturb a locked corner is skipped.
 */
export function planHeights(
  heights: Uint8Array,
  size: number,
  tool: 'raise' | 'lower' | 'level' | 'water',
  x: number,
  y: number,
  level: number,
  locked: CornerLock,
): SculptPlan {
  const h = heights.slice();
  const original = new Map<number, number>();
  const corners = tileCorners(size, x, y);
  let blocked = false;
  let waterLevel = 0;
  const step = (k: number, dir: 1 | -1): boolean => {
    const okMove = moveCorner(h, size, k, dir, locked, original);
    if (!okMove) {
      // Out of range (already at the top or bottom) is not "blocked"; a lock is.
      const target = (h[k] ?? 0) + dir;
      if (target >= 0 && target <= HEIGHT_MAX) blocked = true;
    }
    return okMove;
  };
  if (tool === 'raise' || tool === 'lower') {
    for (const k of corners) step(k, tool === 'raise' ? 1 : -1);
  } else if (tool === 'level') {
    const target = Math.max(0, Math.min(HEIGHT_MAX, Math.round(level)));
    for (const k of corners) {
      const v = h[k] ?? 0;
      if (v > target) step(k, -1);
      else if (v < target) step(k, 1);
    }
  } else {
    const lowest = Math.min(...corners.map((k) => h[k] ?? 0));
    const bed = Math.max(0, lowest - 1);
    waterLevel = bed + 1;
    for (const k of corners) {
      while ((h[k] ?? 0) > bed) {
        if (!step(k, -1)) break;
      }
    }
  }
  const out: SculptPlan['corners'] = [];
  for (const [k, from] of [...original.entries()].sort((a, b) => a[0] - b[0])) {
    const to = h[k] ?? 0;
    if (to !== from) out.push({ k, from, to });
  }
  return { corners: out, blocked, waterLevel };
}

/** Cost of a sculpt operation after founding (SPEC 6.3). */
export function sculptCost(tool: SculptTool, cornersMoved: number): number {
  if (tool === 'water') return SCULPT_COST.water;
  if (tool === 'trees') return SCULPT_COST.trees;
  if (tool === 'clearTrees') return SCULPT_COST.clearTrees;
  return SCULPT_COST.corner * cornersMoved;
}

/** Height the level tool flattens towards when a drag starts on tile i: the rounded mean of its corners. */
export function levelTarget(world: Grid, i: number): number {
  const x = world.xOf(i);
  const y = world.yOf(i);
  const sum = world.cornerH(x, y) + world.cornerH(x + 1, y) + world.cornerH(x, y + 1) + world.cornerH(x + 1, y + 1);
  return Math.round(sum / 4);
}
