/**
 * Procedural low-poly zone buildings (SPEC 11.4): per class, stage, shape variant, wealth tier
 * and era, plus construction sites and an abandoned look. Model space: footprint centred on
 * the origin, ground at Y = 0, one unit per tile.
 */
import { GeoBuilder, MATERIAL, NATURE, ZONES, mixColor, shade, type MeshAsset, type V3 } from '@core/render';
import type { Structure } from '@core/grid';
import { S_ABANDONED, S_CONSTRUCTING } from '@core/grid';
import { MAX_STAGE, STAGE_FOOTPRINT, classOfKey, unpackVariant } from '../config';
import { specSeed, styleOf, type BuildingSpec, type Style } from './palette';
import {
  FLOOR,
  GROUND,
  antenna,
  awning,
  block,
  chimney,
  crane,
  debris,
  lot,
  parapet,
  pipeRun,
  pitchedRoof,
  pool,
  roofGarden,
  roofUnits,
  sawtooth,
  sign,
  smokestack,
  solar,
  tank,
  tree,
  waterTank,
} from './parts';

/** Maps a zone building to its model spec, or null for other structures. */
export function specOf(s: Structure): BuildingSpec | null {
  const cls = classOfKey(s.key);
  if (!cls) return null;
  const v = unpackVariant(s.variant);
  const mode = s.state & S_CONSTRUCTING ? 'build' : s.state & S_ABANDONED ? 'aband' : 'ok';
  return {
    cls,
    stage: Math.max(1, Math.min(MAX_STAGE, s.level || 1)),
    size: Math.max(1, Math.min(3, s.w)),
    shape: v.shape,
    tier: v.tier,
    era: v.era,
    mode,
  };
}

/** Geometry key: equal keys share one instanced mesh. */
export function modelKey(s: BuildingSpec): string {
  if (s.mode === 'build') return `zb:${s.cls}${s.stage}:${s.size}:build`;
  return `zb:${s.cls}${s.stage}:${s.size}:${s.shape}:${s.tier}:${s.era}:${s.mode}`;
}

/** Looks up a crafted model by name; null means "build the procedural model". */
export type AssetLookup = (name: string) => MeshAsset | null;
/** Builds the shared crafted construction site (core `buildSite`); false = not available. */
export type SiteBuilder = (g: GeoBuilder, w: number, d: number, height: number, seed: number) => boolean;

/** Name of the crafted model of one building: class, stage, shape and era change the mesh. */
export function assetName(cls: string, stage: number, shape: number, era: number): string {
  return `zoning/${cls}${stage}_${shape & 3}_${Math.max(0, Math.min(2, era))}`;
}

/** Name of the lot dressing of a building: class, tiles the building spans (1..3) and wealth tier. */
export function lotName(cls: string, span: number, tier: number): string {
  return `zoning/lot_${cls}_${Math.max(1, Math.min(3, span))}_${Math.max(0, Math.min(2, tier))}`;
}

/** The slot colours a crafted zone building is painted with: the fields of its style. */
export function styleSlots(st: Style): Record<string, number> {
  return { wall: st.wall, wall2: st.wall2, roof: st.roof, flat: st.flat, trim: st.trim, accent: st.accent, win: st.win, glow: st.glow, lot: st.lot, sign: st.sign };
}

/** The abandoned look of palette roles (frames, steps, rooftop kit): grimed like the walls. */
function grimed(hex: number): number {
  return shade(mixColor(hex, ZONES.grime, 0.55), 0.7);
}

/** The crafted asset assembly of a building, set by buildModel for the duration of one build. */
let lookup: AssetLookup | null = null;

/**
 * Builds the model; chimney tops (model space) are appended to `tops` when given. With `assets`
 * every building whose crafted model is available is drawn from it, the others procedurally.
 */
export function buildModel(g: GeoBuilder, spec: BuildingSpec, tops: V3[] | null = null, assets: AssetLookup | null = null, site: SiteBuilder | null = null): void {
  if (spec.mode === 'build' && site?.(g, spec.size, spec.size, STAGE_HEIGHT[spec.stage] ?? 0.4, specSeed(spec))) return;
  lookup = assets;
  try {
    assemble(g, spec, tops);
  } finally {
    lookup = null;
  }
}

