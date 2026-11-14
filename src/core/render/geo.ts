/**
 * GeoBuilder: accumulates flat-shaded, vertex-coloured low-poly geometry. Every
 * procedural model and chunk layer in the game is built with it.
 *
 * Model space for structures: the footprint is centred on the origin in XZ, Y is up
 * and the ground is at Y = 0. One unit is one tile.
 * Colours are sRGB hex numbers. `glow` is the colour a face emits at night.
 *
 * Besides position, normal, colour and glow every vertex carries two baked values:
 *  - `occlusion` (0 = open air .. 1 = fully occluded): baked ambient occlusion. The city
 *    material darkens the vertex colour by `occlusion * uBakedAo`, so the strength can be
 *    tuned per quality preset without rebuilding geometry.
 *  - `surfaceId` (0 = none, otherwise a positive integer): the outline surface the vertex
 *    belongs to. The outline pass draws an edge where neighbouring pixels have different ids.
 *
 * Baked shading (docs/GRAPHICS_PLAN.md 2.1 and 2.2). The part helpers (box, gable, pyramid,
 * cylinder, windows) record what they add; build() resolves the occlusion of every vertex of
 * those parts. Raw tri() / quad() calls keep exactly the occlusion they were given.
 *  - `full` bake (models, built once per key and cached): walls darken where they meet the
 *    ground plane or the top of another part, in inside corners and under overhangs. Every
 *    part is an axis-aligned box for this (roofs and cylinders by their bounds), looked up
 *    through a coarse grid, so the cost stays near linear in the vertex count.
 *  - `local` bake (chunk layers, rebuilt while playing): only the base of each part's walls
 *    darkens, as if it stood on something; no lookups at all.
 * Boxes that stand on something and are taller than SPLIT_MIN_HEIGHT get one extra row of
 * wall quads AO_RADIUS above their base, so the contact gradient stays a band instead of
 * spanning the whole wall. Structure-sized boxes also get a darker roof rim and wall-top band
 * in their vertex colours, and box tops that another part covers completely (a block under its
 * roof) are left out of the built geometry, which pays for most of those extra triangles.
 */
import { BufferAttribute, BufferGeometry, Color } from 'three';
import type { MeshAsset, MeshPrimitive, RoleSpec } from './assets';

const colorCache = new Map<number, [number, number, number]>();
const scratch = new Color();
function linear(hex: number): [number, number, number] {
  let c = colorCache.get(hex);
  if (!c) {
    scratch.setHex(hex);
    c = [scratch.r, scratch.g, scratch.b];
    colorCache.set(hex, c);
  }
  return c;
}

/** Multiplies an sRGB hex colour by a factor (per channel, clamped). */
export function shade(hex: number, f: number): number {
  const r = Math.max(0, Math.min(255, Math.round(((hex >> 16) & 255) * f)));
  const g = Math.max(0, Math.min(255, Math.round(((hex >> 8) & 255) * f)));
  const b = Math.max(0, Math.min(255, Math.round((hex & 255) * f)));
  return (r << 16) | (g << 8) | b;
}
/** Linear blend of two sRGB hex colours. */
export function mixColor(a: number, b: number, t: number): number {
  const r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
  const g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
  const bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
  return (r << 16) | (g << 8) | bl;
}

/** Largest outline surface id; ids wrap around to 1 after it. */
export const MAX_SURFACE_ID = 65535;
let surfaceCounter = 0;
/** Next outline surface id (1..MAX_SURFACE_ID), unique across all builders until it wraps. */
export function nextSurfaceId(): number {
  surfaceCounter = (surfaceCounter % MAX_SURFACE_ID) + 1;
  return surfaceCounter;
}

// ------------------------------------------------------------------ baked shading tunables

/** Reach of baked occlusion in world units: contact bands, corners and overhangs fade out over it. */
const AO_RADIUS = 0.2;
/** The probe point sits this far in front of a face, so a face never occludes against its own plane. */
const AO_EPS = 0.01;
/** Darkening where a wall meets the ground plane (before uBakedAo). */
const AO_GROUND = 0.5;
/** Darkening where a face touches another part: contact, inside corner, overhang. */
const AO_SOLID = 0.45;
/** Darkening at the base of walls in `local` bake mode (chunk layers). */
const AO_LOCAL = 0.35;
/** Parts lower than this get no `local` term (cross arms, rails, kerbs, floating trim). */
const AO_LOCAL_MIN_HEIGHT = 0.08;
/** Occluders thinner than this across the contact direction count proportionally less (posts). */
const AO_OCCLUDER_SIZE = 0.08;
/** How far an occluder must reach in front of a face to count fully (short eaves count less). */
const AO_FRONT_REACH = 0.06;
/** Upper bound of the baked occlusion of one vertex. */
const AO_MAX = 0.75;
/** Occluder weights of roofs and cylinders, which fill only part of their bounding box. */
const AO_ROOF_WEIGHT = 0.7;
const AO_CYLINDER_WEIGHT = 0.8;
/** Parts with two dimensions below this are not recorded as occluders (posts, rods, wires). */
const SOLID_MIN = 0.05;
/** Box walls taller than this that stand on something get a contact band (one extra row). */
const SPLIT_MIN_HEIGHT = 0.3;
/** ... when the box is at least this wide in X and Z. */
const SPLIT_MIN_SIZE = 0.1;
/** Boxes at least this wide (X and Z) and this tall get a roof rim and wall-top band. */
const RIM_MIN_SIZE = 0.15;
const RIM_MIN_HEIGHT = 0.08;
/** Width of the roof rim (at most 18 % of the smaller side) and its colour factor. */
const RIM_WIDTH = 0.035;
const RIM_SHADE = 0.86;
/** Height of the wall-top band (at most 20 % of the wall) and its colour factor. */
const BAND_HEIGHT = 0.03;
const BAND_SHADE = 0.86;
/** Parts thinner than this keep the current outline surface instead of starting one. */
const SURFACE_MIN = 0.05;
/** Lookup grid of the full bake: cell size and the largest number of cells per axis. */
const GRID_CELL = 0.5;
const GRID_MAX_DIM = 128;

/**
 * Floats per recorded solid: x0, y0, z0, x1, y1, z1, occluder weight, cover kind (COVER_*).
 */
const SOL = 8;
/** Cover kinds: which box tops a solid may hide. Roofs are only solid at their base rectangle. */
const COVER_NONE = 0;
const COVER_BOX = 1;
const COVER_BASE = 2;
/** Floats per part: first triangle, end triangle, ao factor, own solid (-1 = none), base Y, height. */
const PART = 6;
/** Floats per box top: first triangle, end triangle, x0, z0, x1, z1, y, own solid. */
const TOP = 8;

/** Contact gradients on faces larger than AO_RADIUS are interpolated over the whole face; this
 * keeps a wide wall from turning half dark because one of its corners is occluded. */
function reach(extent: number): number {
  return extent <= AO_RADIUS ? 1 : Math.sqrt(AO_RADIUS / extent);
}

interface SolidGrid {
  minX: number;
  minZ: number;
  cell: number;
  nx: number;
  nz: number;
  /** Start offset into `items` per cell (length nx * nz + 1). */
  start: Int32Array;
  items: Int32Array;
}

