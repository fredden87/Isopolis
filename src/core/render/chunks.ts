/**
 * Chunked static geometry. The map is split into CHUNK x CHUNK tile chunks; slices
 * register chunk layers (terrain surface, roads, power lines, pipes, ...) whose
 * geometry is rebuilt only for chunks whose dependency layers changed.
 */
import { Group, Mesh, type BufferGeometry, type Material } from 'three';
import type { CellsChanged, ClientWorld } from '../client/clientWorld';
import { CHUNK, chunkCount } from '../grid/grid';
import { HEIGHT_STEP } from './constants';
import { GeoBuilder, type GeoBuilderOptions, type V3 } from './geo';

export type RenderPass = 'surface' | 'underground';

export interface ChunkContext {
  world: ClientWorld;
  /** Chunk coordinates. */
  cx: number;
  cy: number;
  /** Tile bounds of the chunk: x0 <= x < x1, y0 <= y < y1. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /**
   * A fresh geometry builder for chunk geometry (see CHUNK_GEO); `opts` overrides those
   * defaults, e.g. `{ autoSurface: true }` for a layer whose parts should be outlined.
   */
  geo(opts?: GeoBuilderOptions): GeoBuilder;
  /** World Y of a tile corner. */
  cornerY(cornerX: number, cornerY: number): number;
  /** World Y of the centre of a tile (average of its corners). */
  tileY(x: number, y: number): number;
  /**
   * Adds a terrain-conforming quad covering tile (x, y), lifted by `lift` world units and
   * shrunk by `inset` tiles on every side.
   */
  tileQuad(g: GeoBuilder, x: number, y: number, color: number, lift?: number, inset?: number, glow?: number): void;
}

export interface ChunkLayerDef {
  /** Unique id, e.g. `terrain.surface`. */
  id: string;
  pass: RenderPass;
  /** Synced layer ids whose changes dirty this chunk layer (e.g. ['heights', 'surface']). */
  deps: string[];
  /** Also rebuild when structures inside the chunk are added, changed or removed. */
  structures?: boolean;
  /** Builds the chunk geometry in world coordinates, or null when the chunk has nothing to draw. */
  build(ctx: ChunkContext): BufferGeometry | null;
  /** Defaults to the shared city material. */
  material?: Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
  renderOrder?: number;
}

interface LayerState {
  def: ChunkLayerDef;
  meshes: Array<Mesh | null>;
  dirty: Uint8Array;
}

export class ChunkManager {
  readonly surface = new Group();
  readonly underground = new Group();
  private layers: LayerState[] = [];
  private byDep = new Map<string, LayerState[]>();
  private queue: Array<{ layer: LayerState; chunk: number }> = [];
  private n = 0;
  /** Number of chunk layer rebuilds performed (perf statistics). */
  rebuilds = 0;

  constructor(
    private readonly world: ClientWorld,
    private readonly defaultMaterial: Material,
    private readonly shadows: () => boolean,
    /** Level of detail crafted assets are appended at (see lod.ts). */
    private readonly lod: () => 0 | 1 = () => 0,
  ) {
    this.surface.name = 'chunks.surface';
    this.underground.name = 'chunks.underground';
    world.onLayer((id, cells) => this.onLayer(id, cells));
    world.onReset(() => this.resetAll());
    world.onStructures((patch) => {
      for (const s of [...patch.add, ...patch.chg]) this.markRectStructures(s.x, s.y, s.w, s.h);
      // Removed structures: their tiles also change in the `structure` layer, which dirties below.
    });
  }

  register(def: ChunkLayerDef): void {
    if (this.layers.some((l) => l.def.id === def.id)) throw new Error(`Chunk layer ${def.id} is already registered`);
    const state: LayerState = { def, meshes: [], dirty: new Uint8Array(0) };
    this.layers.push(state);
    const deps = def.structures ? [...def.deps, 'structure'] : def.deps;
    for (const dep of deps) {
      let list = this.byDep.get(dep);
      if (!list) this.byDep.set(dep, (list = []));
      if (!list.includes(state)) list.push(state);
    }
    if (this.world.size > 0) this.resetLayer(state);
  }

  /** Marks every chunk of one layer (or all layers) dirty. */
  invalidate(layerId?: string): void {
    for (const l of this.layers) {
      if (layerId && l.def.id !== layerId) continue;
      for (let c = 0; c < l.dirty.length; c++) this.mark(l, c);
    }
  }