function assemble(g: GeoBuilder, spec: BuildingSpec, tops: V3[] | null): void {
  if (spec.mode === 'build') {
    construction(g, spec);
    return;
  }
  const st = styleOf(spec);
  lot(g, spec.size, st.lot);
  const fp = STAGE_FOOTPRINT[spec.stage] ?? 1;
  const size = spec.size;
  if (fp >= size) {
    single(g, st, spec, spec.stage, spec.shape, 0, 0, size, tops);
  } else if (fp === 1) {
    // A decayed building on a large lot: one small building per tile.
    for (let ty = 0; ty < size; ty++) {
      for (let tx = 0; tx < size; tx++) {
        const ox = -size / 2 + tx + 0.5;
        const oz = -size / 2 + ty + 0.5;
        single(g, st, spec, spec.stage, (spec.shape + tx + ty * 2) & 3, ox, oz, 1, tops);
      }
    }
  } else {
    // A 2x2 stage on a 3x3 lot: the block in one corner, small buildings around it.
    single(g, st, spec, spec.stage, spec.shape, -0.5, -0.5, 2, tops);
    const small = Math.min(2, spec.stage);
    const cells: Array<[number, number]> = [
      [2, 0],
      [2, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ];
    cells.forEach(([tx, ty], k) => single(g, st, spec, small, (spec.shape + k) & 3, -1.5 + tx + 0.5, -1.5 + ty + 0.5, 1, tops));
  }
  if (st.aband) debris(g, size, st.seed);
}

/** Model-space chimney tops of a spec (industrial smoke). */
export function chimneyTops(spec: BuildingSpec, assets: AssetLookup | null = null): V3[] {
  const tops: V3[] = [];
  if (spec.cls !== 'i' || spec.mode !== 'ok') return tops;
  buildModel(new GeoBuilder(), spec, tops, assets);
  return tops;
}

/** Stage whose model fills a block of `span` tiles for a building of `stage`. */
function modelStage(stage: number, span: number): number {
  if (span === 1) return stage <= 1 ? 1 : 2;
  if (span === 2) return stage <= 3 ? 3 : 4;
  return 5;
}

/** Draws one building from its crafted asset. Returns false when there is none (yet). */
function crafted(g: GeoBuilder, st: Style, spec: BuildingSpec, stage: number, shape: number, ox: number, oz: number, span: number, tops: V3[] | null): boolean {
  const asset = lookup?.(assetName(spec.cls, modelStage(stage, span), shape, st.era));
  if (!asset) return false;
  g.asset(asset, {
    at: [ox, GROUND, oz],
    slots: styleSlots(st),
    lit: st.lit,
    seed: st.seed + shape * 7 + Math.round((ox + oz * 3) * 10),
    on: !st.aband,
    recolor: st.aband ? grimed : undefined,
  });
  if (tops) for (const [x, y, z] of asset.anchors['smoke'] ?? []) tops.push([ox + x, GROUND + y, oz + z]);
  // The lot dressing (garden, forecourt or yard by wealth tier) is its own model beside the
  // building; abandoned lots stay bare apart from the procedural debris.
  if (!st.aband) {
    const dressing = lookup?.(lotName(spec.cls, span, st.tier));
    if (dressing) g.asset(dressing, { at: [ox, GROUND, oz], slots: styleSlots(st), seed: st.seed });
    else if (spec.cls === 'r' && span === 1 && stage <= 1) houseGarden(g, st, ox, oz);
  }
  return true;
}

function single(
  g: GeoBuilder,
  st: Style,
  spec: BuildingSpec,
  stage: number,
  shape: number,
  ox: number,
  oz: number,
  span: number,
  tops: V3[] | null,
): void {
  const cls = spec.cls;
  if (crafted(g, st, spec, stage, shape, ox, oz, span, tops)) return;
  if (span === 1) {
    if (cls === 'r') (stage <= 1 ? house : townhouse)(g, st, ox, oz, shape);
    else if (cls === 'c') (stage <= 1 ? shop : shopRow)(g, st, ox, oz, shape);
    else (stage <= 1 ? shed : smallFactory)(g, st, ox, oz, shape, tops);
    return;
  }
  if (span === 2) {
    if (cls === 'r') (stage <= 3 ? apartments : midrise)(g, st, ox, oz, shape);
    else if (cls === 'c') (stage <= 3 ? offices : officeTower)(g, st, ox, oz, shape);
    else (stage <= 3 ? factory : plant)(g, st, ox, oz, shape, tops);
    return;
  }
  if (cls === 'r') highrise(g, st, shape);
  else if (cls === 'c') skyscraper(g, st, shape);
  else complex(g, st, shape, tops);
}

// ===================================================================== residential

function house(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number): void {
  const s = st.tier === 0 ? 0.9 : st.tier === 2 ? 1.08 : 1;
  const y = GROUND;
  switch (shape) {
    case 0: {
      const w = 0.5 * s;
      const d = 0.38 * s;
      block(g, st, ox, oz - 0.04, w, d, y, 0.26, { rows: 1, cols: 2 });
      pitchedRoof(g, st, ox, y + 0.26, oz - 0.04, w, d, 'x');
      if (st.era === 0) chimney(g, ox + w * 0.3, y + 0.26, oz - 0.08, 0.24, st.trim);
      break;
    }
    case 1: {
      block(g, st, ox - 0.06, oz - 0.1, 0.5 * s, 0.28 * s, y, 0.27, { rows: 1, cols: 2 });
      pitchedRoof(g, st, ox - 0.06, y + 0.27, oz - 0.1, 0.5 * s, 0.28 * s, 'x');
      block(g, st, ox + 0.12, oz + 0.12, 0.24 * s, 0.26 * s, y, 0.25, { rows: 1, cols: 1, wall: st.wall2 });
      pitchedRoof(g, st, ox + 0.12, y + 0.25, oz + 0.12, 0.24 * s, 0.26 * s, 'z');
      break;
    }
    case 2: {
      const w = 0.46 * s;
      block(g, st, ox, oz - 0.02, w, w, y, 0.27, { rows: 1, cols: 2 });
      if (st.era === 2) {
        parapet(g, ox, y + 0.27, oz - 0.02, w, w, st.flat);
        g.boxC(ox - w * 0.2, y + 0.27, oz - 0.02, w * 0.5, 0.14, w * 0.6, st.wall2, { top: st.flat });
      } else g.pyramid(ox, y + 0.27, oz - 0.02, w + 0.07, st.era === 0 ? 0.22 : 0.14, w + 0.07, st.roof);
      break;
    }
    default: {
      block(g, st, ox - 0.13, oz - 0.02, 0.24 * s, 0.42 * s, y, 0.3, { rows: 1, cols: 1 });
      block(g, st, ox + 0.13, oz - 0.02, 0.24 * s, 0.42 * s, y, 0.3, { rows: 1, cols: 1, wall: st.wall2, seed: 3 });
      pitchedRoof(g, st, ox - 0.13, y + 0.3, oz - 0.02, 0.24 * s, 0.42 * s, 'z');
      pitchedRoof(g, st, ox + 0.13, y + 0.3, oz - 0.02, 0.24 * s, 0.42 * s, 'z');
    }
  }
  g.box(ox - 0.035, y, oz + 0.15 * s, 0.07, 0.13, 0.012, st.trim);
  houseGarden(g, st, ox, oz);
}

/** The garden of a house by wealth tier: trees, a pool or a hedge. */
function houseGarden(g: GeoBuilder, st: Style, ox: number, oz: number): void {
  if (st.aband) return;
  if (st.tier === 2) {
    tree(g, ox - 0.33, oz + 0.3, 1);
    if (st.era >= 1) pool(g, ox + 0.22, oz + 0.33, 0.2, 0.12);
    else tree(g, ox + 0.32, oz + 0.32, 0.8);
  } else if (st.tier === 1) {
    g.boxC(ox, GROUND, oz + 0.42, 0.8, 0.05, 0.05, NATURE.hedge);
  }
}

function townhouse(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      for (let k = 0; k < 3; k++) {
        const x = ox - 0.27 + k * 0.27;
        block(g, st, x, oz, 0.26, 0.5, y, 0.46, { rows: 2, cols: 1, wall: k === 1 ? st.wall2 : st.wall, seed: k });
        pitchedRoof(g, st, x, y + 0.46, oz, 0.26, 0.5, 'z');
      }
      break;
    }
    case 1: {
      for (let k = 0; k < 2; k++) {
        const x = ox - 0.19 + k * 0.38;
        block(g, st, x, oz, 0.36, 0.5, y, 0.58, { rows: 3, cols: 2, wall: k ? st.wall2 : st.wall, seed: k });
        pitchedRoof(g, st, x, y + 0.58, oz, 0.36, 0.5, 'z');
        if (st.era < 2) g.boxC(x, y + 0.58, oz + 0.12, 0.12, 0.1, 0.1, st.wall, { top: st.roof });
      }
      break;
    }
    case 2: {
      block(g, st, ox, oz, 0.72, 0.62, y, 0.62, { rows: 3, cols: 3 });
      parapet(g, ox, y + 0.62, oz, 0.72, 0.62, st.flat);
      if (st.tier >= 1 && !st.aband) {
        for (let f = 1; f < 3; f++) g.box(ox - 0.3, y + f * 0.2, oz + 0.31, 0.6, 0.025, 0.07, st.trim);
      }
      if (st.era === 2 && !st.aband) roofGarden(g, ox, y + 0.62, oz, 0.5, 0.4, st.seed);
      else if (st.era === 0) waterTank(g, ox + 0.2, y + 0.62, oz - 0.15);
      break;
    }
    default: {
      block(g, st, ox, oz - 0.04, 0.74, 0.5, y, 0.44, { rows: 2, cols: 3 });
      if (st.era === 2) parapet(g, ox, y + 0.44, oz - 0.04, 0.74, 0.5, st.flat);
      else g.pyramid(ox, y + 0.44, oz - 0.04, 0.8, st.era === 0 ? 0.24 : 0.15, 0.56, st.roof);
      g.box(ox - 0.2, y, oz + 0.21, 0.4, 0.14, 0.12, st.trim, { top: st.roof });
    }
  }
  if (st.tier === 2 && !st.aband) tree(g, ox + 0.36, oz + 0.36, 0.7);
}

