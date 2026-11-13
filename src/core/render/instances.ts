/**
 * Instanced model pools. One InstancedMesh per model key and map region, with
 * automatic growth and O(1) add / remove. Used for buildings, trees, vehicles, props.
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
    private readonly geometry: BufferGeometry,
    private readonly material: Material,
    private readonly parent: Group,
    private readonly opts: { castShadow: boolean; receiveShadow: boolean; bounds: Sphere | null },
    capacity = 16,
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
}

export const REGION = 32;

export class InstancePools {
  readonly group = new Group();
  private pools = new Map<string, InstancePool>();
  private geometries = new Map<string, BufferGeometry>();

  constructor(
    private readonly defaultMaterial: Material,
    private readonly shadows: () => boolean,
  ) {
    this.group.name = 'instances';
  }

  /**
   * Returns the pool for a model key (and region), creating it on first use. The
   * geometry is built once per key and shared by every region.
   */
  get(key: string, build: () => BufferGeometry, opts: PoolOptions = {}): InstancePool {
    const full = opts.region ? `${key}@${opts.region[0]},${opts.region[1]}` : key;
    let pool = this.pools.get(full);
    if (pool) return pool;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = build();
      this.geometries.set(key, geometry);
    }
    let bounds: Sphere | null = null;
    if (opts.region) {
      const r = geometry.boundingSphere?.radius ?? 2;
      bounds = new Sphere(
        new Vector3((opts.region[0] + 0.5) * REGION, 6, (opts.region[1] + 0.5) * REGION),
        REGION * 0.75 + r + 12,
      );
    }
    pool = new InstancePool(full, geometry, opts.material ?? this.defaultMaterial, this.group, {
      castShadow: (opts.castShadow ?? true) && this.shadows(),
      receiveShadow: opts.receiveShadow ?? true,
      bounds,
    });
    pool.mesh.userData['castShadow'] = opts.castShadow ?? true;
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
}
