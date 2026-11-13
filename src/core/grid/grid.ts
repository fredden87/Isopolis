/**
 * The tile grid: size, sea level, corner heights and tile layers.
 *
 * Coordinates: tile (x, y) with x to the east and y to the south; tile index
 * i = y * size + x. Corner (cx, cy) with 0..size on both axes; the tile (x, y)
 * has the corners NW (x, y), NE (x+1, y), SW (x, y+1), SE (x+1, y+1).
 * Heights are integer levels 0..HEIGHT_MAX.
 */
import { Layer, type JournalEntry, type LayerData, type LayerSpec } from './layers';
import { SurfaceKinds, SURFACE_NONE, SURFACE_RUBBLE } from './surface';

export const HEIGHT_MAX = 31;
export const CHUNK = 16;
export const MAP_SIZES = [64, 128, 256] as const;
export type MapSize = (typeof MAP_SIZES)[number];

/** Water layer values. */
export const WATER_NONE = 0;
export const WATER_SALT = 1;
export const WATER_FRESH = 2;

/** N, E, S, W as (dx, dy). */
export const DIRS4: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
export const DIRS8: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

export class Grid {
  size = 0;
  seaLevel = 0;
  journal: JournalEntry[] | null = null;
  readonly layers = new Map<string, Layer>();
  readonly surfaces = new SurfaceKinds();

  /** Corner heights, (size+1)^2 cells. */
  readonly heights: Layer<Uint8Array>;
  /** WATER_NONE / WATER_SALT / WATER_FRESH per tile. */
  readonly water: Layer<Uint8Array>;
  /** Water surface level (height level) of water tiles. */
  readonly waterLevel: Layer<Uint8Array>;
  /** Tree density 0..3 per tile. */
  readonly trees: Layer<Uint8Array>;
  /** Surface kind id per tile (see surface.ts). */
  readonly surface: Layer<Uint8Array>;
  /** Structure id occupying the tile, 0 = none. */
  readonly structure: Layer<Int32Array>;

  constructor() {
    this.heights = this.addLayer({ id: 'heights', type: 'u8', corner: true, sync: true }) as Layer<Uint8Array>;
    this.water = this.addLayer({ id: 'water', type: 'u8', sync: true }) as Layer<Uint8Array>;
    this.waterLevel = this.addLayer({ id: 'waterLevel', type: 'u8', sync: true }) as Layer<Uint8Array>;
    this.trees = this.addLayer({ id: 'trees', type: 'u8', sync: true }) as Layer<Uint8Array>;
    this.surface = this.addLayer({ id: 'surface', type: 'u8', sync: true }) as Layer<Uint8Array>;
    this.structure = this.addLayer({ id: 'structure', type: 'i32', sync: true }) as Layer<Int32Array>;
  }

  /** Registers a layer (idempotent for an identical spec id). */
  addLayer<T extends LayerData = LayerData>(spec: LayerSpec): Layer<T> {
    const existing = this.layers.get(spec.id);
    if (existing) {
      if (existing.spec.type !== spec.type) throw new Error(`Layer ${spec.id} already exists with another type`);
      return existing as Layer<T>;
    }
    const layer = new Layer<T>(spec, this);
    this.layers.set(spec.id, layer as unknown as Layer);
    if (this.size > 0) layer.resize(spec.corner ? (this.size + 1) * (this.size + 1) : this.size * this.size);
    return layer;
  }

  layer<T extends LayerData = LayerData>(id: string): Layer<T> {
    const l = this.layers.get(id);
    if (!l) throw new Error(`Unknown layer: ${id}`);
    return l as Layer<T>;
  }

  hasLayer(id: string): boolean {
    return this.layers.has(id);
  }

  /** Reallocates every layer for a new map size. All cells get their fill value. */
  reset(size: number, seaLevel = 0): void {
    this.size = size;
    this.seaLevel = seaLevel;
    this.journal = null;
    for (const layer of this.layers.values()) {
      layer.resize(layer.spec.corner ? (size + 1) * (size + 1) : size * size);
    }
  }

  get tileCount(): number {
    return this.size * this.size;
  }