function apartments(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      block(g, st, ox, oz - 0.1, 1.6, 0.72, y, 0.85, { cols: 7 });
      if (st.era === 0) g.gable(ox, y + 0.85, oz - 0.1, 1.66, 0.24, 0.78, st.roof, 'x');
      else {
        parapet(g, ox, y + 0.85, oz - 0.1, 1.6, 0.72, st.flat);
        roofUnits(g, ox, y + 0.85, oz - 0.1, 1.6, 0.72, st.seed);
      }
      if (!st.aband) {
        tree(g, ox - 0.6, oz + 0.6, 1.1);
        tree(g, ox + 0.6, oz + 0.62, 1);
      }
      break;
    }
    case 1: {
      block(g, st, ox, oz - 0.55, 1.6, 0.46, y, 0.72, { cols: 7 });
      block(g, st, ox - 0.57, oz + 0.2, 0.46, 1.04, y, 0.72, { cols: 4, seed: 2 });
      block(g, st, ox + 0.57, oz + 0.2, 0.46, 1.04, y, 0.72, { cols: 4, seed: 4 });
      g.boxC(ox, GROUND, oz + 0.2, 0.62, 0.015, 0.9, st.aband ? ZONES.abandHedge : NATURE.lawn);
      if (st.era === 0) {
        g.gable(ox, y + 0.72, oz - 0.55, 1.66, 0.2, 0.5, st.roof, 'x');
        g.gable(ox - 0.57, y + 0.72, oz + 0.2, 0.5, 0.2, 1.08, st.roof, 'z');
        g.gable(ox + 0.57, y + 0.72, oz + 0.2, 0.5, 0.2, 1.08, st.roof, 'z');
      } else if (!st.aband) tree(g, ox, oz + 0.25, 1.2);
      break;
    }
    case 2: {
      block(g, st, ox, oz - 0.45, 1.6, 0.5, y, 0.8, { cols: 7 });
      block(g, st, ox, oz + 0.45, 1.6, 0.5, y, 0.64, { cols: 7, wall: st.wall2, seed: 5 });
      parapet(g, ox, y + 0.8, oz - 0.45, 1.6, 0.5, st.flat);
      parapet(g, ox, y + 0.64, oz + 0.45, 1.6, 0.5, st.flat);
      if (st.era === 2 && !st.aband) solar(g, ox, y + 0.8, oz - 0.45, 1.4, 0.4);
      else waterTank(g, ox + 0.5, y + 0.8, oz - 0.45);
      break;
    }
    default: {
      block(g, st, ox, oz, 1.5, 1.5, y, 0.52, { cols: 6 });
      block(g, st, ox - 0.1, oz - 0.1, 1.0, 1.0, y + 0.52, 0.46, { cols: 4, wall: st.wall2, seed: 7 });
      if (!st.aband) roofGarden(g, ox + 0.45, y + 0.52, oz + 0.45, 0.5, 0.5, st.seed);
      parapet(g, ox - 0.1, y + 0.98, oz - 0.1, 1.0, 1.0, st.flat);
    }
  }
}

