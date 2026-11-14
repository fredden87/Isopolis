/**
 * Terrain chunk layers (SPEC 6.2): ground coloured by height and slope with cliffs, animated
 * water with shoreline foam, waterfalls with spray, low-poly trees of several species and
 * rubble debris.
 */
import type { Material } from 'three';
import type { ClientCore } from '@core/client';
import type { ClientWorld } from '@core/client';
import { CHUNK, SURFACE_RUBBLE, WATER_FRESH, WATER_NONE, WATER_SALT } from '@core/grid';
import {
  assetUrls,
  glslColor,
  HEIGHT_STEP,
  mixColor,
  RUBBLE,
  shade,
  terrainDiagonal,
  TERRAIN,
  TREES,
  WATER,
  WAVE_AMPLITUDE,
  type ChunkContext,
  type Emitter,
  type GeoBuilder,
  type MeshAsset,
  type V3,
} from '@core/render';
import { hash01 } from '@core/tick';

type Geometry = ReturnType<GeoBuilder['build']>;

/** Built models of this slice (tools/blender/assets/terrain), by file. */
const MODEL_FILES = import.meta.glob('./models/*.glb', { query: '?gz', import: 'default', eager: true });

const GRASS_LUSH = TERRAIN.grassLush;
const GRASS_MID = TERRAIN.grassMid;
const GRASS_DRY = TERRAIN.grassDry;
const ALPINE = TERRAIN.alpine;
const SNOW = TERRAIN.snow;
const ROCK = TERRAIN.rock;
const CLIFF = TERRAIN.cliff;
const SAND = TERRAIN.sand;
const WET_SAND = TERRAIN.wetSand;
const BED_DEEP = TERRAIN.bedDeep;
const RUBBLE_GROUND = TERRAIN.rubbleGround;
const FOREST_FLOOR = TERRAIN.forestFloor;
const SKIRT = TERRAIN.skirt;

function groundColor(world: ClientWorld, x: number, y: number): number {
  const i = world.idx(x, y);
  const lo = world.tileMinH(i);
  const slope = world.tileMaxH(i) - lo;
  const jitter = 0.95 + hash01(x, y, 3) * 0.1;
  if (world.isWater(i)) {
    const depth = (world.waterLevel.data[i] ?? 0) - lo;
    return shade(mixColor(WET_SAND, BED_DEEP, Math.max(0, Math.min(1, (depth - 1) / 3))), jitter);
  }
  if ((world.surface.data[i] ?? 0) === SURFACE_RUBBLE) return shade(RUBBLE_GROUND, jitter);
  const above = lo - world.seaLevel;
  let c: number;
  if (above < 8) c = mixColor(GRASS_LUSH, GRASS_MID, Math.max(0, above) / 8);
  else if (above < 15) c = mixColor(GRASS_MID, GRASS_DRY, (above - 8) / 7);
  else if (above < 20) c = mixColor(GRASS_DRY, ALPINE, (above - 15) / 5);
  else c = mixColor(ALPINE, SNOW, Math.min(1, (above - 20) / 4));
  if (above <= 0 || (above <= 1 && world.nearWater(x, y, 1, WATER_SALT))) c = SAND;
  else if (above <= 1 && world.nearWater(x, y, 1, WATER_FRESH)) c = mixColor(c, SAND, 0.45);
  if ((world.trees.data[i] ?? 0) > 0) c = mixColor(c, FOREST_FLOOR, 0.2 + (world.trees.data[i] ?? 0) * 0.08);
  if (slope >= 2) c = mixColor(c, CLIFF, 0.85);
  else if (slope === 1) c = mixColor(c, ROCK, above > 12 ? 0.35 : 0.08);
  return shade(c, jitter);
}

// ------------------------------------------------------------------ baked terrain occlusion

/**
 * Terrain occlusion (GRAPHICS_PLAN 2.3) from the concavity of the height field: how far the
 * corner lies below the mean of the ring of corners one tile away and of the ring two tiles away,
 * in height levels. A uniform slope has zero concavity and a ridge a negative one, so only cliff
 * bases, valley floors and pits darken. The thresholds keep gentle undulation untouched.
 */
