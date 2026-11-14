/**
 * Instanced model pools. One InstancedMesh per model key and map region, with
 * automatic growth and O(1) add / remove. Used for buildings, trees, vehicles, props.
 *
 * A model's geometry is built once per key and level of detail and shared by every region.
 * `setLod()` swaps the geometry of the pools between the near and the far version without
 * touching their instances, and `invalidate()` rebuilds geometries in place (a crafted asset
 * arrived, the model set was switched), again keeping every instance and handle valid.
 */
import { DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Sphere, Vector3, type BufferGeometry, type Color, type Material, type Matrix4 } from 'three';

export class InstancePool {
  mesh: InstancedMesh;
  private capacity: number;
  private slotOf = new Map<number, number>();
  private handleAt: number[] = [];
  private nextHandle = 1;
  private usesColor = false;

  constructor(
    readonly key: string,
    private geometry: BufferGeometry,
    private readonly material: Material,
    private readonly parent: Group,
    private readonly opts: { castShadow: boolean; receiveShadow: boolean; bounds: Sphere | null },
    capacity = 16,
    /** Key of the model (the pool key without its region). */
    readonly model: string = key,
    /** Landmark pools keep their near geometry longer than mass pools (see InstancePools.setLod). */
    readonly hero: boolean = false,
  ) {
    this.capacity = capacity;
    this.mesh = this.makeMesh(capacity);
  }

  private makeMesh(capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(this.geometry, this.material, capacity);
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.castShadow = this.opts.castShadow;
    mesh.receiveShadow = this.opts.receiveShadow;
    mesh.userData['castShadow'] = this.opts.castShadow;
    if (this.opts.bounds) mesh.boundingSphere = this.opts.bounds.clone();
    else mesh.frustumCulled = false;
    this.parent.add(mesh);
    return mesh;
  }

  get count(): number {
    return this.handleAt.length;
  }

  /** Swaps the geometry (another level of detail, a rebuilt model); instances stay as they are. */
  setGeometry(geometry: BufferGeometry, bounds?: Sphere | null): void {
    this.geometry = geometry;
    this.mesh.geometry = geometry;
    if (bounds !== undefined) {
      this.opts.bounds = bounds;
      if (bounds) this.mesh.boundingSphere = bounds.clone();
    }
  }