function midrise(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      block(g, st, ox, oz, 1.3, 0.8, y, 2.2, { cols: 6 });
      g.boxC(ox + 0.3, y + 2.2, oz, 0.4, 0.18, 0.4, st.trim, { top: st.flat });
      antenna(g, ox - 0.4, y + 2.2, oz, 0.35);
      break;
    }
    case 1: {
      g.boxC(ox, y, oz, 1.7, 0.26, 1.7, st.wall2, { top: st.flat });
      block(g, st, ox - 0.42, oz - 0.42, 0.64, 0.64, y + 0.26, 1.8, { cols: 3 });
      block(g, st, ox + 0.42, oz + 0.42, 0.64, 0.64, y + 0.26, 1.5, { cols: 3, seed: 9 });
      if (!st.aband) roofGarden(g, ox + 0.42, y + 0.26, oz - 0.42, 0.6, 0.6, st.seed);
      break;
    }
    case 2: {
      block(g, st, ox, oz, 1.7, 1.7, y, 0.32, { rows: 1, cols: 6, wall: st.wall2 });
      block(g, st, ox, oz, 1.0, 1.0, y + 0.32, 2.3, { cols: 4 });
      parapet(g, ox, y + 2.62, oz, 1.0, 1.0, st.flat);
      if (st.era === 0) waterTank(g, ox, y + 2.62, oz);
      else roofUnits(g, ox, y + 2.62, oz, 1, 1, st.seed);
      break;
    }
    default: {
      block(g, st, ox, oz, 1.5, 0.56, y, 2.0, { cols: 6 });
      block(g, st, ox, oz, 0.56, 1.5, y, 2.0, { cols: 6, seed: 3 });
      g.boxC(ox, y + 2.0, oz, 0.5, 0.22, 0.5, st.trim, { top: st.flat });
      if (st.era === 2 && !st.aband) roofGarden(g, ox + 0.5, y + 2.0, oz, 0.4, 0.4, st.seed);
    }
  }
}

function highrise(g: GeoBuilder, st: Style, shape: number): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      block(g, st, 0, 0, 2.2, 2.2, y, 1.6, { cols: 8 });
      block(g, st, 0, 0, 1.7, 1.7, y + 1.6, 1.6, { cols: 6, seed: 2 });
      block(g, st, 0, 0, 1.2, 1.2, y + 3.2, 1.4, { cols: 5, seed: 4 });
      antenna(g, 0, y + 4.6, 0, 0.6);
      break;
    }
    case 1: {
      g.boxC(0, y, 0, 2.4, 0.35, 2.4, st.wall2, { top: st.flat });
      const h = 4.2;
      g.cylinder(0, y + 0.35, 0, 0.95, h, st.wall, { segments: 10, cap: st.flat });
      for (let k = 1; k < 12; k++) {
        g.cylinder(0, y + 0.35 + (k * h) / 12, 0, 0.965, 0.07, st.win, { segments: 10, glow: st.glow || undefined });
      }
      if (!st.aband) roofGarden(g, 0, y + 0.35 + h, 0, 0.9, 0.9, st.seed);
      break;
    }
    case 2: {
      g.boxC(0, y, 0, 2.6, 0.3, 2.6, st.wall2, { top: st.flat });
      block(g, st, -0.65, -0.65, 1.0, 1.0, y + 0.3, 4.0, { cols: 4 });
      block(g, st, 0.65, 0.65, 1.0, 1.0, y + 0.3, 3.5, { cols: 4, seed: 6 });
      g.box(-0.2, y + 2.6, -0.2, 0.5, 0.18, 0.5, st.trim);
      parapet(g, -0.65, y + 4.3, -0.65, 1.0, 1.0, st.flat);
      parapet(g, 0.65, y + 3.8, 0.65, 1.0, 1.0, st.flat);
      break;
    }
    default: {
      block(g, st, 0, -0.85, 2.4, 0.55, y, 2.4, { cols: 9 });
      block(g, st, 0, 0, 2.4, 0.6, y, 3.4, { cols: 9, wall: st.wall2, seed: 3 });
      block(g, st, 0, 0.85, 2.4, 0.55, y, 2.0, { cols: 9, seed: 5 });
      if (!st.aband) {
        roofGarden(g, 0, y + 2.4, -0.85, 2.2, 0.45, st.seed);
        roofGarden(g, 0, y + 2.0, 0.85, 2.2, 0.45, st.seed + 1);
      }
      antenna(g, 0.8, y + 3.4, 0, 0.4);
    }
  }
}

// ===================================================================== commercial

function shop(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number): void {
  const y = GROUND;
  const awnB = mixColor(st.accent, MATERIAL.white, 0.75);
  switch (shape) {
    case 0: {
      block(g, st, ox, oz - 0.06, 0.7, 0.55, y, 0.34, { rows: 1, cols: 3 });
      parapet(g, ox, y + 0.34, oz - 0.06, 0.7, 0.55, st.trim);
      awning(g, ox - 0.33, ox + 0.33, oz + 0.215, y + 0.2, 0.12, st.accent, awnB);
      sign(g, ox, y + 0.24, oz + 0.215, 0.4, 0.07, shade(st.sign || st.accent, 0.8), st.sign);
      break;
    }
    case 1: {
      block(g, st, ox, oz - 0.05, 0.6, 0.4, y, 0.26, { rows: 1, cols: 4, wall: ZONES.commercial.render });
      g.cylinder(ox - 0.3, y, oz - 0.05, 0.2, 0.26, ZONES.commercial.render, { segments: 8 });
      g.cylinder(ox + 0.3, y, oz - 0.05, 0.2, 0.26, ZONES.commercial.render, { segments: 8 });
      g.box(ox - 0.2, y + 0.26, oz - 0.06, 0.4, 0.1, 0.03, shade(st.sign || st.accent, 0.8), { glow: st.sign || undefined });
      g.boxC(ox, GROUND, oz + 0.35, 0.7, 0.008, 0.2, MATERIAL.asphaltWorn);
      break;
    }
    case 2: {
      block(g, st, ox - 0.18, oz - 0.06, 0.34, 0.55, y, 0.36, { rows: 1, cols: 2 });
      block(g, st, ox + 0.18, oz - 0.06, 0.34, 0.55, y, 0.3, { rows: 1, cols: 2, wall: st.wall2, seed: 4 });
      awning(g, ox - 0.34, ox - 0.02, oz + 0.215, y + 0.2, 0.11, st.accent, awnB);
      awning(g, ox + 0.02, ox + 0.34, oz + 0.215, y + 0.19, 0.11, ZONES.commercial.awning, ZONES.commercial.awningStripe);
      break;
    }
    default: {
      block(g, st, ox, oz - 0.22, 0.36, 0.3, y, 0.28, { rows: 1, cols: 2 });
      for (const px of [-0.3, 0.3]) g.box(ox + px - 0.02, y, oz + 0.12, 0.04, 0.32, 0.04, MATERIAL.pole);
      g.boxC(ox, y + 0.32, oz + 0.14, 0.72, 0.04, 0.36, st.accent, { glow: st.sign || undefined });
      g.boxC(ox, GROUND, oz + 0.14, 0.72, 0.006, 0.42, MATERIAL.asphalt);
    }
  }
}