  idx(x: number, y: number): number {
    return y * this.size + x;
  }
  xOf(i: number): number {
    return i % this.size;
  }
  yOf(i: number): number {
    return (i / this.size) | 0;
  }
  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.size && y < this.size;
  }
  cornerIdx(cx: number, cy: number): number {
    return cy * (this.size + 1) + cx;
  }
  /** Height level of a corner (clamped to the map). */
  cornerH(cx: number, cy: number): number {
    const s = this.size;
    const x = cx < 0 ? 0 : cx > s ? s : cx;
    const y = cy < 0 ? 0 : cy > s ? s : cy;
    return this.heights.data[y * (s + 1) + x] ?? 0;
  }

  /** Lowest corner of a tile. */
  tileMinH(i: number): number {
    const s = this.size;
    const x = i % s;
    const y = (i / s) | 0;
    const h = this.heights.data;
    const a = y * (s + 1) + x;
    return Math.min(h[a] ?? 0, h[a + 1] ?? 0, h[a + s + 1] ?? 0, h[a + s + 2] ?? 0);
  }
  /** Highest corner of a tile. */
  tileMaxH(i: number): number {
    const s = this.size;
    const x = i % s;
    const y = (i / s) | 0;
    const h = this.heights.data;
    const a = y * (s + 1) + x;
    return Math.max(h[a] ?? 0, h[a + 1] ?? 0, h[a + s + 1] ?? 0, h[a + s + 2] ?? 0);
  }
  /** True when all four corners of the tile have the same height. */
  isFlat(i: number): boolean {
    return this.tileMinH(i) === this.tileMaxH(i);
  }
  /** Height difference between the highest and the lowest corner. */
  tileSlope(i: number): number {
    return this.tileMaxH(i) - this.tileMinH(i);
  }
  /**
   * If every corner of the w x h footprint at (x, y) has the same height, returns
   * that height; otherwise -1.
   */
  rectFlatHeight(x: number, y: number, w: number, h: number): number {
    const base = this.cornerH(x, y);
    for (let cy = y; cy <= y + h; cy++) {
      for (let cx = x; cx <= x + w; cx++) {
        if (this.cornerH(cx, cy) !== base) return -1;
      }
    }
    return base;
  }

  isWater(i: number): boolean {
    return (this.water.data[i] ?? 0) !== WATER_NONE;
  }
  /** Free to build on: dry, no surface occupant (rubble counts as free). */
  isBuildable(i: number): boolean {
    const s = this.surface.data[i] ?? 0;
    return (s === SURFACE_NONE || s === SURFACE_RUBBLE) && (this.water.data[i] ?? 0) === WATER_NONE;
  }
  /** True if any tile within `r` (Chebyshev) of tile (x, y) is water of the given type (0 = any). */
  nearWater(x: number, y: number, r: number, type = 0): boolean {
    const w = this.water.data;
    for (let yy = Math.max(0, y - r); yy <= Math.min(this.size - 1, y + r); yy++) {
      for (let xx = Math.max(0, x - r); xx <= Math.min(this.size - 1, x + r); xx++) {
        const v = w[yy * this.size + xx] ?? 0;
        if (v !== WATER_NONE && (type === 0 || v === type)) return true;
      }
    }
    return false;
  }

  /** Calls fn for each in-bounds 4-neighbour (N, E, S, W order). */
  forNeighbors4(i: number, fn: (n: number, dir: number) => void): void {
    const s = this.size;
    const x = i % s;
    const y = (i / s) | 0;
    if (y > 0) fn(i - s, 0);
    if (x < s - 1) fn(i + 1, 1);
    if (y < s - 1) fn(i + s, 2);
    if (x > 0) fn(i - 1, 3);
  }

  /** Tile indices of a rectangle clipped to the map, row by row. */
  rectTiles(x: number, y: number, w: number, h: number): number[] {
    const out: number[] = [];
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(this.size, x + w);
    const y1 = Math.min(this.size, y + h);
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) out.push(yy * this.size + xx);
    return out;
  }
}

/** Chunk helpers (CHUNK x CHUNK tiles). */
export function chunkCount(size: number): number {
  return Math.ceil(size / CHUNK);
}
export function chunkOfTile(size: number, i: number): number {
  const x = i % size;
  const y = (i / size) | 0;
  return ((y / CHUNK) | 0) * chunkCount(size) + ((x / CHUNK) | 0);
}
