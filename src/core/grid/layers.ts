/**
 * Tile layers: typed arrays with one cell per tile (or per corner).
 * Layers are the shared data schema of the world. Both the simulation and the
 * client mirror use them; the simulation additionally journals edits (for undo)
 * and tracks dirty cells (for the incremental diff protocol).
 */
/** How a bulk layer travels from the city server (see LayerSpec.sync). */
export type LayerSync = 'slow' | 'demand';

export type LayerType = 'u8' | 'u16' | 'i16' | 'i32' | 'f32';
export type LayerData = Uint8Array | Uint16Array | Int16Array | Int32Array | Float32Array;

export interface LayerSpec {
  /** Unique id, namespaced by the owning slice, e.g. `power.lines`. */
  id: string;
  type: LayerType;
  /** One cell per tile corner ((size+1)^2) instead of per tile. Only `heights` uses this. */
  corner?: boolean;
  /**
   * Mirror this layer to the client (incremental diffs). Default false. On the city server
   * (docs/MULTIPLAYER_SERVER_PLAN.md step 4.4) a bulk layer that is recomputed whole every month says
   * how it travels: `slow` goes to every client at most once a second; `demand` goes only to clients
   * that show it (an overlay), at most twice a second. A browser's own worker sends every synced
   * layer as before.
   */
  sync?: boolean | LayerSync;
  /** Include this layer in save files and the state hash. Default true. */
  persist?: boolean;
  /** Initial fill value after a reset. Default 0. */
  fill?: number;
}

export interface JournalEntry {
  layer: Layer;
  i: number;
  old: number;
}

export interface LayerHost {
  journal: JournalEntry[] | null;
}

export function allocLayer(type: LayerType, n: number): LayerData {
  switch (type) {
    case 'u8':
      return new Uint8Array(n);
    case 'u16':
      return new Uint16Array(n);
    case 'i16':
      return new Int16Array(n);
    case 'i32':
      return new Int32Array(n);
    case 'f32':
      return new Float32Array(n);
  }
}

export type DirtyCells = null | 'all' | number[];

export class Layer<T extends LayerData = LayerData> {
  /** Raw cells. Re-read this property after a world reset: the array is reallocated. */
  data: T;
  private mark = new Uint8Array(0);
  private list: number[] = [];
  private all = false;

  constructor(
    readonly spec: LayerSpec,
    private readonly host: LayerHost,
  ) {
    this.data = allocLayer(spec.type, 0) as T;
  }

  get id(): string {
    return this.spec.id;
  }

  /** Reallocates the layer for `n` cells and fills it with the spec's fill value. */
  resize(n: number): void {
    this.data = allocLayer(this.spec.type, n) as T;
    if (this.spec.fill) this.data.fill(this.spec.fill);
    this.mark = new Uint8Array(this.spec.sync ? n : 0);
    this.list = [];
    this.all = true;
  }

  get(i: number): number {
    return this.data[i] ?? 0;
  }

  /**
   * Journaled, dirty-tracked write. Command handlers must use this so that undo and
   * the client mirror stay correct. Returns true when the value changed.
   */
  set(i: number, v: number): boolean {
    const old = this.data[i];
    if (old === undefined || old === v) return false;
    const j = this.host.journal;
    if (j) j.push({ layer: this, i, old });
    this.data[i] = v;
    this.touch(i);
    return true;
  }

  /** Marks one cell dirty after a raw write to `data`. */
  touch(i: number): void {
    if (!this.spec.sync || this.all) return;
    if (this.mark[i] === 0) {
      this.mark[i] = 1;
      this.list.push(i);
      if (this.list.length > this.data.length >> 3) this.touchAll();
    }
  }

  /** Marks the whole layer dirty after a bulk scan wrote to `data` directly. */
  touchAll(): void {
    if (!this.spec.sync) return;
    this.all = true;
  }

  fill(v: number): void {
    this.data.fill(v);
    this.touchAll();
  }

  /** Returns and clears the dirty cells. Used by the worker host only. */
  takeDirty(): DirtyCells {
    if (!this.spec.sync) return null;
    if (this.all) {
      this.all = false;
      if (this.list.length) {
        this.mark.fill(0);
        this.list = [];
      }
      return 'all';
    }
    if (this.list.length === 0) return null;
    const out = this.list;
    for (const i of out) this.mark[i] = 0;
    this.list = [];
    return out;
  }
}