function shopRow(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number): void {
  const y = GROUND;
  const awnB = mixColor(st.accent, MATERIAL.white, 0.7);
  switch (shape) {
    case 0: {
      g.boxC(ox, y, oz, 0.82, 0.2, 0.62, shade(st.wall, 0.9), { top: st.flat, glow: st.glow ? ZONES.commercial.floorGlow : undefined });
      block(g, st, ox, oz, 0.82, 0.62, y + 0.2, 0.38, { rows: 2, cols: 4 });
      parapet(g, ox, y + 0.58, oz, 0.82, 0.62, st.trim);
      awning(g, ox - 0.4, ox + 0.4, oz + 0.31, y + 0.2, 0.12, st.accent, awnB);
      break;
    }
    case 1: {
      block(g, st, ox, oz, 0.78, 0.7, y, 0.7, { rows: 3, cols: 4 });
      g.boxC(ox, y + 0.7, oz, 0.84, 0.05, 0.76, st.trim);
      g.boxC(ox, y + 0.75, oz, 0.5, 0.16, 0.04, shade(st.sign || st.accent, 0.8), { glow: st.sign || undefined });
      break;
    }
    case 2: {
      block(g, st, ox, oz, 0.6, 0.6, y, 0.92, { rows: 5, cols: 3 });
      if (st.era === 2) g.boxC(ox, y + 0.92, oz, 0.6, 0.06, 0.6, st.accent);
      else parapet(g, ox, y + 0.92, oz, 0.6, 0.6, st.trim);
      sign(g, ox, y + 0.1, oz + 0.3, 0.3, 0.06, shade(st.sign || st.accent, 0.8), st.sign);
      break;
    }
    default: {
      block(g, st, ox - 0.26, oz, 0.3, 0.7, y, 0.55, { rows: 3, cols: 2 });
      block(g, st, ox + 0.26, oz, 0.3, 0.7, y, 0.55, { rows: 3, cols: 2, wall: st.wall2, seed: 6 });
      g.gable(ox, y + 0.45, oz, 0.22, 0.1, 0.7, MATERIAL.glassSky, 'z');
      g.boxC(ox, y, oz + 0.3, 0.22, 0.012, 0.1, st.accent, { glow: st.sign || undefined });
    }
  }
}

function offices(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      g.boxC(ox, y, oz, 1.45, 0.22, 1.45, shade(st.wall2, 0.9), { top: st.flat });
      block(g, st, ox, oz, 1.4, 1.4, y + 0.22, 1.1, { cols: 6 });
      parapet(g, ox, y + 1.32, oz, 1.4, 1.4, st.trim);
      roofUnits(g, ox, y + 1.32, oz, 1.4, 1.4, st.seed);
      sign(g, ox, y + 0.06, oz + 0.725, 0.6, 0.1, shade(st.sign || st.accent, 0.8), st.sign);
      break;
    }
    case 1: {
      block(g, st, ox, oz - 0.15, 1.7, 1.2, y, 0.5, { rows: 2, cols: 8 });
      g.gable(ox, y + 0.5, oz - 0.15, 1.2, 0.16, 0.3, MATERIAL.glassSky, 'x');
      for (const sx of [-0.55, 0.55]) sign(g, ox + sx, y + 0.3, oz + 0.45, 0.36, 0.1, shade(st.sign || st.accent, 0.8), st.sign);
      g.boxC(ox, GROUND, oz + 0.75, 1.7, 0.006, 0.36, MATERIAL.asphalt);
      break;
    }
    case 2: {
      block(g, st, ox, oz - 0.5, 1.6, 0.6, y, 1.25, { cols: 7 });
      block(g, st, ox + 0.5, oz + 0.3, 0.6, 1.0, y, 1.0, { cols: 4, wall: st.wall2, seed: 4 });
      parapet(g, ox, y + 1.25, oz - 0.5, 1.6, 0.6, st.trim);
      if (!st.aband) tree(g, ox - 0.45, oz + 0.4, 1.2);
      break;
    }
    default: {
      g.boxC(ox, GROUND, oz, 1.8, 0.01, 1.8, MATERIAL.concreteLight);
      block(g, st, ox - 0.2, oz - 0.2, 1.1, 1.1, y, 1.5, { cols: 5 });
      g.boxC(ox - 0.2, y + 1.5, oz - 0.2, 1.15, 0.08, 1.15, st.accent, { glow: st.sign ? st.accent : undefined });
      if (!st.aband) {
        g.cylinder(ox + 0.55, GROUND, oz + 0.55, 0.2, 0.05, MATERIAL.stoneGrey, { segments: 8 });
        g.cylinder(ox + 0.55, GROUND + 0.05, oz + 0.55, 0.15, 0.02, NATURE.poolLight, { segments: 8 });
      }
    }
  }
}

function officeTower(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      block(g, st, ox, oz, 1.15, 1.15, y, 2.9, { cols: 5 });
      g.boxC(ox, y + 2.9, oz, 0.8, 0.3, 0.8, st.accent, { top: st.flat, glow: st.sign ? st.accent : undefined });
      break;
    }
    case 1: {
      g.boxC(ox, y, oz, 1.7, 0.4, 1.7, shade(st.wall2, 0.9), { top: st.flat, glow: st.glow ? ZONES.commercial.floorGlow : undefined });
      block(g, st, ox, oz, 0.95, 0.95, y + 0.4, 2.6, { cols: 4 });
      antenna(g, ox, y + 3.0, oz, 0.5);
      break;
    }
    case 2: {
      block(g, st, ox - 0.4, oz - 0.3, 0.62, 0.62, y, 2.7, { cols: 3 });
      block(g, st, ox + 0.4, oz + 0.3, 0.62, 0.62, y, 2.3, { cols: 3, wall: st.wall2, seed: 8 });
      g.pyramid(ox - 0.4, y + 2.7, oz - 0.3, 0.62, 0.3, 0.62, st.accent);
      break;
    }
    default: {
      block(g, st, ox, oz, 1.45, 1.45, y, 1.4, { cols: 6 });
      block(g, st, ox, oz, 1.0, 1.0, y + 1.4, 1.0, { cols: 4, seed: 3 });
      block(g, st, ox, oz, 0.6, 0.6, y + 2.4, 0.8, { cols: 3, seed: 5 });
      antenna(g, ox, y + 3.2, oz, 0.3);
    }
  }
}