const AO_RING1 = 0.2;
const AO_RING1_THRESHOLD = 0.35;
const AO_RING2 = 0.1;
const AO_RING2_THRESHOLD = 0.5;
const AO_TERRAIN_MAX = 0.5;
/** Occlusion per adjacent footprint tile of a structure (a straight wall touches two, a corner one). */
const AO_STRUCTURE = 0.14;
/** Parks and plazas are open: they darken the ground around them much less. */
const AO_PARK_WEIGHT = 0.35;
const AO_MAX = 0.6;

const RING: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

/** Weight 0..1 of the structure on tile (x, y) for the ground occlusion around it (0 = none or off-map). */
function structureWeight(world: ClientWorld, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= world.size || y >= world.size) return 0;
  const s = world.structureAt(world.idx(x, y));
  if (!s) return 0;
  return world.defs.get(s.key)?.category === 'park' ? AO_PARK_WEIGHT : 1;
}

/**
 * Baked occlusion of the terrain corner (cx, cy), computed from world data only so that it is the
 * same on both sides of a chunk border.
 */
export function cornerOcclusion(world: ClientWorld, cx: number, cy: number): number {
  const h = world.cornerH(cx, cy);
  let s1 = 0;
  let s2 = 0;
  for (const [dx, dy] of RING) {
    s1 += world.cornerH(cx + dx, cy + dy);
    s2 += world.cornerH(cx + dx * 2, cy + dy * 2);
  }
  const c1 = s1 / 8 - h;
  const c2 = s2 / 8 - h;
  const terrain = Math.min(AO_TERRAIN_MAX, AO_RING1 * Math.max(0, c1 - AO_RING1_THRESHOLD) + AO_RING2 * Math.max(0, c2 - AO_RING2_THRESHOLD));
  const near =
    structureWeight(world, cx - 1, cy - 1) + structureWeight(world, cx, cy - 1) + structureWeight(world, cx - 1, cy) + structureWeight(world, cx, cy);
  const structure = Math.min(1, near * AO_STRUCTURE);
  return Math.min(AO_MAX, 1 - (1 - terrain) * (1 - structure));
}

/** Per-corner occlusion of the chunk being built, reused between builds. */
const cornerAo = new Float32Array((CHUNK + 1) * (CHUNK + 1));

function buildSurface(ctx: ChunkContext): Geometry | null {
  const g = ctx.geo();
  const world = ctx.world;
  const stride = ctx.x1 - ctx.x0 + 1;
  for (let y = ctx.y0; y <= ctx.y1; y++) {
    for (let x = ctx.x0; x <= ctx.x1; x++) cornerAo[(y - ctx.y0) * stride + (x - ctx.x0)] = cornerOcclusion(world, x, y);
  }
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const hNW = ctx.cornerY(x, y);
      const hNE = ctx.cornerY(x + 1, y);
      const hSW = ctx.cornerY(x, y + 1);
      const hSE = ctx.cornerY(x + 1, y + 1);
      const a: V3 = [x, hNW, y];
      const b: V3 = [x + 1, hNE, y];
      const c: V3 = [x + 1, hSE, y + 1];
      const d: V3 = [x, hSW, y + 1];
      const k = (y - ctx.y0) * stride + (x - ctx.x0);
      const oA = cornerAo[k]!;
      const oB = cornerAo[k + 1]!;
      const oC = cornerAo[k + stride + 1]!;
      const oD = cornerAo[k + stride]!;
      const color = groundColor(world, x, y);
      // Two slightly different tones per tile give the ground a faceted, hand-painted look.
      const second = shade(color, 0.97);
      if (terrainDiagonal(hNW, hNE, hSW, hSE)) {
        g.tri(a, d, c, color, 0, [oA, oD, oC]);
        g.tri(a, c, b, second, 0, [oA, oC, oB]);
      } else {
        g.tri(a, d, b, color, 0, [oA, oD, oB]);
        g.tri(b, d, c, second, 0, [oB, oD, oC]);
      }
    }
  }
  // Earth skirt along the map edge so the world reads as a solid block.
  const size = world.size;
  const base = -1.4;
  const band = (top: number, bottom: number): number => mixColor(SKIRT, TERRAIN.skirtDeep, Math.max(0, Math.min(1, (top - bottom) / 4)));
  for (let x = ctx.x0; x < ctx.x1; x++) {
    if (ctx.y0 === 0) {
      const l = ctx.cornerY(x, 0);
      const r = ctx.cornerY(x + 1, 0);
      g.quad([x + 1, base, 0], [x, base, 0], [x, l, 0], [x + 1, r, 0], band(Math.max(l, r), base));
    }
    if (ctx.y1 === size) {
      const l = ctx.cornerY(x, size);
      const r = ctx.cornerY(x + 1, size);
      g.quad([x, base, size], [x + 1, base, size], [x + 1, r, size], [x, l, size], band(Math.max(l, r), base));
    }
  }
  for (let y = ctx.y0; y < ctx.y1; y++) {
    if (ctx.x0 === 0) {
      const t = ctx.cornerY(0, y);
      const b = ctx.cornerY(0, y + 1);
      g.quad([0, base, y], [0, base, y + 1], [0, b, y + 1], [0, t, y], shade(band(Math.max(t, b), base), 0.85));
    }
    if (ctx.x1 === size) {
      const t = ctx.cornerY(size, y);
      const b = ctx.cornerY(size, y + 1);
      g.quad([size, base, y + 1], [size, base, y], [size, t, y], [size, b, y + 1], shade(band(Math.max(t, b), base), 0.85));
    }
  }
  return g.isEmpty ? null : g.build();
}

