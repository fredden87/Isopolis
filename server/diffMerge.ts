/**
 * The city's copy of what every client sees (docs/MULTIPLAYER_SERVER_PLAN.md step 1.4): the
 * latest snapshot with every diff since applied to it, plus what changed since the last broadcast.
 *
 *  - A joining client gets a snapshot built from the mirror: exactly the state the diff stream
 *    has reached, so it continues with the next broadcast.
 *  - The worker's diffs (up to ~15 a second, more at Warp) are coalesced: layer cells merged by
 *    index, structure add / change / delete folded per id, the latest state and models, the events
 *    in order. `takeDiff()` builds one diff from the mirror's current values, which the city encodes
 *    once and sends to every client.
 *
 * Every buffer is bounded: dirty cells by the layer size (a layer with many dirty cells is sent
 * whole), structures by the city, events by MAX_EVENTS per broadcast.
 */
import type { LayerData } from '../src/core/grid/layers';
import type { Structure } from '../src/core/grid/structures';
import type { DiffMsg, LayerPatch, SimState, SnapshotMsg, StructurePatch } from '../src/core/worker/protocol';

/** Events kept between two broadcasts (notices, month starts); older ones are dropped first. */
export const MAX_EVENTS = 256;
/**
 * Bulk layers recomputed whole every in-game month (dozens of times a second at Warp) are sent
 * less often (step 4.4, measured): `slow` ones to everyone at most every SLOW_MS, `demand` ones
 * (overlays) at most every DEMAND_MS and only to clients that show them. Read models (budget,
 * graphs, spending) at most every MODELS_MS: every command changes some of them, and at 60 commands
 * a second they were most of the bytes (measured).
 */
export const SLOW_MS = 1000;
export const DEMAND_MS = 500;
export const MODELS_MS = 500;
export type LayerClass = 'slow' | 'demand';

function cloneLayer(data: LayerData): LayerData {
  return data.slice() as LayerData;
}

export class CityMirror {
  state: SimState | null = null;
  readonly layers = new Map<string, LayerData>();
  readonly structures = new Map<number, Structure>();
  readonly models = new Map<string, unknown>();
  /** Bumped on every snapshot (a new city, a load). */
  generation = 0;
  /** Bulk layers and how they travel (from the worker's snapshot). */
  classes = new Map<string, LayerClass>();
  private lastSent = new Map<string, number>();
  private modelsAt = -Infinity;

  private dirtyLayers = new Map<string, 'all' | Set<number>>();
  /** Structures touched since the last broadcast, and whether clients had them then. */
  private touched = new Map<number, boolean>();
  private dirtyModels = new Set<string>();
  private events: Array<[string, unknown]> = [];
  private stateChanged = false;

  get ready(): boolean {
    return this.state !== null;
  }

  /** Replaces everything (the worker's snapshot). Pending changes are dropped: clients get this snapshot. */
  applySnapshot(msg: SnapshotMsg): void {
    this.state = msg.state;
    this.layers.clear();
    for (const p of msg.layers) if (p.all) this.layers.set(p.id, cloneLayer(p.all));
    this.structures.clear();
    for (const s of msg.structures) this.structures.set(s.id, s);
    this.models.clear();
    for (const [k, v] of msg.models) this.models.set(k, v);
    this.classes = new Map(Object.entries(msg.classes ?? {}));
    this.lastSent.clear();
    this.generation++;
    this.clearPending();
  }