function skyscraper(g: GeoBuilder, st: Style, shape: number): void {
  const y = GROUND;
  const crownGlow = st.sign ? st.accent : 0;
  switch (shape) {
    case 0: {
      g.boxC(0, y, 0, 2.4, 0.4, 2.4, shade(st.wall2, 0.9), { top: st.flat });
      block(g, st, 0, 0, 1.7, 1.7, y + 0.4, 4.6, { cols: 7 });
      g.boxC(0, y + 5.0, 0, 1.2, 0.6, 1.2, st.accent, { top: st.flat, glow: crownGlow || undefined });
      antenna(g, 0, y + 5.6, 0, 0.9);
      break;
    }
    case 1: {
      g.boxC(0, y, 0, 2.6, 0.35, 2.6, shade(st.wall2, 0.9), { top: st.flat });
      const h = 5.2;
      g.cylinder(0, y + 0.35, 0, 1.0, h, st.wall, { segments: 12, cap: st.flat });
      for (let k = 1; k < 16; k++) {
        g.cylinder(0, y + 0.35 + (k * h) / 16, 0, 1.015, 0.06, st.win, { segments: 12, glow: st.glow || undefined });
      }
      g.cylinder(0, y + 0.35 + h, 0, 0.7, 0.3, st.accent, { segments: 12, glow: crownGlow || undefined });
      break;
    }
    case 2: {
      block(g, st, -0.6, -0.6, 1.1, 1.1, y, 4.8, { cols: 5 });
      block(g, st, 0.6, 0.6, 1.1, 1.1, y, 4.2, { cols: 5, wall: st.wall2, seed: 7 });
      g.box(-0.25, y + 3.1, -0.25, 0.5, 0.22, 0.5, st.accent, { glow: crownGlow || undefined });
      g.pyramid(-0.6, y + 4.8, -0.6, 1.1, 0.5, 1.1, st.accent);
      g.pyramid(0.6, y + 4.2, 0.6, 1.1, 0.5, 1.1, st.accent);
      break;
    }
    default: {
      block(g, st, 0, 0, 2.4, 2.4, y, 1.2, { cols: 9 });
      block(g, st, 0, 0, 1.9, 1.9, y + 1.2, 1.4, { cols: 7, seed: 2 });
      block(g, st, 0, 0, 1.4, 1.4, y + 2.6, 1.6, { cols: 5, seed: 4 });
      block(g, st, 0, 0, 0.9, 0.9, y + 4.2, 1.0, { cols: 4, seed: 6 });
      g.pyramid(0, y + 5.2, 0, 0.9, 0.8, 0.9, st.accent);
      antenna(g, 0, y + 6.0, 0, 0.5);
    }
  }
}

// ===================================================================== industrial

function shed(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number, _tops: V3[] | null): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      block(g, st, ox, oz - 0.05, 0.7, 0.5, y, 0.3, { rows: 1, cols: 3 });
      g.gable(ox, y + 0.3, oz - 0.05, 0.76, 0.14, 0.56, st.roof, 'x');
      g.box(ox - 0.12, y, oz + 0.2, 0.24, 0.2, 0.012, st.accent);
      break;
    }
    case 1: {
      block(g, st, ox, oz, 0.76, 0.6, y, 0.26, { rows: 1, cols: 3 });
      sawtooth(g, ox - 0.38, ox + 0.38, oz - 0.3, oz + 0.3, y + 0.26, 3, st.roof, ZONES.industrial.skylight, st.glow ? ZONES.industrial.skylightGlow : 0);
      break;
    }
    case 2: {
      block(g, st, ox - 0.18, oz - 0.18, 0.4, 0.4, y, 0.26, { rows: 1, cols: 2 });
      g.gable(ox - 0.18, y + 0.26, oz - 0.18, 0.44, 0.1, 0.44, st.roof, 'z');
      const crates = [st.accent, ZONES.industrial.crate, ZONES.industrial.crateBlue, st.accent];
      crates.forEach((c, k) => g.boxC(ox + 0.12 + (k % 2) * 0.16, GROUND, oz + 0.1 + (k >> 1) * 0.18, 0.13, 0.12 + (k % 3) * 0.04, 0.13, c));
      g.box(ox - 0.45, GROUND, oz + 0.43, 0.9, 0.08, 0.015, ZONES.industrial.rail);
      break;
    }
    default: {
      block(g, st, ox, oz - 0.1, 0.8, 0.52, y, 0.34, { rows: 1, cols: 3 });
      parapet(g, ox, y + 0.34, oz - 0.1, 0.8, 0.52, st.roof);
      g.box(ox - 0.3, y, oz + 0.16, 0.6, 0.08, 0.1, shade(st.wall, 0.8));
      g.box(ox + 0.05, GROUND, oz + 0.3, 0.32, 0.14, 0.12, ZONES.industrial.trailer);
      g.box(ox - 0.1, GROUND, oz + 0.3, 0.13, 0.12, 0.12, st.accent);
    }
  }
}

