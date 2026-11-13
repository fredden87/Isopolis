/** Simulation-side store of read models published for the client UI. */
import type { ModelDef } from '../bus/queries';

export class ReadModels {
  private values = new Map<string, unknown>();
  private dirty = new Set<string>();

  /** Publishes a read model. The value must be structured-cloneable; pass a fresh object each time. */
  set<T>(def: ModelDef<T>, value: T): void {
    this.values.set(def.key, value);
    this.dirty.add(def.key);
  }
  get<T>(def: ModelDef<T>): T | undefined {
    return this.values.get(def.key) as T | undefined;
  }
  takeDirty(): Array<[string, unknown]> {
    if (this.dirty.size === 0) return [];
    const out: Array<[string, unknown]> = [];
    for (const k of this.dirty) out.push([k, this.values.get(k)]);
    this.dirty.clear();
    return out;
  }
  all(): Array<[string, unknown]> {
    this.dirty.clear();
    return [...this.values.entries()];
  }
}