  /** Applies one of the worker's diffs and remembers what changed. */
  applyDiff(msg: DiffMsg): void {
    this.state = msg.state;
    this.stateChanged = true;
    for (const p of msg.layers) this.applyLayer(p);
    const patch = msg.structures;
    if (patch) {
      for (const id of patch.del) {
        this.touch(id);
        this.structures.delete(id);
      }
      for (const s of [...patch.add, ...patch.chg]) {
        this.touch(s.id);
        this.structures.set(s.id, s);
      }
    }
    for (const [k, v] of msg.models) {
      this.models.set(k, v);
      this.dirtyModels.add(k);
    }
    for (const e of msg.events) this.events.push(e);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  private touch(id: number): void {
    if (!this.touched.has(id)) this.touched.set(id, this.structures.has(id));
  }

  private applyLayer(p: LayerPatch): void {
    if (p.all) {
      const cur = this.layers.get(p.id);
      if (cur && cur.length === p.all.length) cur.set(p.all as ArrayLike<number>);
      else this.layers.set(p.id, cloneLayer(p.all));
      this.dirtyLayers.set(p.id, 'all');
      return;
    }
    const data = this.layers.get(p.id);
    if (!data || !p.idx || !p.val) return;
    const idx = p.idx;
    const val = p.val;
    const n = Math.min(idx.length, val.length);
    let dirty = this.dirtyLayers.get(p.id);
    if (dirty === undefined) this.dirtyLayers.set(p.id, (dirty = new Set<number>()));
    for (let k = 0; k < n; k++) {
      const i = idx[k]!;
      if (i >= data.length) continue;
      data[i] = val[k]!;
      if (dirty !== 'all') dirty.add(i);
    }
    // Most of the layer changed: send it whole (also bounds the set).
    if (dirty !== 'all' && dirty.size * 4 > data.length) this.dirtyLayers.set(p.id, 'all');
  }

  /** True when something changed since the last broadcast. */
  get pending(): boolean {
    return this.stateChanged || this.dirtyLayers.size > 0 || this.touched.size > 0 || this.dirtyModels.size > 0 || this.events.length > 0;
  }

  /** Ids of the `demand` layers (overlays). */
  get demandLayers(): string[] {
    return [...this.classes].filter(([, c]) => c === 'demand').map(([id]) => id);
  }

  /**
   * The coalesced diff of everything since the last broadcast that is due (null when nothing is).
   * Bulk layers and read models that are not due yet stay pending.
   */
  takeDiff(now = performance.now()): DiffMsg | null {
    if (!this.pending || !this.state) return null;
    const layers: LayerPatch[] = [];
    for (const [id, dirty] of [...this.dirtyLayers]) {
      const data = this.layers.get(id);
      if (!data) {
        this.dirtyLayers.delete(id);
        continue;
      }
      const cls = this.classes.get(id);
      if (cls) {
        const wait = cls === 'slow' ? SLOW_MS : DEMAND_MS;
        if (now - (this.lastSent.get(id) ?? -Infinity) < wait) continue;
        this.lastSent.set(id, now);
      }
      this.dirtyLayers.delete(id);
      if (dirty === 'all') {
        layers.push({ id, all: data });
        continue;
      }
      const idx = Uint32Array.from([...dirty].sort((a, b) => a - b));
      const val = new (data.constructor as new (n: number) => LayerData)(idx.length);
      for (let k = 0; k < idx.length; k++) val[k] = data[idx[k]!]!;
      layers.push({ id, idx, val });
    }
    let structures: StructurePatch | null = null;
    if (this.touched.size > 0) {
      structures = { add: [], chg: [], del: [] };
      for (const [id, had] of this.touched) {
        const s = this.structures.get(id);
        if (s && had) structures.chg.push(s);
        else if (s) structures.add.push(s);
        else if (had) structures.del.push(id);
      }
    }
    let models: Array<[string, unknown]> = [];
    if (this.dirtyModels.size > 0 && now - this.modelsAt >= MODELS_MS) {
      models = [...this.dirtyModels].map((k) => [k, this.models.get(k)]);
      this.dirtyModels = new Set();
      this.modelsAt = now;
    }
    if (!this.stateChanged && layers.length === 0 && !structures && models.length === 0 && this.events.length === 0) return null;
    const diff: DiffMsg = { t: 'diff', state: this.state, layers, structures, models, events: this.events };
    this.touched = new Map();
    this.events = [];
    this.stateChanged = false;
    return diff;
  }

  /**
   * A snapshot of the mirror (for a joining client), with the `demand` layers in `view` only.
   * Call `takeDiff()` first and send it to everyone. Pending bulk layers are in it already: a client
   * may get one of them again later, as a whole layer (idempotent).
   */
  snapshot(reason: SnapshotMsg['reason'], view: ReadonlySet<string> | null = null): SnapshotMsg {
    if (!this.state) throw new Error('The city has no state yet');
    const layers: LayerPatch[] = [...this.layers].filter(([id]) => this.classes.get(id) !== 'demand' || (view?.has(id) ?? false)).map(([id, data]) => ({ id, all: data }));
    return { t: 'snapshot', reason, state: this.state, layers, structures: [...this.structures.values()], models: [...this.models] };
  }

  /** The whole layers of `ids` now (a client started showing an overlay). */
  layersNow(ids: Iterable<string>): LayerPatch[] {
    const out: LayerPatch[] = [];
    for (const id of ids) {
      const data = this.layers.get(id);
      if (data) out.push({ id, all: data });
    }
    return out;
  }

  private clearPending(): void {
    this.dirtyLayers = new Map();
    this.touched = new Map();
    this.dirtyModels = new Set();
    this.events = [];
    this.stateChanged = false;
  }
}