// ------------------------------------------------------------------ water

const SEA_DEEP = WATER.seaDeep;
const SEA_SHALLOW = WATER.seaShallow;
const FRESH_DEEP = WATER.freshDeep;
const FRESH_SHALLOW = WATER.freshShallow;
const FOAM = WATER.foam;
const FALL = WATER.fall;

const waterY = (world: ClientWorld, i: number): number => (world.waterLevel.data[i] ?? 0) * HEIGHT_STEP - 0.05;

function buildWater(ctx: ChunkContext): Geometry | null {
  const g = ctx.geo();
  const world = ctx.world;
  const size = world.size;
  const foamW = 0.16;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = world.idx(x, y);
      const w = world.water.data[i] ?? WATER_NONE;
      if (w === WATER_NONE) continue;
      const h = waterY(world, i);
      const depth = (world.waterLevel.data[i] ?? 0) - world.tileMinH(i);
      const t = Math.max(0, Math.min(1, (depth - 1) / 3));
      const base = w === WATER_SALT ? mixColor(SEA_SHALLOW, SEA_DEEP, t) : mixColor(FRESH_SHALLOW, FRESH_DEEP, t);
      // No per-tile jitter: the animated noise bands give the surface its variation.
      g.quad([x, h, y], [x, h, y + 1], [x + 1, h, y + 1], [x + 1, h, y], base);
      // Lakes and rivers above the sea keep a foam strip along each edge that meets dry land; the
      // sea shore gets its foam from the city material's stripe at sea level instead.
      const f = h + 0.006;
      if ((world.waterLevel.data[i] ?? 0) > world.seaLevel) {
        if (y > 0 && !world.isWater(i - size)) g.quad([x, f, y], [x, f, y + foamW], [x + 1, f, y + foamW], [x + 1, f, y], FOAM);
        if (y < size - 1 && !world.isWater(i + size)) g.quad([x, f, y + 1 - foamW], [x, f, y + 1], [x + 1, f, y + 1], [x + 1, f, y + 1 - foamW], FOAM);
        if (x > 0 && !world.isWater(i - 1)) g.quad([x, f, y], [x, f, y + 1], [x + foamW, f, y + 1], [x + foamW, f, y], FOAM);
        if (x < size - 1 && !world.isWater(i + 1)) g.quad([x + 1 - foamW, f, y], [x + 1 - foamW, f, y + 1], [x + 1, f, y + 1], [x + 1, f, y], FOAM);
      }
      // Water face on the map edge, so the sea reads as a volume.
      const deep = shade(base, 0.7);
      if (y === 0) g.quad([x + 1, -1.4, 0], [x, -1.4, 0], [x, h, 0], [x + 1, h, 0], deep);
      if (y === size - 1) g.quad([x, -1.4, size], [x + 1, -1.4, size], [x + 1, h, size], [x, h, size], deep);
      if (x === 0) g.quad([0, -1.4, y], [0, -1.4, y + 1], [0, h, y + 1], [0, h, y], shade(deep, 0.9));
      if (x === size - 1) g.quad([size, -1.4, y + 1], [size, -1.4, y], [size, h, y], [size, h, y + 1], shade(deep, 0.9));
    }
  }
  return g.isEmpty ? null : g.build();
}