/** Buckets solids into XZ cells, each solid into every cell within AO_RADIUS of it, so a lookup
 * reads a single cell. */
function buildGrid(sol: readonly number[]): SolidGrid {
  const n = sol.length / SOL;
  const margin = AO_RADIUS + AO_EPS;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let o = 0; o < sol.length; o += SOL) {
    minX = Math.min(minX, sol[o]! - margin);
    minZ = Math.min(minZ, sol[o + 2]! - margin);
    maxX = Math.max(maxX, sol[o + 3]! + margin);
    maxZ = Math.max(maxZ, sol[o + 5]! + margin);
  }
  const cell = Math.max(GRID_CELL, (maxX - minX) / GRID_MAX_DIM, (maxZ - minZ) / GRID_MAX_DIM);
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell));
  const nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const start = new Int32Array(nx * nz + 1);
  const range = (o: number): [number, number, number, number] => [
    Math.max(0, Math.floor((sol[o]! - margin - minX) / cell)),
    Math.min(nx - 1, Math.floor((sol[o + 3]! + margin - minX) / cell)),
    Math.max(0, Math.floor((sol[o + 2]! - margin - minZ) / cell)),
    Math.min(nz - 1, Math.floor((sol[o + 5]! + margin - minZ) / cell)),
  ];
  for (let i = 0; i < n; i++) {
    const [ix0, ix1, iz0, iz1] = range(i * SOL);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) start[iz * nx + ix + 1]!++;
  }
  for (let c = 1; c < start.length; c++) start[c]! += start[c - 1]!;
  const items = new Int32Array(start[start.length - 1]!);
  const cursor = start.slice(0, nx * nz);
  for (let i = 0; i < n; i++) {
    const [ix0, ix1, iz0, iz1] = range(i * SOL);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) items[cursor[iz * nx + ix]!++] = i;
  }
  return { minX, minZ, cell, nx, nz, start, items };
}

/** Cell index of a point, or -1 outside the grid. */
function cellOf(grid: SolidGrid, x: number, z: number): number {
  const ix = Math.floor((x - grid.minX) / grid.cell);
  const iz = Math.floor((z - grid.minZ) / grid.cell);
  if (ix < 0 || iz < 0 || ix >= grid.nx || iz >= grid.nz) return -1;
  return iz * grid.nx + ix;
}

/** Copies the items of the kept triangles (three vertices of `itemSize` floats each). */
function compact(src: readonly number[] | Float32Array, itemSize: number, drop: Uint8Array, kept: number): Float32Array {
  const per = itemSize * 3;
  const out = new Float32Array(kept * per);
  let w = 0;
  for (let t = 0; t < drop.length; t++) {
    if (drop[t]) continue;
    const b = t * per;
    for (let k = 0; k < per; k++) out[w++] = src[b + k]!;
  }
  return out;
}

export type V3 = readonly [number, number, number];

/** Colour of a slot the view did not fill in: loud on purpose, so a missing slot is noticed. */
const MISSING_SLOT = 0xff00ff;
const STRAIGHT = [0, 1, 2] as const;
const MIRRORED = [0, 2, 1] as const;

/**
 * GeoBuilder's baked directional look as a factor on the colour of a face: faces differ a little
 * by the side they point to (the values box() uses for its four walls and its top). Crafted
 * assets get the same factor from their face normal, so both kinds of model shade alike.
 */
export function directionShade(nx: number, ny: number, nz: number): number {
  return nx * nx * (nx > 0 ? 0.92 : 0.8) + ny * ny * (ny > 0 ? 1.08 : 0.6) + nz * nz * (nz > 0 ? 1 : 0.86);
}

/** Whether a window with the given random value is lit (stable for a seed). */
export function windowLit(vari: number, seed: number, lit: number): boolean {
  if (lit <= 0) return false;
  const h = Math.imul(vari * 2654435761 + seed * 40503, 2246822519) >>> 0;
  return h / 4294967296 < lit;
}

/**
 * Experiments of docs/BLENDER_ASSETS_PLAN.md phase 6 that change how assets are appended. Both
 * are off by default; the renderer switches them (Renderer.setDetailTexture, setSmoothBevels)
 * and rebuilds the models.
 */
export interface AssetExperiments {
  /** 6.1: write the `detail` attribute (which pattern of the detail texture a face shows). */
  detail: boolean;
  /** 6.2: smooth normals across the bevelled edges of hero models. */
  smoothBevels: boolean;
}
const experiments: AssetExperiments = { detail: false, smoothBevels: false };
export function setAssetExperiments(next: Partial<AssetExperiments>): void {
  Object.assign(experiments, next);
}
export function assetExperiments(): Readonly<AssetExperiments> {
  return experiments;
}

/** Patterns of the detail texture, by channel: masonry courses, roof tiles, ground grain. */
export const DETAIL_NONE = 0;
export const DETAIL_COURSES = 1;
export const DETAIL_TILES = 2;
export const DETAIL_GRAIN = 3;
const COURSE_SLOTS = ['wall', 'wall2'];
const GRAIN_SLOTS = ['lot', 'flat', 'ground'];

/**
 * Which pattern a role's surfaces may show, from its name: walls and masonry take courses,
 * roofs take tiles, lots and paving take grain. Glass, trims, signs and anything that glows stay
 * plain. The facing of each face decides whether the pattern applies (detailOf).
 */
export function detailPattern(role: RoleSpec): number {
  if (role.glow || role.glowSlot) return DETAIL_NONE;
  if (role.slot) return COURSE_SLOTS.includes(role.slot) ? DETAIL_COURSES : role.slot === 'roof' ? DETAIL_TILES : GRAIN_SLOTS.includes(role.slot) ? DETAIL_GRAIN : DETAIL_NONE;
  const name = role.name.split('*')[0]!.split('|')[0]!;
  if (/glass|win|trim|sign|steel|metal|pipe/i.test(name)) return DETAIL_NONE;
  if (/roof/i.test(name)) return DETAIL_TILES;
  if (/brick|stone|concrete|wall|hall|block|plaster/i.test(name)) return DETAIL_COURSES;
  if (/asphalt|gravel|paving|pad|lot|yard|apron|tarmac/i.test(name)) return DETAIL_GRAIN;
  return DETAIL_NONE;
}

/** The pattern a face shows: courses on walls, tiles on pitched roofs, grain on level ground. */
export function detailOf(pattern: number, ny: number): number {
  if (pattern === DETAIL_COURSES) return Math.abs(ny) < 0.3 ? pattern : DETAIL_NONE;
  if (pattern === DETAIL_TILES) return ny > 0.25 && ny < 0.98 ? pattern : DETAIL_NONE;
  if (pattern === DETAIL_GRAIN) return ny > 0.9 ? pattern : DETAIL_NONE;
  return DETAIL_NONE;
}

/** A face thinner than this (tiles) with a diagonal normal is a bevel strip. */
const BEVEL_WIDTH = 0.04;
const smoothCache = new WeakMap<MeshPrimitive, Float32Array>();

/**
 * Vertex normals with the bevel strips smoothed (experiment 6.2): every vertex of a bevel strip
 * takes the normal of the flat face it touches, so the light runs across the strip from one face
 * to the other like on a rounded edge. Flat faces keep their own normals. Cached per primitive.
 */