  private resetAll(): void {
    this.n = chunkCount(this.world.size);
    this.queue = [];
    for (const l of this.layers) this.resetLayer(l);
  }

  private resetLayer(l: LayerState): void {
    this.n = chunkCount(this.world.size);
    for (const m of l.meshes) this.dispose(m);
    l.meshes = new Array<Mesh | null>(this.n * this.n).fill(null);
    l.dirty = new Uint8Array(this.n * this.n);
    for (let c = 0; c < l.dirty.length; c++) this.mark(l, c);
  }

  private dispose(m: Mesh | null | undefined): void {
    if (!m) return;
    m.parent?.remove(m);
    m.geometry.dispose();
  }

  private mark(l: LayerState, chunk: number): void {
    if (l.dirty[chunk] !== 0) return;
    l.dirty[chunk] = 1;
    this.queue.push({ layer: l, chunk });
  }

  private markTile(list: LayerState[], x: number, y: number): void {
    const n = this.n;
    const size = this.world.size;
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const cx = (x / CHUNK) | 0;
    const cy = (y / CHUNK) | 0;
    const lx = x % CHUNK;
    const ly = y % CHUNK;
    for (const l of list) {
      this.mark(l, cy * n + cx);
      // Neighbouring chunks draw edges that depend on this tile.
      if (lx === 0 && cx > 0) this.mark(l, cy * n + cx - 1);
      if (lx === CHUNK - 1 && cx < n - 1) this.mark(l, cy * n + cx + 1);
      if (ly === 0 && cy > 0) this.mark(l, (cy - 1) * n + cx);
      if (ly === CHUNK - 1 && cy < n - 1) this.mark(l, (cy + 1) * n + cx);
    }
  }

  private markRectStructures(x: number, y: number, w: number, h: number): void {
    const list = this.layers.filter((l) => l.def.structures);
    if (list.length === 0) return;
    for (let yy = y; yy < y + h; yy += Math.max(1, Math.min(h - 1, CHUNK))) {
      for (let xx = x; xx < x + w; xx += Math.max(1, Math.min(w - 1, CHUNK))) this.markTile(list, xx, yy);
    }
    this.markTile(list, x + w - 1, y + h - 1);
  }

  private onLayer(id: string, cells: CellsChanged): void {
    const list = this.byDep.get(id);
    if (!list || list.length === 0 || this.n === 0) return;
    if (cells === 'all') {
      for (const l of list) for (let c = 0; c < l.dirty.length; c++) this.mark(l, c);
      return;
    }
    const size = this.world.size;
    if (id === 'heights') {
      const s1 = size + 1;
      for (let k = 0; k < cells.length; k++) {
        const ci = cells[k]!;
        const cx = ci % s1;
        const cy = (ci / s1) | 0;
        // The four tiles around the corner, plus one more ring: the baked terrain occlusion of a
        // corner reads heights up to two corners away, also across a chunk border.
        for (let dy = -2; dy <= 1; dy++) for (let dx = -2; dx <= 1; dx++) this.markTile(list, cx + dx, cy + dy);
      }
      return;
    }
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k]!;
      this.markTile(list, i % size, (i / size) | 0);
    }
  }

  /** Number of chunk layers still waiting to be rebuilt. */
  get pending(): number {
    return this.queue.length;
  }

  /**
   * Rebuilds dirty chunk layers for at most `budgetMs` (at least one). Chunks near
   * (focusX, focusZ) are rebuilt first when many are waiting.
   */
  update(budgetMs: number, focusX: number, focusZ: number): void {
    if (this.queue.length === 0) return;
    if (this.queue.length > 24) {
      const n = this.n;
      const fx = focusX / CHUNK;
      const fz = focusZ / CHUNK;
      const dist = (c: number): number => Math.abs((c % n) + 0.5 - fx) + Math.abs(((c / n) | 0) + 0.5 - fz);
      this.queue.sort((a, b) => dist(b.chunk) - dist(a.chunk));
    } else {
      this.queue.reverse();
    }
    const start = performance.now();
    while (this.queue.length > 0) {
      const item = this.queue.pop()!;
      this.rebuild(item.layer, item.chunk);
      if (performance.now() - start > budgetMs) break;
    }
    if (this.queue.length <= 24) this.queue.reverse();
  }

  /** Rebuilds everything that is dirty, ignoring the frame budget (screenshots, tests). */
  flush(): void {
    while (this.queue.length > 0) {
      const item = this.queue.pop()!;
      this.rebuild(item.layer, item.chunk);
    }
  }

  private rebuild(l: LayerState, chunk: number): void {
    l.dirty[chunk] = 0;
    const world = this.world;
    const n = this.n;
    const cx = chunk % n;
    const cy = (chunk / n) | 0;
    const ctx = makeContext(world, cx, cy, this.lod());
    this.dispose(l.meshes[chunk]);
    l.meshes[chunk] = null;
    const geometry = l.def.build(ctx);
    this.rebuilds++;
    if (!geometry) return;
    const mesh = new Mesh(geometry, l.def.material ?? this.defaultMaterial);
    mesh.castShadow = (l.def.castShadow ?? false) && this.shadows();
    mesh.receiveShadow = l.def.receiveShadow ?? true;
    mesh.renderOrder = l.def.renderOrder ?? 0;
    mesh.matrixAutoUpdate = false;
    mesh.userData['castShadow'] = l.def.castShadow ?? false;
    (l.def.pass === 'underground' ? this.underground : this.surface).add(mesh);
    l.meshes[chunk] = mesh;
  }

  /** Applies the shadow quality setting to existing chunk meshes. */
  refreshShadows(): void {
    const on = this.shadows();
    for (const l of this.layers) for (const m of l.meshes) if (m) m.castShadow = on && Boolean(m.userData['castShadow']);
  }
}