/** Calls fn for every waterfall edge: fresh tile i flows over its edge `dir` into lower water. */
function forEachFall(world: ClientWorld, x0: number, y0: number, x1: number, y1: number, fn: (x: number, y: number, dir: number, top: number, bottom: number) => void): void {
  const size = world.size;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = world.idx(x, y);
      if ((world.water.data[i] ?? 0) === WATER_NONE) continue;
      const top = waterY(world, i);
      const check = (n: number, dir: number): void => {
        if ((world.water.data[n] ?? 0) === WATER_NONE) return;
        const bottom = waterY(world, n);
        if (bottom < top - 0.01) fn(x, y, dir, top, bottom);
      };
      if (y > 0) check(i - size, 0);
      if (x < size - 1) check(i + 1, 1);
      if (y < size - 1) check(i + size, 2);
      if (x > 0) check(i - 1, 3);
    }
  }
}

function buildFalls(ctx: ChunkContext): Geometry | null {
  const g = ctx.geo();
  forEachFall(ctx.world, ctx.x0, ctx.y0, ctx.x1, ctx.y1, (x, y, dir, top, bottom) => {
    const f = 0.18;
    if (dir === 0) {
      g.quad([x, bottom, y], [x + 1, bottom, y], [x + 1, top, y], [x, top, y], FALL);
      g.quad([x, bottom + 0.01, y - f], [x, bottom + 0.01, y], [x + 1, bottom + 0.01, y], [x + 1, bottom + 0.01, y - f], FOAM);
    } else if (dir === 2) {
      g.quad([x + 1, bottom, y + 1], [x, bottom, y + 1], [x, top, y + 1], [x + 1, top, y + 1], FALL);
      g.quad([x, bottom + 0.01, y + 1], [x, bottom + 0.01, y + 1 + f], [x + 1, bottom + 0.01, y + 1 + f], [x + 1, bottom + 0.01, y + 1], FOAM);
    } else if (dir === 1) {
      g.quad([x + 1, bottom, y], [x + 1, bottom, y + 1], [x + 1, top, y + 1], [x + 1, top, y], FALL);
      g.quad([x + 1, bottom + 0.01, y], [x + 1, bottom + 0.01, y + 1], [x + 1 + f, bottom + 0.01, y + 1], [x + 1 + f, bottom + 0.01, y], FOAM);
    } else {
      g.quad([x, bottom, y + 1], [x, bottom, y], [x, top, y], [x, top, y + 1], FALL);
      g.quad([x - f, bottom + 0.01, y], [x - f, bottom + 0.01, y + 1], [x, bottom + 0.01, y + 1], [x, bottom + 0.01, y], FOAM);
    }
  });
  return g.isEmpty ? null : g.build();
}

// ------------------------------------------------------------------ trees

type Species = 'pine' | 'fir' | 'oak' | 'birch' | 'poplar';

function species(above: number, r: number): Species {
  if (above > 13) return r < 0.6 ? 'pine' : 'fir';
  if (above > 7) return r < 0.35 ? 'fir' : r < 0.55 ? 'pine' : r < 0.85 ? 'oak' : 'birch';
  return r < 0.45 ? 'oak' : r < 0.65 ? 'birch' : r < 0.85 ? 'poplar' : 'fir';
}

/** Number of crafted shapes per species (tools/blender/assets/terrain/trees.py). */
const TREE_SHAPES: Record<Species, number> = { pine: 2, fir: 2, oak: 3, birch: 2, poplar: 2 };

