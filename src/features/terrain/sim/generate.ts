/**
 * Procedural map generator (SPEC 6.1). Pure and deterministic: the same seed and parameters
 * always produce the same heights, water and trees. Design (original): a value-noise height
 * field with mountain ridges, an optional sea along one edge, an optional river that runs from
 * the far edge towards the sea and steps down in waterfalls where the ground falls, a few
 * lakes in the hills, and forests from a separate noise field.
 */
import { HEIGHT_MAX, WATER_NONE, WATER_SALT, type Grid } from '@core/grid';
import { cosTurns, sinTurns } from '@core/sim';
import { hash01 } from '@core/tick';
import { DEFAULT_FLAT_HEIGHT, DEFAULT_SEA_LEVEL, MAX_TREES } from '../config';
import { DEFAULT_TERRAIN, type TerrainParams } from '../contracts';
import { classifyWater, isWetAt, limitSlopes } from './water';

/** Radians in a turn: river frequencies are tuned in radians per tile. */
const TURN = 6.283185307179586;

/** Result of a generation that the terrain slice keeps (SetSeaLevel needs the sea edge). */
export interface GeneratedMap {
  /** Edge of the open sea (0 north, 1 east, 2 south, 3 west) or -1. */
  coastEdge: number;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Value noise in [0, 1] at (x, y) with the given cell size. */
export function valueNoise(x: number, y: number, cell: number, seed: number): number {
  const gx = x / cell;
  const gy = y / cell;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const u = smooth(gx - x0);
  const v = smooth(gy - y0);
  const a = hash01(x0, y0, seed);
  const b = hash01(x0 + 1, y0, seed);
  const c = hash01(x0, y0 + 1, seed);
  const d = hash01(x0 + 1, y0 + 1, seed);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

/** Four octaves of value noise, normalised to [0, 1]. */
export function fbm(x: number, y: number, seed: number, baseCell: number): number {
  let sum = 0;
  let amp = 0.5;
  let cell = baseCell;
  let norm = 0;
  for (let o = 0; o < 4; o++) {
    sum += valueNoise(x, y, cell, seed + o * 101) * amp;
    norm += amp;
    amp *= 0.5;
    cell = Math.max(2, cell / 2);
  }
  return sum / norm;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Reads generator parameters from the loosely typed NewGame options. */
export function normalizeParams(input: Record<string, unknown> | undefined): TerrainParams {
  const src = input ?? {};
  const num = (key: keyof TerrainParams, fallback: number): number => {
    const v = src[key];
    return typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : fallback;
  };
  const bool = (key: keyof TerrainParams, fallback: boolean): boolean => {
    const v = src[key];
    return typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : fallback;
  };
  const p: TerrainParams = {
    hills: num('hills', DEFAULT_TERRAIN.hills),
    water: num('water', DEFAULT_TERRAIN.water),
    trees: num('trees', DEFAULT_TERRAIN.trees),
    coast: bool('coast', DEFAULT_TERRAIN.coast),
    river: bool('river', DEFAULT_TERRAIN.river),
  };
  if (bool('flat', false)) {
    p.flat = true;
    const fh = src['flatHeight'];
    p.flatHeight = typeof fh === 'number' && Number.isFinite(fh) ? fh : DEFAULT_FLAT_HEIGHT;
  }
  return p;
}

/** Stable per-seed scalar in [0, 1). */
function seedValue(seed: number, k: number): number {
  return hash01(seed, k, 7919);
}

/** Distance of corner (x, y) from a map edge. */
function edgeDistance(edge: number, size: number, x: number, y: number): number {
  return edge === 0 ? y : edge === 1 ? size - x : edge === 2 ? size - y : x;
}

/** Position along an edge (0..size) of corner (x, y). */
function edgeAlong(edge: number, x: number, y: number): number {
  return edge === 0 || edge === 2 ? x : y;
}

/**
 * Fills heights, sea level, water and trees of a world that has just been reset to its size.
 * Marks the terrain layers dirty.
 */
export function generateTerrain(world: Grid, seed: number, input: Partial<TerrainParams>): GeneratedMap {
  const p: TerrainParams = { ...DEFAULT_TERRAIN, ...input };
  const size = world.size;
  const heights = world.heights.data;
  if (p.flat) {
    const level = Math.max(1, Math.min(HEIGHT_MAX, Math.round(p.flatHeight ?? DEFAULT_FLAT_HEIGHT)));
    heights.fill(level);
    world.seaLevel = Math.max(0, level - 2);
    world.water.data.fill(WATER_NONE);
    world.waterLevel.data.fill(0);
    world.trees.data.fill(0);
    touchTerrain(world);
    return { coastEdge: -1 };
  }
  const sea = DEFAULT_SEA_LEVEL;
  world.seaLevel = sea;
  const s1 = size + 1;
  const coastEdge = p.coast ? Math.floor(seedValue(seed, 1) * 4) % 4 : -1;

  // 1. Base height field: rolling noise, ridges and a large-scale mountain mask.
  const relief = 3 + p.hills * 18;
  const shoreBase = size * (0.07 + p.water * 0.11);
  for (let y = 0; y <= size; y++) {
    for (let x = 0; x <= size; x++) {
      const n = fbm(x, y, seed, size / 3);
      const ridge = 1 - Math.abs(2 * fbm(x, y, seed + 31, size / 2.4) - 1);
      const mask = fbm(x, y, seed + 77, size / 1.6);
      let h = sea + 1.4 + (n * 0.78 + ridge * 0.22 - 0.43 - p.water * 0.1) * relief * 1.7;
      h += Math.max(0, mask - 0.54) * p.hills * 46;
      if (coastEdge >= 0) {
        const d = edgeDistance(coastEdge, size, x, y);
        const along = edgeAlong(coastEdge, x, y);
        const shore =
          shoreBase + (valueNoise(along, 0, size / 5, seed + 900) - 0.5) * size * 0.16 + (valueNoise(x, y, 9, seed + 901) - 0.5) * 3;
        if (d < shore) h = Math.min(h, sea - 1 - (shore - d) * 0.22);
        else if (d < shore + 12) h = Math.min(h, sea + (d - shore) * 0.42);
      }
      heights[y * s1 + x] = Math.max(0, Math.min(HEIGHT_MAX, Math.round(h)));
    }
  }
  limitSlopes(heights, size);

  // 2. Rivers and lakes: `own[i]` is the fresh-water level of tiles they claim.
  const own = new Uint8Array(size * size);
  if (p.river) carveRiver(world, seed, p, coastEdge, own);
  const lakes = Math.round(p.water * 3 + seedValue(seed, 40) * 0.99);
  for (let k = 0; k < lakes; k++) carveLake(world, seed, k, coastEdge, own);
  limitSlopes(heights, size);
  spillRing(world, own);

  // 3. Water classification, then forests.
  classifyWater(world, coastEdge, own);
  plantForests(world, seed, p);
  touchTerrain(world);
  return { coastEdge };
}

/** Lowers the four corners of tile i to at most `h`. */
function lowerTile(world: Grid, i: number, h: number): void {
  const size = world.size;
  const s1 = size + 1;
  const x = i % size;
  const y = (i / size) | 0;
  const heights = world.heights.data;
  const a = y * s1 + x;
  const target = Math.max(0, h);
  for (const k of [a, a + 1, a + s1, a + s1 + 1]) {
    if ((heights[k] ?? 0) > target) heights[k] = target;
  }
}

/**
 * A river runs from the edge opposite the sea (or a random edge) to the far side. Its surface
 * level follows the lowest ground along the course and never rises; where the ground falls it
 * drops one level at a time, leaving waterfalls between neighbouring river tiles.
 */
function carveRiver(world: Grid, seed: number, p: TerrainParams, coastEdge: number, own: Uint8Array): void {
  const size = world.size;
  const sea = world.seaLevel;
  const mouth = coastEdge >= 0 ? coastEdge : Math.floor(seedValue(seed, 3) * 4) % 4;
  const offset = size * (0.32 + seedValue(seed, 4) * 0.36);
  // Phases and frequencies in turns (deterministic table sine, `@core/sim`): 0.045 and 0.11 rad per tile.
  const ph1 = seedValue(seed, 5);
  const ph2 = seedValue(seed, 6);
  const centre = (a: number): number =>
    offset + sinTurns(a * (0.045 / TURN) + ph1) * size * 0.07 + sinTurns(a * (0.11 / TURN) + ph2) * size * 0.03;
  // Tile position of the river centre at distance `a` from the source edge.
  const at = (a: number): [number, number] => {
    const c = centre(a);
    if (mouth === 0) return [c, size - a];
    if (mouth === 1) return [a, c];
    if (mouth === 2) return [c, a];
    return [size - a, c];
  };
  const halfWidth = 0.9 + p.water * 1.5;
  const reach = Math.ceil(halfWidth) + 2;
  // Spine: the sequence of tiles under the centre line, source first.
  const spine: number[] = [];
  for (let a = 0; a <= size; a += 0.25) {
    const [fx, fy] = at(a);
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    if (!world.inBounds(x, y)) continue;
    const i = world.idx(x, y);
    if (spine[spine.length - 1] !== i) spine.push(i);
  }
  if (spine.length < 4) return;
  let level = HEIGHT_MAX;
  const levels: number[] = [];
  for (const i of spine) {
    const x = i % size;
    const y = (i / size) | 0;
    let ground = HEIGHT_MAX;
    for (let yy = Math.max(0, y - reach); yy <= Math.min(size, y + reach + 1); yy++) {
      for (let xx = Math.max(0, x - reach); xx <= Math.min(size, x + reach + 1); xx++) {
        ground = Math.min(ground, world.cornerH(xx, yy));
      }
    }
    const next = Math.max(sea, Math.min(level, ground));
    level = level === HEIGHT_MAX ? next : Math.max(level - 1, next);
    levels.push(level);
  }
  // Claim channel tiles (upstream claims first) and carve the bed.
  const r2 = halfWidth * halfWidth;
  for (let k = 0; k < spine.length; k++) {
    const i = spine[k]!;
    const lv = levels[k]!;
    const x = i % size;
    const y = (i / size) | 0;
    const r = Math.ceil(halfWidth);
    for (let yy = y - r; yy <= y + r; yy++) {
      for (let xx = x - r; xx <= x + r; xx++) {
        if (!world.inBounds(xx, yy)) continue;
        const d2 = (xx - x) * (xx - x) + (yy - y) * (yy - y);
        if (d2 > r2) continue;
        const t = world.idx(xx, yy);
        // Where the river reaches the sea (or a low lake) the sea classification takes over.
        if ((own[t] ?? 0) !== 0 || isWetAt(world, t, sea)) continue;
        own[t] = lv;
        lowerTile(world, t, lv - 1 - (d2 <= r2 * 0.3 ? 1 : 0));
      }
    }
  }
}

/** An elliptical lake in a basin; its surface sits at the lowest point of its rim. */
function carveLake(world: Grid, seed: number, k: number, coastEdge: number, own: Uint8Array): void {
  const size = world.size;
  const sea = world.seaLevel;
  const margin = Math.max(8, Math.floor(size * 0.12));
  const cx = margin + seedValue(seed, 50 + k * 3) * (size - 2 * margin);
  const cy = margin + seedValue(seed, 51 + k * 3) * (size - 2 * margin);
  if (coastEdge >= 0 && edgeDistance(coastEdge, size, cx, cy) < size * 0.3) return;
  const rx = 2.5 + size * (0.025 + seedValue(seed, 52 + k * 3) * 0.035);
  const ry = rx * (0.6 + seedValue(seed, 60 + k) * 0.7);
  const x0 = Math.max(1, Math.floor(cx - rx - 1));
  const x1 = Math.min(size - 2, Math.ceil(cx + rx + 1));
  const y0 = Math.max(1, Math.floor(cy - ry - 1));
  const y1 = Math.min(size - 2, Math.ceil(cy + ry + 1));
  // Rim height: lowest corner on the ellipse boundary.
  let rim = HEIGHT_MAX;
  for (let s = 0; s < 48; s++) {
    const a = s / 48;
    rim = Math.min(rim, world.cornerH(Math.round(cx + cosTurns(a) * (rx + 1)), Math.round(cy + sinTurns(a) * (ry + 1))));
  }
  const level = Math.max(sea, rim);
  if (level <= sea) return;
  const tiles: number[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      const r = dx * dx + dy * dy;
      if (r > 1) continue;
      const i = world.idx(x, y);
      if ((own[i] ?? 0) !== 0) return;
      if (isWetAt(world, i, sea)) continue;
      tiles.push(i, r);
    }
  }
  for (let t = 0; t < tiles.length; t += 2) {
    const i = tiles[t]!;
    const r = tiles[t + 1]!;
    own[i] = level;
    lowerTile(world, i, level - 1 - Math.floor((1 - r) * 2.2));
  }
}

/**
 * After the slope limit lowered the banks, a dry tile next to river or lake water that now lies
 * below that water's surface joins it, unless it also borders water at another level (a
 * waterfall), which would make the upper water spill onto the lower bank.
 */
function spillRing(world: Grid, own: Uint8Array): void {
  const size = world.size;
  const add: number[] = [];
  for (let i = 0; i < size * size; i++) {
    if ((own[i] ?? 0) !== 0) continue;
    let lo = 255;
    let hi = 0;
    world.forNeighbors4(i, (nb) => {
      const lv = own[nb] ?? 0;
      if (lv === 0) return;
      if (lv < lo) lo = lv;
      if (lv > hi) hi = lv;
    });
    if (hi === 0 || lo !== hi) continue;
    if (isWetAt(world, i, hi)) add.push(i, hi);
  }
  for (let k = 0; k < add.length; k += 2) own[add[k]!] = add[k + 1]!;
}

function plantForests(world: Grid, seed: number, p: TerrainParams): void {
  const size = world.size;
  const trees = world.trees.data;
  const sea = world.seaLevel;
  const threshold = 0.8 - p.trees * 0.44;
  for (let i = 0; i < size * size; i++) {
    if (world.isWater(i)) {
      trees[i] = 0;
      continue;
    }
    const x = i % size;
    const y = (i / size) | 0;
    const lo = world.tileMinH(i);
    // No trees on the beach; thinner forests high up.
    if (lo <= sea && world.nearWater(x, y, 1, WATER_SALT)) {
      trees[i] = 0;
      continue;
    }
    const altitude = Math.max(0, lo - sea - 12) * 0.012;
    const forest = fbm(x, y, seed + 5000, size / 5) + (hash01(x, y, seed + 77) - 0.5) * 0.25 - altitude;
    const amount = forest - threshold;
    trees[i] = amount <= 0 ? 0 : Math.min(MAX_TREES, amount < 0.05 ? 1 : amount < 0.12 ? 2 : 3);
  }
}

function touchTerrain(world: Grid): void {
  world.heights.touchAll();
  world.water.touchAll();
  world.waterLevel.touchAll();
  world.trees.touchAll();
}