export function smoothBevelNormals(prim: MeshPrimitive): Float32Array {
  const cached = smoothCache.get(prim);
  if (cached) return cached;
  const { position: p, normal: n, count } = prim;
  const out = Float32Array.from(n);
  const tris = count / 3;
  const bevel = new Uint8Array(tris);
  const keyOf = (v: number): number => ((Math.round(p[v * 3]! * 1024) + 32768) * 65536 + Math.round(p[v * 3 + 1]! * 1024) + 32768) * 65536 + Math.round(p[v * 3 + 2]! * 1024) + 32768;
  const flat = new Map<number, number[]>();
  for (let t = 0; t < tris; t++) {
    const a = t * 9;
    const ux = p[a + 3]! - p[a]!;
    const uy = p[a + 4]! - p[a + 1]!;
    const uz = p[a + 5]! - p[a + 2]!;
    const vx = p[a + 6]! - p[a]!;
    const vy = p[a + 7]! - p[a + 1]!;
    const vz = p[a + 8]! - p[a + 2]!;
    const area2 = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const longest = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(vx - ux, vy - uy, vz - uz));
    const axis = Math.max(Math.abs(n[a]!), Math.abs(n[a + 1]!), Math.abs(n[a + 2]!));
    if (longest > 0 && area2 / longest < BEVEL_WIDTH && axis < 0.97) bevel[t] = 1;
    else {
      for (let k = 0; k < 3; k++) {
        const key = keyOf(t * 3 + k);
        const list = flat.get(key);
        if (list) list.push(t);
        else flat.set(key, [t]);
      }
    }
  }
  for (let t = 0; t < tris; t++) {
    if (!bevel[t]) continue;
    for (let k = 0; k < 3; k++) {
      const v = t * 3 + k;
      const near = flat.get(keyOf(v));
      if (!near) continue;
      let best = 0.45;
      let pick = -1;
      for (const f of near) {
        const d = n[v * 3]! * n[f * 9]! + n[v * 3 + 1]! * n[f * 9 + 1]! + n[v * 3 + 2]! * n[f * 9 + 2]!;
        if (d > best) {
          best = d;
          pick = f;
        }
      }
      if (pick < 0) continue;
      out[v * 3] = n[pick * 9]!;
      out[v * 3 + 1] = n[pick * 9 + 1]!;
      out[v * 3 + 2] = n[pick * 9 + 2]!;
    }
  }
  smoothCache.set(prim, out);
  return out;
}

/** Options of GeoBuilder.asset(). */
export interface AssetOptions {
  /** Where the asset's origin goes (default the builder's origin). */
  at?: V3;
  /** Quarter turns around Y, the same sense as a structure's rotation. Fractions turn freely. */
  turn?: number;
  /** Mirror along X before turning. */
  mirror?: boolean;
  /** Uniform scale (trees). */
  scale?: number;
  /** Extra vertical scale on top of `scale` (bridge piers and tunnel portals of any height). */
  stretch?: number;
  /** Level of detail; default: the builder's (`GeoBuilderOptions.lod`). */
  lod?: 0 | 1;
  /** A named moving part of the asset instead of its body (a wind rotor). */
  node?: string;
  /** Colours of the slots the asset's roles refer to (sRGB hex; 0 for a glow slot = no glow). */
  slots?: Readonly<Record<string, number>>;
  /**
   * false switches off every glow except beacons and paints palette roles in their `...Off`
   * colour where the palette has one (a building without power). Default true.
   */
  on?: boolean;
  /** Share of windows that are lit, 0..1 (default 0.55). */
  lit?: number;
  /** Seed of the window pattern. */
  seed?: number;
  /** Applied to the day colour of palette roles (the abandoned look greys them; slots are the view's). */
  recolor?: (hex: number, role: string) => number;
  /** Give the asset's parts outline surfaces (default: the builder's `autoSurface`). */
  surfaces?: boolean;
}

/** Baked occlusion of a triangle: one value for the whole face or one per vertex (0 = open .. 1 = occluded). */
export type Occlusion3 = number | readonly [number, number, number];
/** Baked occlusion of a quad: one value for the whole face or one per corner a, b, c, d. */
export type Occlusion4 = number | readonly [number, number, number, number];

/**
 * How build() bakes occlusion into the parts: `full` against the ground and the other parts
 * (models), `local` only at the base of each part (chunk layers), `off` not at all.
 */
export type BakeMode = 'full' | 'local' | 'off';

export interface GeoBuilderOptions {
  /** Y of the ground plane walls darken against in `full` mode; null = no ground (default 0, model space). */
  ground?: number | null;
  /** Occlusion baking (default `full`). */
  bake?: BakeMode;
  /** Whether part helpers start a new outline surface by default (default true). */
  autoSurface?: boolean;
  /** Whether structure-sized boxes get a roof rim and wall-top band by default (default true). */
  autoRim?: boolean;
  /** Level of detail asset() appends by default: 0 near, 1 far (default 0). */
  lod?: 0 | 1;
}

/** Options every part helper (box, gable, pyramid, cylinder) understands. */
export interface PartOptions {
  /** Strength of the baked occlusion of this part (default 1, 0 = none). */
  ao?: number;
  /**
   * true: start a new outline surface; false: keep the current one. Default: start one unless
   * the part is thinner than SURFACE_MIN or the builder has automatic surfaces switched off.
   */
  surface?: boolean;
}

export interface BoxOptions extends PartOptions {
  /** Colour of the top face (defaults to the box colour). */
  top?: number;
  /** Night emission colour of the four side faces. */
  glow?: number;
  /** Skip the bottom face (default true: boxes sit on something). */
  bottom?: boolean;
  /** Darker roof rim and wall-top band (default: on for structure-sized boxes). */
  rim?: boolean;
}

export interface CylinderOptions extends PartOptions {
  segments?: number;
  /** Top radius (0 = cone; default: the base radius). */
  rTop?: number;
  glow?: number;
  /** Colour of the top cap. */
  cap?: number;
}