/** Looks up a crafted tree; null = draw the procedural one. Set while the tree layer builds. */
let treeAsset: ((name: string) => MeshAsset | null) | null = null;

/** Draws one tree: the crafted model of its species, scaled, turned and tinted, else the procedural one. */
function tree(g: GeoBuilder, px: number, ground: number, pz: number, kind: Species, s: number, tone: number): void {
  const shape = Math.floor(tone * 7.3) % TREE_SHAPES[kind];
  const asset = treeAsset?.(`terrain/tree_${kind}_${shape}`);
  if (asset) {
    const t = TREES[kind];
    g.asset(asset, { at: [px, ground, pz], scale: s, turn: tone * 4, slots: { leaf: mixColor(t.dark, t.light, tone), trunk: t.trunk } });
    return;
  }
  switch (kind) {
    case 'pine': {
      const green = mixColor(TREES.pine.dark, TREES.pine.light, tone);
      g.cylinder(px, ground, pz, 0.03 * s, 0.2 * s, TREES.pine.trunk, { segments: 4 });
      g.cylinder(px, ground + 0.12 * s, pz, 0.16 * s, 0.3 * s, green, { segments: 6, rTop: 0 });
      g.cylinder(px, ground + 0.3 * s, pz, 0.12 * s, 0.28 * s, shade(green, 1.08), { segments: 6, rTop: 0 });
      g.cylinder(px, ground + 0.47 * s, pz, 0.08 * s, 0.24 * s, shade(green, 1.16), { segments: 5, rTop: 0 });
      break;
    }
    case 'fir': {
      const green = mixColor(TREES.fir.dark, TREES.fir.light, tone);
      g.cylinder(px, ground, pz, 0.035 * s, 0.14 * s, TREES.fir.trunk, { segments: 4 });
      g.cylinder(px, ground + 0.1 * s, pz, 0.22 * s, 0.34 * s, green, { segments: 7, rTop: 0 });
      g.cylinder(px, ground + 0.3 * s, pz, 0.15 * s, 0.3 * s, shade(green, 1.1), { segments: 6, rTop: 0 });
      break;
    }
    case 'oak': {
      const green = mixColor(TREES.oak.dark, TREES.oak.light, tone);
      g.cylinder(px, ground, pz, 0.045 * s, 0.2 * s, TREES.oak.trunk, { segments: 4 });
      g.cylinder(px, ground + 0.16 * s, pz, 0.2 * s, 0.14 * s, shade(green, 0.92), { segments: 6, rTop: 0.24 * s });
      g.cylinder(px, ground + 0.3 * s, pz, 0.24 * s, 0.1 * s, green, { segments: 6, rTop: 0.17 * s });
      g.cylinder(px, ground + 0.4 * s, pz, 0.17 * s, 0.09 * s, shade(green, 1.1), { segments: 6, rTop: 0 });
      break;
    }
    case 'birch': {
      const green = mixColor(TREES.birch.dark, TREES.birch.light, tone);
      g.cylinder(px, ground, pz, 0.025 * s, 0.32 * s, TREES.birch.trunk, { segments: 4 });
      g.cylinder(px, ground + 0.22 * s, pz, 0.12 * s, 0.2 * s, green, { segments: 5, rTop: 0.1 * s });
      g.cylinder(px, ground + 0.42 * s, pz, 0.1 * s, 0.14 * s, shade(green, 1.08), { segments: 5, rTop: 0 });
      break;
    }
    default: {
      const green = mixColor(TREES.poplar.dark, TREES.poplar.light, tone);
      g.cylinder(px, ground, pz, 0.03 * s, 0.12 * s, TREES.poplar.trunk, { segments: 4 });
      g.cylinder(px, ground + 0.1 * s, pz, 0.09 * s, 0.5 * s, green, { segments: 5, rTop: 0.04 * s });
      break;
    }
  }
}