function smallFactory(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number, tops: V3[] | null): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      block(g, st, ox - 0.05, oz, 0.7, 0.6, y, 0.4, { rows: 2, cols: 4 });
      g.gable(ox - 0.05, y + 0.4, oz, 0.76, 0.16, 0.66, st.roof, 'x');
      smokestack(g, tops, ox + 0.36, oz - 0.32, 0.06, 0.95, ZONES.industrial.stack);
      break;
    }
    case 1: {
      block(g, st, ox - 0.15, oz, 0.5, 0.62, y, 0.4, { rows: 2, cols: 3 });
      parapet(g, ox - 0.15, y + 0.4, oz, 0.5, 0.62, st.roof);
      tank(g, ox + 0.27, oz - 0.1, 0.16, 0.7, ZONES.industrial.tankWarm);
      g.box(ox + 0.1, y + 0.38, oz - 0.13, 0.17, 0.05, 0.05, st.accent);
      break;
    }
    case 2: {
      block(g, st, ox, oz - 0.18, 0.72, 0.4, y, 0.36, { rows: 1, cols: 4 });
      parapet(g, ox, y + 0.36, oz - 0.18, 0.72, 0.4, st.roof);
      tank(g, ox - 0.18, oz + 0.24, 0.13, 0.26, st.accent);
      tank(g, ox + 0.18, oz + 0.24, 0.13, 0.26, st.accent);
      smokestack(g, tops, ox + 0.28, oz - 0.3, 0.045, 0.7, ZONES.industrial.stackGrey, y + 0.36);
      break;
    }
    default: {
      block(g, st, ox, oz + 0.02, 0.76, 0.56, y, 0.32, { rows: 1, cols: 4 });
      sawtooth(g, ox - 0.38, ox + 0.38, oz - 0.26, oz + 0.3, y + 0.32, 3, st.roof, ZONES.industrial.skylight, st.glow ? ZONES.industrial.skylightGlow : 0);
      smokestack(g, tops, ox - 0.32, oz - 0.36, 0.055, 0.85, ZONES.industrial.stackRust);
    }
  }
}

function factory(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number, tops: V3[] | null): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      block(g, st, ox, oz + 0.1, 1.6, 1.2, y, 0.55, { rows: 2, cols: 7 });
      sawtooth(g, ox - 0.8, ox + 0.8, oz - 0.5, oz + 0.7, y + 0.55, 5, st.roof, ZONES.industrial.skylight, st.glow ? ZONES.industrial.skylightGlow : 0);
      smokestack(g, tops, ox - 0.55, oz - 0.7, 0.09, 1.4, ZONES.industrial.stack);
      smokestack(g, tops, ox - 0.25, oz - 0.7, 0.09, 1.25, ZONES.industrial.stack);
      break;
    }
    case 1: {
      const c = st.aband ? ZONES.abandWall : ZONES.industrial.tank;
      tank(g, ox - 0.42, oz - 0.42, 0.3, 0.5, c);
      tank(g, ox + 0.42, oz - 0.42, 0.3, 0.5, c);
      tank(g, ox - 0.42, oz + 0.3, 0.3, 0.5, st.accent);
      block(g, st, ox + 0.45, oz + 0.4, 0.6, 0.5, y, 0.36, { rows: 2, cols: 3 });
      pipeRun(g, ox - 0.42, ox + 0.42, oz - 0.05, 0.4, MATERIAL.steel);
      smokestack(g, tops, ox + 0.75, oz + 0.05, 0.06, 1.0, ZONES.industrial.stackGrey);
      break;
    }
    case 2: {
      for (let k = 0; k < 3; k++) tank(g, ox - 0.5 + k * 0.48, oz - 0.45, 0.22, 1.2, k === 1 ? st.accent : ZONES.industrial.tankWarm);
      block(g, st, ox + 0.1, oz + 0.4, 1.4, 0.7, y, 0.5, { rows: 2, cols: 6 });
      g.gable(ox + 0.1, y + 0.5, oz + 0.4, 1.46, 0.16, 0.76, st.roof, 'x');
      g.quad([ox + 0.48, y + 1.3, oz - 0.47], [ox + 0.4, y + 1.3, oz - 0.47], [ox + 0.4, y + 0.5, oz + 0.1], [ox + 0.48, y + 0.5, oz + 0.1], ZONES.industrial.conveyor);
      break;
    }
    default: {
      block(g, st, ox - 0.1, oz + 0.15, 1.5, 0.9, y, 0.7, { rows: 2, cols: 6 });
      g.gable(ox - 0.1, y + 0.7, oz + 0.15, 1.56, 0.26, 0.96, st.roof, 'x');
      smokestack(g, tops, ox + 0.6, oz - 0.6, 0.12, 1.6, ZONES.industrial.stackDark);
      g.pyramid(ox - 0.55, GROUND, oz - 0.6, 0.6, 0.3, 0.5, MATERIAL.soot);
    }
  }
}

function plant(g: GeoBuilder, st: Style, ox: number, oz: number, shape: number, tops: V3[] | null): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      g.cylinder(ox - 0.35, y, oz - 0.35, 0.55, 1.3, st.aband ? ZONES.industrial.siloAband : ZONES.industrial.silo, { segments: 10, rTop: 0.38 });
      block(g, st, ox + 0.4, oz + 0.35, 0.9, 0.9, y, 0.6, { rows: 2, cols: 4 });
      parapet(g, ox + 0.4, y + 0.6, oz + 0.35, 0.9, 0.9, st.roof);
      smokestack(g, tops, ox + 0.7, oz - 0.6, 0.08, 1.8, ZONES.industrial.stack);
      break;
    }
    case 1: {
      for (let k = 0; k < 3; k++) g.cylinder(ox - 0.55 + k * 0.3, y, oz - 0.45, 0.1, 1.6 - k * 0.2, MATERIAL.steelPale, { segments: 6 });
      tank(g, ox + 0.45, oz - 0.4, 0.28, 0.45, st.accent);
      tank(g, ox + 0.45, oz + 0.35, 0.28, 0.45, ZONES.industrial.tank);
      block(g, st, ox - 0.4, oz + 0.45, 0.8, 0.5, y, 0.35, { rows: 1, cols: 4 });
      pipeRun(g, ox - 0.55, ox + 0.45, oz - 0.05, 0.55, MATERIAL.steel);
      smokestack(g, tops, ox - 0.05, oz - 0.75, 0.05, 2.0, ZONES.industrial.stackRed);
      break;
    }
    case 2: {
      block(g, st, ox, oz + 0.15, 1.7, 1.3, y, 0.9, { rows: 3, cols: 7 });
      sawtooth(g, ox - 0.85, ox + 0.85, oz - 0.5, oz + 0.8, y + 0.9, 5, st.roof, ZONES.industrial.skylight, st.glow ? ZONES.industrial.skylightGlow : 0);
      for (let k = 0; k < 3; k++) smokestack(g, tops, ox - 0.6 + k * 0.6, oz - 0.75, 0.09, 1.8, ZONES.industrial.stack);
      break;
    }
    default: {
      for (let k = 0; k < 4; k++) {
        const x = ox - 0.45 + (k % 2) * 0.9;
        const z = oz - 0.45 + (k >> 1) * 0.6;
        g.cylinder(x, y, z, 0.24, 0.32, k % 2 ? st.accent : ZONES.industrial.tankWhite, { segments: 8 });
        g.cylinder(x, y + 0.32, z, 0.24, 0.2, k % 2 ? st.accent : ZONES.industrial.tankWhite, { segments: 8, rTop: 0.05 });
      }
      pipeRun(g, ox - 0.45, ox + 0.45, oz - 0.15, 0.62, MATERIAL.steel);
      block(g, st, ox, oz + 0.6, 1.4, 0.45, y, 0.4, { rows: 1, cols: 6 });
      smokestack(g, tops, ox + 0.75, oz + 0.1, 0.06, 1.5, ZONES.industrial.stackGrey);
    }
  }
}