export class GeoBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private glo: number[] = [];
  private occ: number[] = [];
  private sid: number[] = [];
  /** Detail pattern per vertex (experiment 6.1); allocated by the first asset that writes one. */
  private det: number[] | null = null;
  private anyGlow = false;
  /** Outline surface id given to the geometry that is added next (0 = none). */
  private surfaceId = 0;
  private readonly ground: number | null;
  private readonly bake: BakeMode;
  private readonly autoSurface: boolean;
  private readonly autoRim: boolean;
  /** Level of detail of appended assets. */
  readonly lod: 0 | 1;
  /** Whether the geometry would differ at the other level of detail (an asset was appended). */
  lodVaries = false;
  /** Recorded solids (stride SOL), parts to bake (stride PART) and box tops (stride TOP). */
  private sol: number[] = [];
  private parts: number[] = [];
  private tops: number[] = [];
  /** Solid indices by their top Y in thousandths, to find what a box stands on. */
  private solidTops = new Map<number, number[]>();
  private rows: number[] = [];

  constructor(opts: GeoBuilderOptions = {}) {
    this.ground = opts.ground === undefined ? 0 : opts.ground;
    this.bake = opts.bake ?? 'full';
    this.autoSurface = opts.autoSurface ?? true;
    this.autoRim = opts.autoRim ?? true;
    this.lod = opts.lod ?? 0;
  }

  get vertexCount(): number {
    return this.pos.length / 3;
  }
  get isEmpty(): boolean {
    return this.pos.length === 0;
  }

  /**
   * Starts a new outline surface: everything added until the next surface() or noSurface()
   * call shares one fresh id. Returns the id.
   */
  surface(): number {
    this.surfaceId = nextSurfaceId();
    return this.surfaceId;
  }

  /** Geometry added after this call belongs to no outline surface (id 0). */
  noSurface(): this {
    this.surfaceId = 0;
    return this;
  }

  /** Adds a triangle (counter-clockwise when seen from outside). `occlusion`: see Occlusion3. */
  tri(a: V3, b: V3, c: V3, color: number, glow = 0, occlusion: Occlusion3 = 0): this {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const [r, g, bl] = linear(color);
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(r, g, bl, r, g, bl, r, g, bl);
    if (glow) {
      const [gr, gg, gb] = linear(glow);
      this.glo.push(gr, gg, gb, gr, gg, gb, gr, gg, gb);
      this.anyGlow = true;
    } else {
      this.glo.push(0, 0, 0, 0, 0, 0, 0, 0, 0);
    }
    if (typeof occlusion === 'number') this.occ.push(occlusion, occlusion, occlusion);
    else this.occ.push(occlusion[0], occlusion[1], occlusion[2]);
    this.sid.push(this.surfaceId, this.surfaceId, this.surfaceId);
    return this;
  }

  /** Adds a quad a-b-c-d (counter-clockwise when seen from outside). `occlusion`: see Occlusion4. */
  quad(a: V3, b: V3, c: V3, d: V3, color: number, glow = 0, occlusion: Occlusion4 = 0): this {
    if (typeof occlusion === 'number') {
      this.tri(a, b, c, color, glow, occlusion);
      this.tri(a, c, d, color, glow, occlusion);
    } else {
      this.tri(a, b, c, color, glow, [occlusion[0], occlusion[1], occlusion[2]]);
      this.tri(a, c, d, color, glow, [occlusion[0], occlusion[2], occlusion[3]]);
    }
    return this;
  }

  /**
   * Axis-aligned box from its minimum corner. w along X, h up, d along Z.
   * One part: one outline surface, baked occlusion, optional rim (see BoxOptions).
   */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, opts: BoxOptions = {}): this {
    const x1 = x + w;
    const y1 = y + h;
    const z1 = z + d;
    const glow = opts.glow ?? 0;
    const minHor = Math.min(w, d);
    const first = this.beginPart(opts.surface, Math.min(minHor, h));
    const ao = opts.ao ?? 1;
    const rim = opts.rim ?? (this.autoRim && minHor >= RIM_MIN_SIZE && h >= RIM_MIN_HEIGHT);
    // Wall rows from the bottom: an optional contact band, the wall, an optional top band.
    const rows = this.rows;
    rows.length = 0;
    rows.push(y);
    if (this.bake === 'full' && ao > 0 && h > SPLIT_MIN_HEIGHT && minHor >= SPLIT_MIN_SIZE && this.restsOnSomething(x, y, z, x1, z1)) {
      rows.push(y + AO_RADIUS);
    }
    const band = rim ? Math.min(BAND_HEIGHT, h * 0.2) : 0;
    if (band > 0) rows.push(y1 - band);
    rows.push(y1);
    const last = rows.length - 2;
    // +X, -X, +Z, -Z per row (the per-side factors are the baked directional look), then top and bottom.
    for (let r = 0; r <= last; r++) {
      const ya = rows[r]!;
      const yb = rows[r + 1]!;
      const f = band > 0 && r === last ? BAND_SHADE : 1;
      this.quad([x1, ya, z1], [x1, ya, z], [x1, yb, z], [x1, yb, z1], shade(color, 0.92 * f), glow);
      this.quad([x, ya, z], [x, ya, z1], [x, yb, z1], [x, yb, z], shade(color, 0.8 * f), glow);
      this.quad([x, ya, z1], [x1, ya, z1], [x1, yb, z1], [x, yb, z1], f === 1 ? color : shade(color, f), glow);
      this.quad([x1, ya, z], [x, ya, z], [x, yb, z], [x1, yb, z], shade(color, 0.86 * f), glow);
    }
    const top = opts.top ?? shade(color, 1.08);
    const topFirst = this.pos.length / 9;
    if (rim) {
      // A ring of four trapezoids around the inner roof.
      const rw = Math.min(RIM_WIDTH, minHor * 0.18);
      const rc = shade(top, RIM_SHADE);
      const xa = x + rw;
      const xb = x1 - rw;
      const za = z + rw;
      const zb = z1 - rw;
      this.quad([x, y1, z1], [x1, y1, z1], [xb, y1, zb], [xa, y1, zb], rc);
      this.quad([x1, y1, z1], [x1, y1, z], [xb, y1, za], [xb, y1, zb], rc);
      this.quad([x1, y1, z], [x, y1, z], [xa, y1, za], [xb, y1, za], rc);
      this.quad([x, y1, z], [x, y1, z1], [xa, y1, zb], [xa, y1, za], rc);
      this.quad([xa, y1, zb], [xb, y1, zb], [xb, y1, za], [xa, y1, za], top);
    } else {
      this.quad([x, y1, z1], [x1, y1, z1], [x1, y1, z], [x, y1, z], top);
    }
    const topEnd = this.pos.length / 9;
    if (opts.bottom) this.quad([x, y, z], [x1, y, z], [x1, y, z1], [x, y, z1], shade(color, 0.6));
    const solid = this.addSolid(x, y, z, x1, y1, z1, 1, COVER_BOX);
    if (this.bake === 'full') this.tops.push(topFirst, topEnd, x, z, x1, z1, y1, solid);
    this.endPart(first, ao, solid, y, h);
    return this;
  }

  /** Box centred on (cx, cz) standing on y. */
  boxC(cx: number, y: number, cz: number, w: number, h: number, d: number, color: number, opts: BoxOptions = {}): this {
    return this.box(cx - w / 2, y, cz - d / 2, w, h, d, color, opts);
  }

  /** Gable (pitched) roof over a w x d rectangle centred on (cx, cz); ridge along `axis`. */
  gable(
    cx: number,
    y: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    color: number,
    axis: 'x' | 'z' = 'x',
    opts: PartOptions = {},
  ): this {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    const yt = y + h;
    const first = this.beginPart(opts.surface, Math.min(w, d, h));
    if (axis === 'x') {
      this.quad([x0, y, z1], [x1, y, z1], [x1, yt, cz], [x0, yt, cz], color);
      this.quad([x1, y, z0], [x0, y, z0], [x0, yt, cz], [x1, yt, cz], shade(color, 0.85));
      this.tri([x1, y, z1], [x1, y, z0], [x1, yt, cz], shade(color, 0.75));
      this.tri([x0, y, z0], [x0, y, z1], [x0, yt, cz], shade(color, 0.7));
    } else {
      this.quad([x1, y, z1], [x1, y, z0], [cx, yt, z0], [cx, yt, z1], color);
      this.quad([x0, y, z0], [x0, y, z1], [cx, yt, z1], [cx, yt, z0], shade(color, 0.85));
      this.tri([x0, y, z1], [x1, y, z1], [cx, yt, z1], shade(color, 0.75));
      this.tri([x1, y, z0], [x0, y, z0], [cx, yt, z0], shade(color, 0.7));
    }
    const solid = this.addSolid(x0, y, z0, x1, yt, z1, AO_ROOF_WEIGHT, COVER_BASE);
    this.endPart(first, opts.ao ?? 1, solid, y, h);
    return this;
  }

  /** Four-sided pyramid (hip roof / spire) over a w x d rectangle centred on (cx, cz). */
  pyramid(cx: number, y: number, cz: number, w: number, h: number, d: number, color: number, opts: PartOptions = {}): this {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    const top: V3 = [cx, y + h, cz];
    const first = this.beginPart(opts.surface, Math.min(w, d, h));
    this.tri([x0, y, z1], [x1, y, z1], top, color);
    this.tri([x1, y, z1], [x1, y, z0], top, shade(color, 0.9));
    this.tri([x1, y, z0], [x0, y, z0], top, shade(color, 0.8));
    this.tri([x0, y, z0], [x0, y, z1], top, shade(color, 0.72));
    const solid = this.addSolid(x0, y, z0, x1, y + h, z1, AO_ROOF_WEIGHT, COVER_BASE);
    this.endPart(first, opts.ao ?? 1, solid, y, h);
    return this;
  }

  /** Vertical cylinder / cone / frustum centred on (cx, cz). rTop = 0 makes a cone. */
  cylinder(cx: number, y: number, cz: number, r: number, h: number, color: number, opts: CylinderOptions = {}): this {
    const n = opts.segments ?? 8;
    const rt = opts.rTop ?? r;
    const y1 = y + h;
    const rMax = Math.max(r, rt);
    const first = this.beginPart(opts.surface, Math.min(2 * rMax, h));
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2;
      const a1 = ((k + 1) / n) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const f = 0.78 + 0.22 * Math.cos(a0 - 0.6);
      const col = shade(color, f);
      const b0: V3 = [cx + c0 * r, y, cz - s0 * r];
      const b1: V3 = [cx + c1 * r, y, cz - s1 * r];
      if (rt > 0) {
        const t0: V3 = [cx + c0 * rt, y1, cz - s0 * rt];
        const t1: V3 = [cx + c1 * rt, y1, cz - s1 * rt];
        this.quad(b0, b1, t1, t0, col, opts.glow ?? 0);
        this.tri([cx, y1, cz], t0, t1, opts.cap ?? shade(color, 1.08));
      } else {
        this.tri(b0, b1, [cx, y1, cz], col, opts.glow ?? 0);
      }
    }
    const solid = this.addSolid(cx - rMax, y, cz - rMax, cx + rMax, y1, cz + rMax, AO_CYLINDER_WEIGHT, COVER_NONE);
    this.endPart(first, opts.ao ?? 1, solid, y, h);
    return this;
  }

  /**
   * Rows of windows on the four sides of a box (same arguments as box()). Each window
   * is a small quad just outside the wall: `color` by day, `glow` by night. `lit` in
   * 0..1 is the share of windows that light up (chosen by a stable hash of `seed`).
   * Windows keep the current outline surface (the wall they are drawn on) and are baked
   * like the wall, so they darken with it near the ground and in corners.
   */
  windows(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    opts: { color?: number; glow?: number; cols?: number; rows?: number; lit?: number; seed?: number; inset?: number; ao?: number } = {},
  ): this {
    const rows = Math.max(1, opts.rows ?? Math.round(h / 0.16));
    const colsX = Math.max(1, opts.cols ?? Math.round(w / 0.16));
    const colsZ = Math.max(1, opts.cols ?? Math.round(d / 0.16));
    const color = opts.color ?? 0x27384d;
    const glow = opts.glow ?? 0xffd98a;
    const lit = opts.lit ?? 0.55;
    const seed = opts.seed ?? 1;
    const e = 0.004;
    const rh = h / rows;
    const wy = rh * 0.5;
    let n = 0;
    const isLit = (): number => {
      n++;
      const hsh = Math.imul(n * 2654435761 + seed * 40503, 2246822519) >>> 0;
      return hsh / 4294967296 < lit ? glow : 0;
    };
    const first = this.pos.length / 9;
    for (let r = 0; r < rows; r++) {
      const y0 = y + r * rh + rh * 0.28;
      const y1 = y0 + wy;
      const cwx = w / colsX;
      for (let c = 0; c < colsX; c++) {
        const a = x + c * cwx + cwx * 0.22;
        const b = a + cwx * 0.56;
        this.quad([a, y0, z + d + e], [b, y0, z + d + e], [b, y1, z + d + e], [a, y1, z + d + e], color, isLit());
        this.quad([b, y0, z - e], [a, y0, z - e], [a, y1, z - e], [b, y1, z - e], shade(color, 0.85), isLit());
      }
      const cwz = d / colsZ;
      for (let c = 0; c < colsZ; c++) {
        const a = z + c * cwz + cwz * 0.22;
        const b = a + cwz * 0.56;
        this.quad([x + w + e, y0, b], [x + w + e, y0, a], [x + w + e, y1, a], [x + w + e, y1, b], shade(color, 0.92), isLit());
        this.quad([x - e, y0, a], [x - e, y0, b], [x - e, y1, b], [x - e, y1, a], shade(color, 0.8), isLit());
      }
    }
    this.endPart(first, opts.ao ?? 1, -1, y, h);
    return this;
  }

  /** Construction scaffolding around a w x d footprint up to height h (thin posts and rails, one surface). */
  scaffold(w: number, h: number, d: number, color = 0xc9a25a): this {
    const t = 0.03;
    const x0 = -w / 2 + 0.04;
    const x1 = w / 2 - 0.04;
    const z0 = -d / 2 + 0.04;
    const z1 = d / 2 - 0.04;
    const postsX = Math.max(2, Math.round(w * 3));
    const postsZ = Math.max(2, Math.round(d * 3));
    const keep: BoxOptions = { surface: false, rim: false };
    for (let k = 0; k <= postsX; k++) {
      const x = x0 + ((x1 - x0) * k) / postsX;
      this.box(x - t / 2, 0, z0 - t / 2, t, h, t, color, keep);
      this.box(x - t / 2, 0, z1 - t / 2, t, h, t, color, keep);
    }
    for (let k = 1; k < postsZ; k++) {
      const z = z0 + ((z1 - z0) * k) / postsZ;
      this.box(x0 - t / 2, 0, z - t / 2, t, h, t, color, keep);
      this.box(x1 - t / 2, 0, z - t / 2, t, h, t, color, keep);
    }
    const levels = Math.max(1, Math.round(h / 0.22));
    for (let l = 1; l <= levels; l++) {
      const y = (h * l) / levels - t;
      this.box(x0, y, z0 - t / 2, x1 - x0, t, t, shade(color, 0.9), keep);
      this.box(x0, y, z1 - t / 2, x1 - x0, t, t, shade(color, 0.9), keep);
      this.box(x0 - t / 2, y, z0, t, t, z1 - z0, shade(color, 0.9), keep);
      this.box(x1 - t / 2, y, z0, t, t, z1 - z0, shade(color, 0.9), keep);
    }
    return this;
  }

  /** Appends another builder, optionally translated. Its parts are baked by this builder's build(). */
  append(other: GeoBuilder, dx = 0, dy = 0, dz = 0): this {
    const triOffset = this.pos.length / 9;
    const solOffset = this.sol.length / SOL;
    for (let i = 0; i < other.pos.length; i += 3) {
      this.pos.push(other.pos[i]! + dx, other.pos[i + 1]! + dy, other.pos[i + 2]! + dz);
    }
    for (const v of other.nor) this.nor.push(v);
    for (const v of other.col) this.col.push(v);
    for (const v of other.glo) this.glo.push(v);
    for (const v of other.occ) this.occ.push(v);
    for (const v of other.sid) this.sid.push(v);
    this.anyGlow = this.anyGlow || other.anyGlow;
    this.lodVaries = this.lodVaries || other.lodVaries;
    const s = other.sol;
    for (let o = 0; o < s.length; o += SOL) {
      this.pushSolid(s[o]! + dx, s[o + 1]! + dy, s[o + 2]! + dz, s[o + 3]! + dx, s[o + 4]! + dy, s[o + 5]! + dz, s[o + 6]!, s[o + 7]!);
    }
    const p = other.parts;
    for (let o = 0; o < p.length; o += PART) {
      const own = p[o + 3]!;
      this.parts.push(p[o]! + triOffset, p[o + 1]! + triOffset, p[o + 2]!, own >= 0 ? own + solOffset : -1, p[o + 4]! + dy, p[o + 5]!);
    }
    const t = other.tops;
    for (let o = 0; o < t.length; o += TOP) {
      const own = t[o + 7]!;
      this.tops.push(
        t[o]! + triOffset,
        t[o + 1]! + triOffset,
        t[o + 2]! + dx,
        t[o + 3]! + dz,
        t[o + 4]! + dx,
        t[o + 5]! + dz,
        t[o + 6]! + dy,
        own >= 0 ? own + solOffset : -1,
      );
    }
    return this;
  }

  /**
   * Appends a crafted model asset (docs/BLENDER_ASSETS_PLAN.md): its triangles are copied with
   * their baked occlusion, its roles are resolved to colours and night glow, and its outline
   * surfaces get fresh ids. In a `full` bake its main masses are recorded as solids, so procedural
   * parts placed on or beside it still get their contact shading.
   */
  asset(mesh: MeshAsset, opts: AssetOptions = {}): this {
    const lod = opts.lod ?? this.lod;
    const prim = opts.node ? mesh.nodes[opts.node]?.[lod] : mesh.lods[lod];
    if (!prim) return this;
    this.lodVaries = true;
    const at = opts.at ?? [0, 0, 0];
    const scale = opts.scale ?? 1;
    const scaleY = scale * (opts.stretch ?? 1);
    const turn = opts.turn ?? 0;
    const angle = (turn * Math.PI) / 2;
    const quarter = Number.isInteger(turn);
    const cos = quarter ? Math.round(Math.cos(angle)) : Math.cos(angle);
    const sin = quarter ? Math.round(Math.sin(angle)) : Math.sin(angle);
    const mx = opts.mirror ? -1 : 1;
    const on = opts.on ?? true;
    const lit = opts.lit ?? 0.55;
    const seed = opts.seed ?? 1;
    const slots = opts.slots;
    // Day colour (sRGB hex) and glow (linear) per role.
    const roles = mesh.roles;
    const day = new Array<number>(roles.length);
    const glows = new Array<readonly [number, number, number] | null>(roles.length);
    for (let r = 0; r < roles.length; r++) {
      const role = roles[r]!;
      let c = role.slot ? (slots?.[role.slot] ?? MISSING_SLOT) : on ? role.color : role.offColor;
      if (role.factor !== 1) c = shade(c, role.factor);
      day[r] = opts.recolor && !role.slot ? opts.recolor(c, role.name) : c;
      const gl = role.glowSlot ? (slots?.[role.glowSlot] ?? 0) : role.glow;
      glows[r] = gl && (on || role.glowMode === 'always') ? linear(gl) : null;
    }
    const useSurfaces = opts.surfaces ?? this.autoSurface;
    const surfaceMap: number[] = [];
    const shaded = new Map<number, [number, number, number]>();
    const { position, normal, role: roleOf, occlusion, surface, vari } = prim;
    const order = opts.mirror ? MIRRORED : STRAIGHT;
    // One colour per role and facing; the key packs the role with the quantised normal.
    const colourOf = (r: number, nx: number, ny: number, nz: number): [number, number, number] => {
      const key = ((r * 256 + Math.round(nx * 127) + 128) * 256 + Math.round(ny * 127) + 128) * 256 + Math.round(nz * 127) + 128;
      let col = shaded.get(key);
      if (!col) {
        col = linear(shade(day[r]!, directionShade(nx, ny, nz)));
        shaded.set(key, col);
      }
      return col;
    };
    // Experiments (phase 6), both off by default.
    const patterns = experiments.detail ? roles.map(detailPattern) : null;
    if (patterns && !this.det) this.det = [];
    const smooth = experiments.smoothBevels && mesh.kind === 'hero' && lod === 0 ? smoothBevelNormals(prim) : null;
    for (let t = 0; t < prim.count; t += 3) {
      const r = roleOf[t]!;
      const lx = normal[t * 3]! * mx;
      const ny = normal[t * 3 + 1]!;
      const lz = normal[t * 3 + 2]!;
      const nx = lx * cos + lz * sin;
      const nz = -lx * sin + lz * cos;
      const col = colourOf(r, nx, ny, nz);
      const detail = patterns ? detailOf(patterns[r]!, ny) : 0;
      let glow = glows[r] ?? null;
      if (glow && roles[r]!.glowMode === 'window' && !windowLit(vari[t]!, seed, lit)) glow = null;
      if (glow) this.anyGlow = true;
      let sid = 0;
      if (useSurfaces) {
        const local = surface[t]!;
        if (local) sid = surfaceMap[local] ??= nextSurfaceId();
      }
      for (let k = 0; k < 3; k++) {
        const v = t + order[k]!;
        const px = position[v * 3]! * mx * scale;
        const py = position[v * 3 + 1]! * scaleY;
        const pz = position[v * 3 + 2]! * scale;
        this.pos.push(at[0] + px * cos + pz * sin, at[1] + py, at[2] - px * sin + pz * cos);
        if (this.det) {
          // Geometry added before the first asset has no pattern.
          while (this.det.length < this.sid.length) this.det.push(0);
          this.det.push(detail);
        }
        const sx = smooth ? smooth[v * 3]! * mx : lx;
        if (smooth && (sx !== lx || smooth[v * 3 + 1] !== ny || smooth[v * 3 + 2] !== lz)) {
          // A bevel strip: the vertex is lit and shaded like the flat face it touches.
          const sy = smooth[v * 3 + 1]!;
          const sz = smooth[v * 3 + 2]!;
          const wx = sx * cos + sz * sin;
          const wz = -sx * sin + sz * cos;
          const c = colourOf(r, wx, sy, wz);
          this.nor.push(wx, sy, wz);
          this.col.push(c[0], c[1], c[2]);
        } else {
          this.nor.push(nx, ny, nz);
          this.col.push(col[0], col[1], col[2]);
        }
        if (glow) this.glo.push(glow[0], glow[1], glow[2]);
        else this.glo.push(0, 0, 0);
        this.occ.push(occlusion[v]! / 255);
        this.sid.push(sid);
      }
    }
    if (this.bake === 'full' && quarter && !opts.node) {
      for (const b of mesh.solids) {
        const xa = b[0]! * mx * scale;
        const xb = b[3]! * mx * scale;
        const za = b[2]! * scale;
        const zb = b[5]! * scale;
        const x0 = xa * cos + za * sin;
        const x1 = xb * cos + zb * sin;
        const z0 = -xa * sin + za * cos;
        const z1 = -xb * sin + zb * cos;
        this.pushSolid(
          at[0] + Math.min(x0, x1),
          at[1] + b[1]! * scaleY,
          at[2] + Math.min(z0, z1),
          at[0] + Math.max(x0, x1),
          at[1] + b[4]! * scaleY,
          at[2] + Math.max(z0, z1),
          1,
          COVER_NONE,
        );
      }
    }
    return this;
  }

  /**
   * The usual shape of a view's build function: append the crafted model when there is one,
   * otherwise build the procedural model it replaces (classic mode, pack not loaded, file missing).
   */
  assetOr(mesh: MeshAsset | null, opts: AssetOptions, fallback: () => void): this {
    if (mesh) this.asset(mesh, opts);
    else fallback();
    return this;
  }

  /** Highest Y of the geometry so far (for placing roof details, icons, smoke). */
  get maxY(): number {
    let m = 0;
    for (let i = 1; i < this.pos.length; i += 3) if (this.pos[i]! > m) m = this.pos[i]!;
    return m;
  }

  /**
   * Builds the BufferGeometry (attributes: position, normal, color, glow, occlusion, surfaceId).
   * Bakes the occlusion of the recorded parts and leaves out box tops that other parts cover.
   * Does not change the builder, so it may be called more than once.
   */
  build(): BufferGeometry {
    const occ = new Float32Array(this.occ);
    let drop: Uint8Array | null = null;
    if (this.bake === 'full') {
      const grid = this.sol.length > 0 ? buildGrid(this.sol) : null;
      if (this.parts.length > 0) this.bakeFull(occ, grid);
      if (grid) drop = this.coveredTops(grid);
    } else if (this.bake === 'local' && this.parts.length > 0) {
      this.bakeLocal(occ);
    }
    const g = new BufferGeometry();
    if (drop) {
      let kept = 0;
      for (let t = 0; t < drop.length; t++) if (!drop[t]) kept++;
      g.setAttribute('position', new BufferAttribute(compact(this.pos, 3, drop, kept), 3));
      g.setAttribute('normal', new BufferAttribute(compact(this.nor, 3, drop, kept), 3));
      g.setAttribute('color', new BufferAttribute(compact(this.col, 3, drop, kept), 3));
      g.setAttribute('glow', new BufferAttribute(compact(this.glo, 3, drop, kept), 3));
      g.setAttribute('occlusion', new BufferAttribute(compact(occ, 1, drop, kept), 1));
      g.setAttribute('surfaceId', new BufferAttribute(compact(this.sid, 1, drop, kept), 1));
    } else {
      g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
      g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
      g.setAttribute('glow', new BufferAttribute(new Float32Array(this.glo), 3));
      g.setAttribute('occlusion', new BufferAttribute(occ, 1));
      g.setAttribute('surfaceId', new BufferAttribute(new Float32Array(this.sid), 1));
    }
    if (this.det) {
      // Experiment 6.1: geometry added after the last asset has no pattern either.
      const det = new Float32Array(this.sid.length);
      det.set(this.det);
      g.setAttribute('detail', new BufferAttribute(drop ? compact(det, 1, drop, (g.getAttribute('position') as BufferAttribute).count / 3) : det, 1));
    }
    g.computeBoundingSphere();
    g.computeBoundingBox();
    g.userData['lodVaries'] = this.lodVaries;
    return g;
  }

  // ---------------------------------------------------------------- part bookkeeping

  /** Starts a part: a new outline surface unless kept or too thin. Returns its first triangle. */
  private beginPart(force: boolean | undefined, minDim: number): number {
    if (force ?? (this.autoSurface && minDim >= SURFACE_MIN)) this.surface();
    return this.pos.length / 9;
  }

  /** Records the triangles since `first` as one part to bake. */
  private endPart(first: number, ao: number, solid: number, baseY: number, height: number): void {
    if (this.bake === 'off' || !(ao > 0)) return;
    if (this.bake === 'local' && height < AO_LOCAL_MIN_HEIGHT) return;
    const end = this.pos.length / 9;
    if (end > first) this.parts.push(first, end, ao, solid, baseY, height);
  }

  /** Records a part's bounds as an occluder (full bake only). Returns its index or -1. */
  private addSolid(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, weight: number, cover: number): number {
    if (this.bake !== 'full') return -1;
    const thin = (x1 - x0 < SOLID_MIN ? 1 : 0) + (y1 - y0 < SOLID_MIN ? 1 : 0) + (z1 - z0 < SOLID_MIN ? 1 : 0);
    if (thin >= 2) return -1;
    return this.pushSolid(x0, y0, z0, x1, y1, z1, weight, cover);
  }

  private pushSolid(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, weight: number, cover: number): number {
    const i = this.sol.length / SOL;
    this.sol.push(x0, y0, z0, x1, y1, z1, weight, cover);
    const key = Math.round(y1 * 1000);
    let list = this.solidTops.get(key);
    if (!list) this.solidTops.set(key, (list = []));
    list.push(i);
    return i;
  }

  /** Whether a footprint at height y stands on the ground plane or on top of a recorded solid. */
  private restsOnSomething(x0: number, y: number, z0: number, x1: number, z1: number): boolean {
    if (this.ground !== null && Math.abs(y - this.ground) < 1e-3) return true;
    const key = Math.round(y * 1000);
    const s = this.sol;
    for (let k = key - 1; k <= key + 1; k++) {
      const list = this.solidTops.get(k);
      if (!list) continue;
      for (const i of list) {
        const o = i * SOL;
        if (Math.abs(s[o + 4]! - y) < 1e-3 && s[o]! < x1 - 1e-4 && s[o + 3]! > x0 + 1e-4 && s[o + 2]! < z1 - 1e-4 && s[o + 5]! > z0 + 1e-4) {
          return true;
        }
      }
    }
    return false;
  }

  // ---------------------------------------------------------------- baking

  /** Full bake: ground plane plus every recorded solid near each vertex. */
  private bakeFull(occ: Float32Array, grid: SolidGrid | null): void {
    const pos = this.pos;
    const nor = this.nor;
    const sol = this.sol;
    const parts = this.parts;
    const ground = this.ground;
    const R = AO_RADIUS;
    const R2 = R * R;
    for (let p = 0; p < parts.length; p += PART) {
      const t0 = parts[p]!;
      const t1 = parts[p + 1]!;
      const factor = parts[p + 2]!;
      const own = parts[p + 3]!;
      for (let t = t0; t < t1; t++) {
        const b = t * 9;
        const ax = pos[b]!;
        const ay = pos[b + 1]!;
        const az = pos[b + 2]!;
        const bx = pos[b + 3]!;
        const by = pos[b + 4]!;
        const bz = pos[b + 5]!;
        const cx = pos[b + 6]!;
        const cy = pos[b + 7]!;
        const cz = pos[b + 8]!;
        // Extents of the face: a gradient across a large face is weakened (see reach()).
        const ex = Math.max(ax, bx, cx) - Math.min(ax, bx, cx);
        const ey = Math.max(ay, by, cy) - Math.min(ay, by, cy);
        const ez = Math.max(az, bz, cz) - Math.min(az, bz, cz);
        const nx = nor[b]!;
        const ny = nor[b + 1]!;
        const nz = nor[b + 2]!;
        for (let k = 0; k < 3; k++) {
          const o = b + k * 3;
          const qx = pos[o]! + nx * AO_EPS;
          const qy = pos[o + 1]! + ny * AO_EPS;
          const qz = pos[o + 2]! + nz * AO_EPS;
          let open = 1;
          // Contact from underneath (the ground or the part a wall stands on) counts once, not per occluder.
          let below = 0;
          if (ground !== null && ny < 0.5) {
            const dist = Math.max(0, qy - ground);
            if (dist < R) {
              const f = 1 - dist / R;
              below = AO_GROUND * (ny <= 0 ? 1 : 1 - 2 * ny) * f * f * reach(ey);
            }
          }
          const cell = grid ? cellOf(grid, qx, qz) : -1;
          if (grid && cell >= 0) {
            const end = grid.start[cell + 1]!;
            for (let c = grid.start[cell]!; c < end; c++) {
              const i = grid.items[c]!;
              if (i === own) continue;
              const s = i * SOL;
              const x0 = sol[s]!;
              const y0 = sol[s + 1]!;
              const z0 = sol[s + 2]!;
              const x1 = sol[s + 3]!;
              const y1 = sol[s + 4]!;
              const z1 = sol[s + 5]!;
              const gx = qx < x0 ? x0 - qx : qx > x1 ? qx - x1 : 0;
              const gy = qy < y0 ? y0 - qy : qy > y1 ? qy - y1 : 0;
              const gz = qz < z0 ? z0 - qz : qz > z1 ? qz - z1 : 0;
              const d2 = gx * gx + gy * gy + gz * gz;
              if (d2 >= R2) continue;
              // How far the solid reaches in front of the face; solids behind it never occlude.
              const front = (nx > 0 ? x1 - qx : x0 - qx) * nx + (ny > 0 ? y1 - qy : y0 - qy) * ny + (nz > 0 ? z1 - qz : z0 - qz) * nz;
              if (front <= 1e-4) continue;
              // Direction of contact: the largest gap, or the nearest face of the solid when touching.
              let axis: number;
              if (gx > 0 || gy > 0 || gz > 0) axis = gx >= gy && gx >= gz ? 0 : gy >= gz ? 1 : 2;
              else {
                const px = Math.min(qx - x0, x1 - qx);
                const py = Math.min(qy - y0, y1 - qy);
                const pz = Math.min(qz - z0, z1 - qz);
                axis = px <= py && px <= pz ? 0 : py <= pz ? 1 : 2;
              }
              const sx = x1 - x0;
              const sy = y1 - y0;
              const sz = z1 - z0;
              const across = axis === 0 ? Math.min(sy, sz) : axis === 1 ? Math.min(sx, sz) : Math.min(sx, sy);
              const ext = axis === 0 ? ex : axis === 1 ? ey : ez;
              const f = 1 - Math.sqrt(d2) / R;
              const w = sol[s + 6]! * Math.min(1, across / AO_OCCLUDER_SIZE) * Math.min(1, front / AO_FRONT_REACH);
              const a = AO_SOLID * w * f * f * reach(ext);
              if (axis === 1 && y1 <= qy + 1e-3) below = Math.max(below, a);
              else open *= 1 - a;
            }
          }
          open *= 1 - below;
          const v = Math.min(AO_MAX, 1 - open) * factor;
          if (v > 0) {
            const vi = t * 3 + k;
            occ[vi] = Math.min(1, 1 - (1 - occ[vi]!) * (1 - v));
          }
        }
      }
    }
  }

  /** Local bake: walls darken toward the base of their own part. No lookups. */
  private bakeLocal(occ: Float32Array): void {
    const pos = this.pos;
    const nor = this.nor;
    const parts = this.parts;
    const R = AO_RADIUS;
    for (let p = 0; p < parts.length; p += PART) {
      const t0 = parts[p]!;
      const t1 = parts[p + 1]!;
      const factor = parts[p + 2]!;
      const baseY = parts[p + 4]!;
      for (let t = t0; t < t1; t++) {
        const b = t * 9;
        const ny = nor[b + 1]!;
        if (ny >= 0.5) continue;
        const ay = pos[b + 1]!;
        const by = pos[b + 4]!;
        const cy = pos[b + 7]!;
        const lo = Math.min(ay, by, cy);
        if (lo - baseY >= R) continue;
        const scale = AO_LOCAL * (ny <= 0 ? 1 : 1 - 2 * ny) * reach(Math.max(ay, by, cy) - lo) * factor;
        for (let k = 0; k < 3; k++) {
          const dy = Math.max(0, pos[b + k * 3 + 1]! - baseY);
          if (dy >= R) continue;
          const f = 1 - dy / R;
          const vi = t * 3 + k;
          occ[vi] = Math.min(1, 1 - (1 - occ[vi]!) * (1 - scale * f * f));
        }
      }
    }
  }

  /** Marks the triangles of box tops that another part covers completely, or returns null. */
  private coveredTops(grid: SolidGrid): Uint8Array | null {
    const tops = this.tops;
    const sol = this.sol;
    let drop: Uint8Array | null = null;
    for (let o = 0; o < tops.length; o += TOP) {
      const x0 = tops[o + 2]!;
      const z0 = tops[o + 3]!;
      const x1 = tops[o + 4]!;
      const z1 = tops[o + 5]!;
      const y = tops[o + 6]!;
      const own = tops[o + 7]!;
      // A covering solid contains the centre, so the centre's cell lists it.
      const cell = cellOf(grid, (x0 + x1) / 2, (z0 + z1) / 2);
      if (cell < 0) continue;
      const end = grid.start[cell + 1]!;
      for (let c = grid.start[cell]!; c < end; c++) {
        const i = grid.items[c]!;
        if (i === own) continue;
        const s = i * SOL;
        const cover = sol[s + 7]!;
        // A box hides a top anywhere inside it; a roof only one level with its base.
        const level =
          cover === COVER_BOX
            ? sol[s + 1]! <= y + 1e-4 && sol[s + 4]! > y + 1e-3
            : cover === COVER_BASE && Math.abs(sol[s + 1]! - y) < 1e-3 && sol[s + 4]! > y + 1e-3;
        if (
          level &&
          sol[s]! <= x0 + 1e-4 &&
          sol[s + 3]! >= x1 - 1e-4 &&
          sol[s + 2]! <= z0 + 1e-4 &&
          sol[s + 5]! >= z1 - 1e-4
        ) {
          drop ??= new Uint8Array(this.pos.length / 9);
          drop.fill(1, tops[o]!, tops[o + 1]!);
          break;
        }
      }
    }
    return drop;
  }
}