function buildTrees(ctx: ChunkContext, maxPerTile: number): Geometry | null {
  const g = ctx.geo();
  const world = ctx.world;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = world.idx(x, y);
      const n = Math.min(maxPerTile, world.trees.data[i] ?? 0);
      if (n === 0 || (world.surface.data[i] ?? 0) !== 0 || world.isWater(i)) continue;
      const hNW = ctx.cornerY(x, y);
      const hNE = ctx.cornerY(x + 1, y);
      const hSW = ctx.cornerY(x, y + 1);
      const hSE = ctx.cornerY(x + 1, y + 1);
      const above = world.tileMinH(i) - world.seaLevel;
      for (let k = 0; k < n; k++) {
        const u = 0.18 + hash01(x, y, 20 + k) * 0.64;
        const v = 0.18 + hash01(x, y, 40 + k) * 0.64;
        const ground = hNW * (1 - u) * (1 - v) + hNE * u * (1 - v) + hSW * (1 - u) * v + hSE * u * v - 0.01;
        const s = 0.7 + hash01(x, y, 60 + k) * 0.6;
        tree(g, x + u, ground, y + v, species(above, hash01(x, y, 80 + k)), s, hash01(x, y, 90 + k));
      }
    }
  }
  return g.isEmpty ? null : g.build();
}

// ------------------------------------------------------------------ rubble

const DEBRIS = RUBBLE.debris;

function buildRubble(ctx: ChunkContext): Geometry | null {
  const g = ctx.geo();
  const world = ctx.world;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = world.idx(x, y);
      if ((world.surface.data[i] ?? 0) !== SURFACE_RUBBLE || world.isWater(i)) continue;
      ctx.tileQuad(g, x, y, shade(RUBBLE_GROUND, 0.9), 0.012, 0.06);
      const base = ctx.tileY(x, y);
      const pieces = 5 + Math.floor(hash01(x, y, 101) * 4);
      for (let k = 0; k < pieces; k++) {
        const u = 0.15 + hash01(x, y, 110 + k) * 0.7;
        const v = 0.15 + hash01(x, y, 130 + k) * 0.7;
        const sz = 0.05 + hash01(x, y, 150 + k) * 0.12;
        const col = DEBRIS[Math.floor(hash01(x, y, 170 + k) * DEBRIS.length)] ?? DEBRIS[0]!;
        if (hash01(x, y, 190 + k) < 0.55) g.box(x + u - sz / 2, base, y + v - sz / 2, sz, sz * (0.4 + hash01(x, y, 210 + k)), sz * 0.8, col);
        else g.pyramid(x + u, base, y + v, sz * 1.4, sz * 1.1, sz * 1.2, col);
      }
      // A broken beam lying across the heap.
      if (hash01(x, y, 230) < 0.6) {
        const along = hash01(x, y, 231) < 0.5;
        const len = 0.45 + hash01(x, y, 232) * 0.25;
        if (along) g.box(x + 0.5 - len / 2, base + 0.02, y + 0.35 + hash01(x, y, 233) * 0.3, len, 0.04, 0.05, RUBBLE.beam);
        else g.box(x + 0.35 + hash01(x, y, 233) * 0.3, base + 0.02, y + 0.5 - len / 2, 0.05, 0.04, len, RUBBLE.beam);
      }
    }
  }
  return g.isEmpty ? null : g.build();
}

// ------------------------------------------------------------------ animated materials

/**
 * Adds shader snippets to a city material (keeping night glow, baked occlusion, overlay tinting
 * and the underground fade). The base material already declares `uTime`, `vCityWorld` (world
 * position) and `cityWave()`, so the snippets declare only their own helpers in `fragmentHead`.
 */
function animate(material: Material, key: string, vertex: string, fragmentHead: string, fragment: string): void {
  const base = material.onBeforeCompile.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    if (vertex) shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertex}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fragmentHead}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${fragment}`);
  };
  const baseKey = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${baseKey()}:${key}`;
}

/** Water surface displaced by the shared wave function (chunk meshes are in world coordinates). */
const WATER_VERTEX = `transformed.y += cityWave((modelMatrix * vec4(transformed, 1.0)).xz, uTime);`;