function complex(g: GeoBuilder, st: Style, shape: number, tops: V3[] | null): void {
  const y = GROUND;
  switch (shape) {
    case 0: {
      block(g, st, 0, 0.5, 2.5, 1.3, y, 1.0, { rows: 3, cols: 10 });
      sawtooth(g, -1.25, 1.25, -0.15, 1.15, y + 1.0, 6, st.roof, ZONES.industrial.skylight, st.glow ? ZONES.industrial.skylightGlow : 0);
      for (let k = 0; k < 3; k++) smokestack(g, tops, -0.9 + k * 0.9, -0.85, 0.12, 2.4, ZONES.industrial.stack);
      tank(g, 1.05, -0.9, 0.3, 0.5, st.accent);
      break;
    }
    case 1: {
      g.cylinder(-0.6, y, -0.5, 0.45, 2.0, ZONES.industrial.coolingTower, { segments: 10, rTop: 0.32 });
      g.cylinder(-0.6, y + 2.0, -0.5, 0.32, 0.4, MATERIAL.soot, { segments: 10, rTop: 0.12 });
      block(g, st, 0.5, 0.4, 1.6, 1.6, y, 0.9, { rows: 3, cols: 7 });
      g.gable(0.5, y + 0.9, 0.4, 1.66, 0.3, 1.66, st.roof, 'x');
      smokestack(g, tops, 1.1, -1.0, 0.11, 2.6, ZONES.industrial.stack);
      smokestack(g, tops, -0.6, -0.5, 0.12, 0.5, MATERIAL.soot, y + 2.4);
      pipeRun(g, -0.2, 0.5, -0.5, 1.2, MATERIAL.steel);
      break;
    }
    case 2: {
      for (let k = 0; k < 6; k++) g.cylinder(-1.0 + (k % 3) * 0.45, y, -0.8 + Math.floor(k / 3) * 0.5, 0.12, 2.2 - (k % 3) * 0.4, MATERIAL.steelPale, { segments: 6 });
      for (let k = 0; k < 4; k++) tank(g, 0.55 + (k % 2) * 0.6, -0.7 + (k >> 1) * 0.75, 0.27, 0.5, k % 2 ? st.accent : ZONES.industrial.tankWhite);
      block(g, st, -0.4, 0.95, 1.6, 0.6, y, 0.45, { rows: 1, cols: 7 });
      pipeRun(g, -1.0, 1.15, 0.2, 0.7, MATERIAL.steel);
      smokestack(g, tops, -1.2, 1.15, 0.05, 2.8, ZONES.industrial.stackRed);
      break;
    }
    default: {
      g.cylinder(-0.7, y, -0.6, 0.6, 1.6, st.aband ? ZONES.industrial.siloAband : ZONES.industrial.silo, { segments: 10, rTop: 0.42 });
      g.cylinder(0.6, y, -0.6, 0.6, 1.6, st.aband ? ZONES.industrial.siloAband : ZONES.industrial.silo, { segments: 10, rTop: 0.42 });
      block(g, st, 0, 0.75, 2.4, 1.0, y, 0.8, { rows: 2, cols: 9 });
      parapet(g, 0, y + 0.8, 0.75, 2.4, 1.0, st.roof);
      smokestack(g, tops, 1.15, 0.3, 0.1, 2.2, ZONES.industrial.stack);
      smokestack(g, tops, -1.15, 0.3, 0.1, 2.0, ZONES.industrial.stack);
    }
  }
}

// ===================================================================== construction

/** Approximate finished height per stage (for scaffolding). */
const STAGE_HEIGHT = [0, 0.32, 0.6, 0.9, 2.1, 4.0];

function construction(g: GeoBuilder, spec: BuildingSpec): void {
  const size = spec.size;
  lot(g, size, MATERIAL.siteGround);
  const w = size * 0.78;
  const H = STAGE_HEIGHT[spec.stage] ?? 0.4;
  g.boxC(0, GROUND, 0, w, 0.05, w, MATERIAL.siteFill);
  const fh = Math.max(0.18, H * 0.45);
  const post = 0.05;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.boxC((sx * (w - post)) / 2, GROUND + 0.05, (sz * (w - post)) / 2, post, fh, post, MATERIAL.concrete);
    }
  }
  const floors = Math.max(1, Math.round(fh / (FLOOR * 1.5)));
  for (let f = 1; f <= floors; f++) g.boxC(0, GROUND + 0.05 + (fh * f) / floors - 0.03, 0, w, 0.03, w, MATERIAL.concrete);
  g.scaffold(w + 0.08, Math.max(0.3, H * 0.6), w + 0.08);
  if (size >= 2) crane(g, w / 2 - 0.05, -w / 2 + 0.05, H * 0.9 + 0.6, size * 0.9);
  g.boxC(-w / 2 + 0.12, GROUND, w / 2 - 0.1, 0.16, 0.06, 0.1, ZONES.siteHut);
  g.boxC(-w / 2 + 0.12, GROUND + 0.06, w / 2 - 0.1, 0.12, 0.04, 0.08, ZONES.siteHutRoof);
}