  /** Adds an instance and returns its handle. */
  add(matrix: Matrix4, tint?: Color): number {
    if (this.handleAt.length >= this.capacity) this.grow();
    const slot = this.handleAt.length;
    const handle = this.nextHandle++;
    this.handleAt.push(handle);
    this.slotOf.set(handle, slot);
    this.mesh.setMatrixAt(slot, matrix);
    if (tint) {
      this.usesColor = true;
      this.mesh.setColorAt(slot, tint);
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
    this.mesh.count = this.handleAt.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    return handle;
  }

  setMatrix(handle: number, matrix: Matrix4): void {
    const slot = this.slotOf.get(handle);
    if (slot === undefined) return;
    this.mesh.setMatrixAt(slot, matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  setTint(handle: number, tint: Color): void {
    const slot = this.slotOf.get(handle);
    if (slot === undefined) return;
    this.usesColor = true;
    this.mesh.setColorAt(slot, tint);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  remove(handle: number): void {
    const slot = this.slotOf.get(handle);
    if (slot === undefined) return;
    const last = this.handleAt.length - 1;
    if (slot !== last) {
      const moved = this.handleAt[last]!;
      const m = this.mesh.instanceMatrix.array;
      m.copyWithin(slot * 16, last * 16, last * 16 + 16);
      const c = this.mesh.instanceColor?.array;
      if (c) c.copyWithin(slot * 3, last * 3, last * 3 + 3);
      this.handleAt[slot] = moved;
      this.slotOf.set(moved, slot);
    }
    this.handleAt.pop();
    this.slotOf.delete(handle);
    this.mesh.count = this.handleAt.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.handleAt = [];
    this.slotOf.clear();
    this.mesh.count = 0;
  }

  private grow(): void {
    const old = this.mesh;
    this.capacity *= 2;
    const mesh = this.makeMesh(this.capacity);
    mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    if (this.usesColor && old.instanceColor) {
      const colors = new Float32Array(this.capacity * 3).fill(1);
      colors.set(old.instanceColor.array);
      mesh.instanceColor = new InstancedBufferAttribute(colors, 3);
    }
    mesh.count = old.count;
    mesh.castShadow = old.castShadow;
    old.parent?.remove(old);
    old.dispose();
    this.mesh = mesh;
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.dispose();
  }
}

export interface PoolOptions {
  material?: Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Map region (in 32-tile cells) the pool's instances live in, enabling frustum culling. */
  region?: readonly [number, number];
  /** A landmark: keeps its near level of detail on `medium` quality at the normal zoom. */
  hero?: boolean;
}

export const REGION = 32;

/** Builds a model's geometry at a level of detail (0 near, 1 far). Builders without levels ignore it. */
export type GeometryBuilder = (lod: 0 | 1) => BufferGeometry;

interface ModelEntry {
  build: GeometryBuilder;
  /** Built geometries by level; both slots hold the same geometry when the model has no levels. */
  lods: [BufferGeometry | null, BufferGeometry | null];
}

function trianglesOf(g: BufferGeometry): number {
  return (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3;
}

export class InstancePools {
  readonly group = new Group();
  private pools = new Map<string, InstancePool>();
  private models = new Map<string, ModelEntry>();
  /** Level of detail of mass pools and of hero pools. */
  private lods: [0 | 1, 0 | 1] = [0, 0];

  constructor(
    private readonly defaultMaterial: Material,
    private readonly shadows: () => boolean,
  ) {
    this.group.name = 'instances';
  }

  private geometryOf(key: string, lod: 0 | 1): BufferGeometry {
    const entry = this.models.get(key)!;
    let g = entry.lods[lod];
    if (!g) {
      g = entry.build(lod);
      entry.lods[lod] = g;
      // A model without crafted assets looks the same at both levels: build it once.
      if (!g.userData['lodVaries']) entry.lods[lod === 0 ? 1 : 0] = g;
    }
    return g;
  }

  private boundsOf(geometry: BufferGeometry, region: readonly [number, number] | undefined): Sphere | null {
    if (!region) return null;
    const r = geometry.boundingSphere?.radius ?? 2;
    return new Sphere(new Vector3((region[0] + 0.5) * REGION, 6, (region[1] + 0.5) * REGION), REGION * 0.75 + r + 12);
  }

  /**
   * Returns the pool for a model key (and region), creating it on first use. The
   * geometry is built once per key and level of detail and shared by every region.
   */
  get(key: string, build: GeometryBuilder, opts: PoolOptions = {}): InstancePool {
    const full = opts.region ? `${key}@${opts.region[0]},${opts.region[1]}` : key;
    let pool = this.pools.get(full);
    if (pool) return pool;
    if (!this.models.has(key)) this.models.set(key, { build, lods: [null, null] });
    const hero = opts.hero ?? false;
    const geometry = this.geometryOf(key, this.lods[hero ? 1 : 0]);
    pool = new InstancePool(
      full,
      geometry,
      opts.material ?? this.defaultMaterial,
      this.group,
      {
        castShadow: (opts.castShadow ?? true) && this.shadows(),
        receiveShadow: opts.receiveShadow ?? true,
        bounds: this.boundsOf(geometry, opts.region),
      },
      16,
      key,
      hero,
    );
    pool.mesh.userData['castShadow'] = opts.castShadow ?? true;
    pool.mesh.userData['region'] = opts.region ?? null;
    this.pools.set(full, pool);
    return pool;
  }

  /** Removes every instance of every pool whose key starts with `prefix` (keeps geometries). */
  clear(prefix = ''): void {
    for (const [key, pool] of this.pools) {
      if (!key.startsWith(prefix)) continue;
      pool.dispose();
      this.pools.delete(key);
    }
  }

  /** Gives every pool the geometry of its current level of detail. */
  private refreshGeometries(only?: (pool: InstancePool) => boolean): void {
    for (const pool of this.pools.values()) {
      if (only && !only(pool)) continue;
      const g = this.geometryOf(pool.model, this.lods[pool.hero ? 1 : 0]);
      if (pool.mesh.geometry === g) continue;
      const region = pool.mesh.userData['region'] as readonly [number, number] | null;
      pool.setGeometry(g, region ? this.boundsOf(g, region) : undefined);
    }
  }

  /**
   * Chooses the level of detail of mass pools (zone buildings, props) and of hero pools
   * (landmarks). Swapping is cheap: an InstancedMesh changes geometry without touching instances.
   */
  setLod(mass: 0 | 1, hero: 0 | 1 = mass): void {
    if (this.lods[0] === mass && this.lods[1] === hero) return;
    this.lods = [mass, hero];
    this.refreshGeometries();
  }

  /** Current level of detail: [mass pools, hero pools]. */
  get lod(): readonly [0 | 1, 0 | 1] {
    return this.lods;
  }

  /**
   * Drops the cached geometry of every model whose key starts with `prefix` and rebuilds the
   * ones in use, in place: pools, instances and handles stay valid. Called when a crafted asset
   * arrives or the model set is switched, because the same key then builds a different model.
   */
  invalidate(prefix = ''): void {
    const old: BufferGeometry[] = [];
    for (const [key, entry] of this.models) {
      if (!key.startsWith(prefix)) continue;
      for (const g of entry.lods) if (g && !old.includes(g)) old.push(g);
      entry.lods = [null, null];
    }
    if (old.length === 0) return;
    this.refreshGeometries((pool) => pool.model.startsWith(prefix));
    for (const g of old) g.dispose();
  }

  refreshShadows(): void {
    const on = this.shadows();
    for (const pool of this.pools.values()) pool.mesh.castShadow = on && Boolean(pool.mesh.userData['castShadow']);
  }

  /** Total instance count (perf statistics). */
  get instanceCount(): number {
    let n = 0;
    for (const p of this.pools.values()) n += p.count;
    return n;
  }

  /**
   * Scene cost of the instanced models as they are drawn now: triangles summed over all
   * instances, the number of pools (draw calls per pass at most) and of distinct models.
   * `prefix` limits the count to pool keys starting with it.
   */
  cost(prefix = ''): { triangles: number; instances: number; pools: number; models: number } {
    let triangles = 0;
    let instances = 0;
    let pools = 0;
    const models = new Set<string>();
    for (const pool of this.pools.values()) {
      if (!pool.model.startsWith(prefix) || pool.count === 0) continue;
      triangles += trianglesOf(pool.mesh.geometry) * pool.count;
      instances += pool.count;
      pools++;
      models.add(pool.model);
    }
    return { triangles, instances, pools, models: models.size };
  }
}