/**
 * Water look (GRAPHICS_PLAN 3.2), no textures: two drifting octaves of value noise, thresholded
 * into a "near" (lighter) and a "far" (darker) tone of the depth-shaded vertex colour, plus thin
 * crest lines along contours of the same noise. Screen-space derivatives widen the threshold and
 * fade bands and crests to their average once they would be only a few pixels wide, so the far
 * zoom shows calm, even water instead of aliasing. Foam strips of lakes pulse with the wave.
 */
const WATER_NEAR = glslColor(mixColor(WATER.seaShallow, WATER.foam, 0.35));
const WATER_CREST = glslColor(mixColor(WATER.seaShallow, WATER.foam, 0.7));
/** Darkening of the "far" tone, the threshold of the bands and their mean coverage when faded. */
const WATER_FAR_SHADE = 0.86;
const WATER_BAND_THRESHOLD = 0.52;
const WATER_BAND_MEAN = 0.4;

const WATER_FRAGMENT_HEAD = `
float waterHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float waterNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = waterHash(i);
  float b = waterHash(i + vec2(1.0, 0.0));
  float c = waterHash(i + vec2(0.0, 1.0));
  float d = waterHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}`;

const WATER_FRAGMENT = `{
  vec2 wP = vCityWorld.xz;
  float wT = uTime;
  vec3 wBase = diffuseColor.rgb;
  float wFoam = smoothstep(0.5, 0.75, dot(vColor.rgb, vec3(0.3333)));
  float wN = waterNoise(wP * 0.55 + vec2(wT * 0.06, wT * 0.035)) * 0.62 + waterNoise(wP * 1.35 + vec2(-wT * 0.05, wT * 0.08)) * 0.38;
  float wAa = fwidth(wN) + 1e-4;
  float wDetail = 1.0 - smoothstep(0.05, 0.22, wAa);
  float wTone = mix(${WATER_BAND_MEAN.toFixed(3)}, smoothstep(${WATER_BAND_THRESHOLD.toFixed(3)} - wAa, ${WATER_BAND_THRESHOLD.toFixed(3)} + wAa, wN), wDetail);
  vec3 wCol = mix(wBase * ${WATER_FAR_SHADE.toFixed(3)}, mix(wBase, ${WATER_NEAR}, 0.3), wTone);
  float wC = wN * 7.0 - wT * 0.12;
  float wCw = fwidth(wC) + 1e-4;
  float wLine = (1.0 - smoothstep(0.05, 0.05 + wCw * 1.5, abs(fract(wC) - 0.5))) * (1.0 - smoothstep(0.12, 0.35, wCw));
  wCol = mix(wCol, ${WATER_CREST}, wLine * wTone * 0.45);
  float wV = clamp(cityWave(wP, wT) / ${WAVE_AMPLITUDE.toFixed(4)} * 0.5 + 0.5, 0.0, 1.0);
  diffuseColor.rgb = mix(wCol, wBase * (0.84 + 0.16 * wV), wFoam * mix(0.55, 1.0, wV));
}`;
const FALLS_FRAGMENT = `{
  float stripe = 0.5 + 0.5 * sin(vCityWorld.y * 30.0 + uTime * 11.0 + (vCityWorld.x + vCityWorld.z) * 5.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), stripe * 0.4);
}`;

/** True when the map has sea; then `seaY` is the world Y of the sea surface mesh. */
function findSea(world: ClientWorld): number | null {
  const water = world.water.data;
  for (let i = 0; i < water.length; i++) if (water[i] === WATER_SALT) return waterY(world, i);
  return null;
}