/**
 * Builder defaults for chunk layers. They are built in world coordinates, so there is no
 * ground plane at a fixed Y; they are rebuilt while playing within a few milliseconds per
 * frame, so only the cheap per-part (`local`) occlusion is baked. No automatic outline
 * surfaces (raw terrain-following quads stay at id 0 and roads never get id edges) and no
 * automatic roof rims (no extra triangles on layers with thousands of small boxes).
 */
export const CHUNK_GEO: Readonly<GeoBuilderOptions> = { ground: null, bake: 'local', autoSurface: false, autoRim: false };

export function makeContext(world: ClientWorld, cx: number, cy: number, lod: 0 | 1 = 0): ChunkContext {
  const size = world.size;
  const x0 = cx * CHUNK;
  const y0 = cy * CHUNK;
  const cornerY = (x: number, y: number): number => world.cornerH(x, y) * HEIGHT_STEP;
  return {
    world,
    cx,
    cy,
    x0,
    y0,
    x1: Math.min(size, x0 + CHUNK),
    y1: Math.min(size, y0 + CHUNK),
    geo: (opts) => new GeoBuilder({ ...CHUNK_GEO, lod, ...opts }),
    cornerY,
    tileY: (x, y) => (cornerY(x, y) + cornerY(x + 1, y) + cornerY(x, y + 1) + cornerY(x + 1, y + 1)) / 4,
    tileQuad: (g, x, y, color, lift = 0.01, inset = 0, glow = 0) => {
      const hNW = cornerY(x, y);
      const hNE = cornerY(x + 1, y);
      const hSW = cornerY(x, y + 1);
      const hSE = cornerY(x + 1, y + 1);
      const at = (u: number, v: number): V3 => {
        // Bilinear height inside the tile keeps inset quads on the surface.
        const h = hNW * (1 - u) * (1 - v) + hNE * u * (1 - v) + hSW * (1 - u) * v + hSE * u * v;
        return [x + u, h + lift, y + v];
      };
      const a = at(inset, inset);
      const b = at(1 - inset, inset);
      const c = at(1 - inset, 1 - inset);
      const d = at(inset, 1 - inset);
      // Split along the diagonal that matches the terrain mesh (see terrainDiagonal).
      if (terrainDiagonal(hNW, hNE, hSW, hSE)) {
        g.tri(a, d, c, color, glow);
        g.tri(a, c, b, color, glow);
      } else {
        g.tri(a, d, b, color, glow);
        g.tri(b, d, c, color, glow);
      }
    },
  };
}

/**
 * Which diagonal a tile is split along: true = NW-SE, false = NE-SW. Every renderer
 * that draws on the terrain must use the same rule so surfaces never z-fight.
 */
export function terrainDiagonal(hNW: number, hNE: number, hSW: number, hSE: number): boolean {
  return Math.abs(hNW - hSE) <= Math.abs(hNE - hSW);
}
