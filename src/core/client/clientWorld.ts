/**
 * Client mirror of the simulation world: the same Grid layers (only the synced ones)
 * plus a mirror of the structures. It is updated from snapshots and diffs and tells
 * renderers which cells changed.
 */
import { Grid } from '../grid/grid';
import type { LayerData, LayerType } from '../grid/layers';
import { StructureDefs, type Structure } from '../grid/structures';
import type { DiffMsg, LayerPatch, SnapshotMsg, StructurePatch } from '../worker/protocol';

export type CellsChanged = 'all' | ArrayLike<number>;
export type LayerListener = (layerId: string, cells: CellsChanged) => void;
export type StructureListener = (patch: StructurePatch) => void;

function typeOf(data: LayerData): LayerType {
  if (data instanceof Uint8Array) return 'u8';
  if (data instanceof Uint16Array) return 'u16';
  if (data instanceof Int16Array) return 'i16';
  if (data instanceof Int32Array) return 'i32';
  return 'f32';
}

export class ClientWorld extends Grid {
  readonly structures = new Map<number, Structure>();
  readonly defs = new StructureDefs();
  /** Bumped on every snapshot (new map / load). */
  generation = 0;
  private layerListeners: LayerListener[] = [];
  private structureListeners: StructureListener[] = [];
  private resetListeners: Array<(reason: SnapshotMsg['reason']) => void> = [];

  /** Called when cells of a synced layer change. */
  onLayer(fn: LayerListener): void {
    this.layerListeners.push(fn);
  }
  /** Called when structures are added, changed or removed (not on snapshots: use onReset). */
  onStructures(fn: StructureListener): void {
    this.structureListeners.push(fn);
  }
  /** Called after a snapshot replaced the whole world (init, new city, load). */
  onReset(fn: (reason: SnapshotMsg['reason']) => void): void {
    this.resetListeners.push(fn);
  }

  /**
   * Adds client-only structures and tells the views about them. Used by the gallery scene, which
   * shows every model without a simulation behind it; never called while playing.
   */
  showStructures(list: Structure[]): void {
    for (const s of list) this.structures.set(s.id, s);
    const patch: StructurePatch = { add: list, chg: [], del: [] };
    for (const fn of this.structureListeners) fn(patch);
  }

  structureAt(i: number): Structure | undefined {
    const id = this.structure.data[i] ?? 0;
    return id ? this.structures.get(id) : undefined;
  }

  applySnapshot(msg: SnapshotMsg): void {
    this.reset(msg.state.size, msg.state.seaLevel);
    for (const p of msg.layers) this.applyPatch(p, false);
    this.structures.clear();
    for (const s of msg.structures) this.structures.set(s.id, s);
    this.generation++;
    for (const fn of this.resetListeners) fn(msg.reason);
  }

  applyDiff(msg: DiffMsg): void {
    this.seaLevel = msg.state.seaLevel;
    for (const p of msg.layers) this.applyPatch(p, true);
    const patch = msg.structures;
    if (patch) {
      for (const id of patch.del) this.structures.delete(id);
      for (const s of patch.add) this.structures.set(s.id, s);
      for (const s of patch.chg) this.structures.set(s.id, s);
      for (const fn of this.structureListeners) fn(patch);
    }
  }

  private applyPatch(p: LayerPatch, notify: boolean): void {
    let layer = this.layers.get(p.id);
    if (!layer) {
      const sample = p.all ?? p.val;
      if (!sample) return;
      const corner = p.all ? p.all.length === (this.size + 1) * (this.size + 1) : false;
      layer = this.addLayer({ id: p.id, type: typeOf(sample), sync: true, corner });
    }
    if (p.all) {
      if (p.all.length === layer.data.length) layer.data.set(p.all as ArrayLike<number>);
      if (notify) for (const fn of this.layerListeners) fn(p.id, 'all');
    } else if (p.idx && p.val) {
      const data = layer.data;
      const idx = p.idx;
      const val = p.val;
      for (let k = 0; k < idx.length; k++) data[idx[k]!] = val[k] ?? 0;
      if (notify) for (const fn of this.layerListeners) fn(p.id, idx);
    }
  }
}