/** Registers the terrain chunk layers and the waterfall spray. */
export function registerTerrainRender(client: ClientCore): void {
  const render = client.render;
  const world = client.world;
  render.chunks.register({
    id: 'terrain.surface',
    pass: 'surface',
    // 'structure' (footprint tiles) rather than `structures: true`: the occlusion depends only on
    // where structures stand, not on their stats, which change far more often.
    deps: ['heights', 'water', 'waterLevel', 'surface', 'trees', 'structure'],
    build: buildSurface,
    receiveShadow: true,
  });
  // The water lies at sea level itself, so it must not paint the shoreline stripe.
  const waterMaterial = render.makeMaterial({ transparent: true, opacity: 0.84, depthWrite: false, shoreFoam: false });
  animate(waterMaterial, 'water', WATER_VERTEX, WATER_FRAGMENT_HEAD, WATER_FRAGMENT);
  render.chunks.register({
    id: 'terrain.water',
    pass: 'surface',
    deps: ['heights', 'water', 'waterLevel'],
    build: buildWater,
    material: waterMaterial,
    receiveShadow: true,
    renderOrder: 2,
  });
  const fallsMaterial = render.makeMaterial({ transparent: true, opacity: 0.9, doubleSide: true, depthWrite: false });
  animate(fallsMaterial, 'falls', '', '', FALLS_FRAGMENT);
  render.chunks.register({
    id: 'terrain.falls',
    pass: 'surface',
    deps: ['water', 'waterLevel'],
    build: buildFalls,
    material: fallsMaterial,
    renderOrder: 3,
  });
  // Crafted trees (`terrain/tree_<species>_<k>`): a start-up pack, since every new map has forests.
  render.assets.register({ id: 'terrain.trees', urls: assetUrls('terrain', MODEL_FILES), startup: true, layers: ['terrain.trees'] });
  let maxTrees = render.quality === 'low' ? 1 : 3;
  render.chunks.register({
    id: 'terrain.trees',
    pass: 'surface',
    deps: ['heights', 'trees', 'surface', 'water'],
    build: (ctx) => {
      treeAsset = (name) => render.assets.get(name);
      try {
        return buildTrees(ctx, maxTrees);
      } finally {
        treeAsset = null;
      }
    },
    castShadow: true,
  });
  render.onQuality((q) => {
    const next = q === 'low' ? 1 : 3;
    if (next === maxTrees) return;
    maxTrees = next;
    render.chunks.invalidate('terrain.trees');
  });
  render.chunks.register({
    id: 'terrain.rubble',
    pass: 'surface',
    deps: ['heights', 'surface'],
    build: buildRubble,
    castShadow: true,
  });

  // Sea level for the shoreline foam stripe of every city material: the height of the sea mesh.
  let seaDirty = true;
  let seaLevel = world.seaLevel;
  const updateSea = (): void => {
    seaDirty = false;
    seaLevel = world.seaLevel;
    const y = world.size > 0 ? findSea(world) : null;
    render.uniforms.uSeaY.value = y ?? -1000;
  };
  world.onReset(() => {
    seaDirty = true;
  });
  world.onLayer((id) => {
    if (id === 'water' || id === 'waterLevel') seaDirty = true;
  });
  render.onFrame(() => {
    if (seaDirty || world.seaLevel !== seaLevel) updateSea();
  });

  // Waterfall spray: emitters at the foot of each fall, rebuilt when the water changes.
  let spray: Emitter[] = [];
  let sprayDirty = true;
  let sinceCheck = 0;
  const rebuildSpray = (): void => {
    for (const e of spray) render.particles.removeEmitter(e);
    spray = [];
    if (world.size === 0) return;
    forEachFall(world, 0, 0, world.size, world.size, (x, y, dir, _top, bottom) => {
      if (spray.length >= 80) return;
      const ex = dir === 1 ? x + 1.05 : dir === 3 ? x - 0.05 : x + 0.5;
      const ez = dir === 2 ? y + 1.05 : dir === 0 ? y - 0.05 : y + 0.5;
      spray.push(render.particles.addEmitter({ x: ex, y: bottom + 0.05, z: ez, kind: 'spray', rate: 4, radius: 0.35 }));
    });
  };
  world.onReset(() => {
    // The renderer drops every emitter on a reset; forget ours and rebuild.
    spray = [];
    sprayDirty = true;
  });
  world.onLayer((id) => {
    if (id === 'water' || id === 'waterLevel') sprayDirty = true;
  });
  render.onFrame((dt) => {
    sinceCheck += dt;
    if (!sprayDirty || sinceCheck < 0.5) return;
    sinceCheck = 0;
    sprayDirty = false;
    rebuildSpray();
  });
}
