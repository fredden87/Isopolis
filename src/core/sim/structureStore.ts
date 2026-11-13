/** Simulation-side structure store: placement, removal, lookup, dirty tracking. */
import type { EventBus } from '../bus/events';
import type { Grid } from '../grid/grid';
import { checkFootprint } from '../grid/placement';
import {
  StructureDefs,
  type RemoveReason,
  type Structure,
  type StructureDef,
  type StructureInit,
} from '../grid/structures';
import { SURFACE_NONE, SURFACE_RUBBLE, SURFACE_STRUCTURE } from '../grid/surface';
import { CoreEvents } from './contracts';

export type PlacementValidator = (def: StructureDef, x: number, y: number) => string | null;

export interface StructureDirty {
  add: Structure[];
  chg: Structure[];
  del: number[];
}

export class StructureStore {
  readonly defs = new StructureDefs();
  private map = new Map<number, Structure>();
  private owners = new Map<string, Set<Structure>>();
  private categories = new Map<string, Set<Structure>>();
  private validators = new Map<string, PlacementValidator>();
  private locks = new Map<string, string>();
  private nextId = 1;
  private added = new Set<number>();
  private changed = new Set<number>();
  private removed: number[] = [];
  /** Ids placed while a command journal is open (for undo). */
  journal: number[] | null = null;
  /** Bumped whenever a lock changes; SimCore republishes the lock read model. */
  locksVersion = 0;

  constructor(
    private readonly world: Grid,
    private readonly events: EventBus,
    private readonly now: () => number,
  ) {}

  define(defs: StructureDef | readonly StructureDef[]): void {
    this.defs.define(defs);
  }
  def(key: string): StructureDef {
    return this.defs.need(key);
  }

  /** Adds a slice-specific placement rule for one def (runs after the generic checks). */
  setValidator(key: string, fn: PlacementValidator): void {
    this.validators.set(key, fn);
  }

  /** Locks (reason) or unlocks (null) a def beyond its unlock year, e.g. "Needs 30,000 residents". */
  setLock(key: string, reason: string | null): void {
    const cur = this.locks.get(key) ?? null;
    if (cur === reason) return;
    if (reason === null) this.locks.delete(key);
    else this.locks.set(key, reason);
    this.locksVersion++;
  }
  lockOf(key: string): string | null {
    return this.locks.get(key) ?? null;
  }
  /** Drops every slice lock (new game / load); slices set theirs again on Reset or Rebuild. */
  clearLocks(): void {
    if (this.locks.size === 0) return;
    this.locks.clear();
    this.locksVersion++;
  }

  get count(): number {
    return this.map.size;
  }
  get(id: number): Structure | undefined {
    return this.map.get(id);
  }
  /** Structure occupying tile i, if any. */
  at(i: number): Structure | undefined {
    const id = this.world.structure.data[i] ?? 0;
    return id ? this.map.get(id) : undefined;
  }
  all(): IterableIterator<Structure> {
    return this.map.values();
  }
  /** Live set of a slice's structures (insertion ordered; do not mutate). */
  ofOwner(owner: string): ReadonlySet<Structure> {
    return this.owners.get(owner) ?? EMPTY;
  }
  /** Live set of structures whose def has this category. */
  ofCategory(category: string): ReadonlySet<Structure> {
    return this.categories.get(category) ?? EMPTY;
  }
  /** Structures with exactly this def key. */
  ofKey(key: string): Structure[] {
    const def = this.defs.get(key);
    if (!def) return [];
    const out: Structure[] = [];
    for (const s of this.ofOwner(def.owner)) if (s.key === key) out.push(s);
    return out;
  }

  /** Generic placement rules. Returns an error message or null. */
  check(key: string, x: number, y: number, w?: number, h?: number): string | null {
    const def = this.defs.get(key);
    if (!def) return `Unknown structure: ${key}`;
    const err = checkFootprint(this.world, def, x, y, w ?? def.w, h ?? def.h);
    if (err) return err;
    const v = this.validators.get(key);
    return v ? v(def, x, y) : null;
  }

  /**
   * Places a structure. Runs the generic checks unless `force` is set.
   * Returns the structure, or an error message.
   */
  place(key: string, x: number, y: number, init: StructureInit = {}, force = false): Structure | string {
    const def = this.defs.get(key);
    if (!def) return `Unknown structure: ${key}`;
    const w = init.w ?? def.w;
    const h = init.h ?? def.h;
    if (!force) {
      const err = this.check(key, x, y, w, h);
      if (err) return err;
    }
    const s: Structure = {
      id: this.nextId++,
      key,
      x,
      y,
      w,
      h,
      built: this.now(),
      level: init.level ?? 0,
      variant: init.variant ?? 0,
      state: init.state ?? 0,
      pop: init.pop ?? def.pop ?? 0,
      jobs: init.jobs ?? def.jobs ?? 0,
      powerUse: init.powerUse ?? def.powerUse ?? 0,
      waterUse: init.waterUse ?? def.waterUse ?? 0,
      hp: init.hp ?? 100,
      value: init.value ?? 0,
    };
    this.insert(s);
    const world = this.world;
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const i = yy * world.size + xx;
        world.surface.set(i, SURFACE_STRUCTURE);
        world.structure.set(i, s.id);
        world.trees.set(i, 0);
      }
    }
    this.added.add(s.id);
    if (this.journal) this.journal.push(s.id);
    this.events.emit(CoreEvents.StructureAdded, { id: s.id });
    return s;
  }

  /** Removes a structure. Leaves rubble for destructive reasons unless `rubble` says otherwise. */
  remove(id: number, reason: RemoveReason, rubble = reason === 'fire' || reason === 'disaster' || reason === 'decay'): boolean {
    const s = this.map.get(id);
    if (!s) return false;
    const world = this.world;
    for (let yy = s.y; yy < s.y + s.h; yy++) {
      for (let xx = s.x; xx < s.x + s.w; xx++) {
        const i = yy * world.size + xx;
        if ((world.structure.data[i] ?? 0) !== id) continue;
        world.structure.set(i, 0);
        world.surface.set(i, rubble ? SURFACE_RUBBLE : SURFACE_NONE);
      }
    }
    this.map.delete(id);
    const def = this.defs.get(s.key);
    if (def) {
      this.owners.get(def.owner)?.delete(s);
      this.categories.get(def.category)?.delete(s);
    }
    if (this.added.has(id)) this.added.delete(id);
    else this.removed.push(id);
    this.changed.delete(id);
    this.events.emit(CoreEvents.StructureRemoved, { structure: s, reason });
    return true;
  }

  /** Marks a structure as changed after mutating its fields (so the client mirror updates). */
  touch(s: Structure): void {
    if (!this.added.has(s.id)) this.changed.add(s.id);
  }

  /** Sets or clears state flags; touches the structure only when something changed. */
  setFlag(s: Structure, flag: number, on: boolean): void {
    const next = on ? s.state | flag : s.state & ~flag;
    if (next !== s.state) {
      s.state = next;
      this.touch(s);
    }
  }

  takeDirty(): StructureDirty | null {
    if (this.added.size === 0 && this.changed.size === 0 && this.removed.length === 0) return null;
    const add: Structure[] = [];
    const chg: Structure[] = [];
    for (const id of this.added) {
      const s = this.map.get(id);
      if (s) add.push({ ...s });
    }
    for (const id of this.changed) {
      const s = this.map.get(id);
      if (s) chg.push({ ...s });
    }
    const del = this.removed;
    this.added = new Set();
    this.changed = new Set();
    this.removed = [];
    return { add, chg, del };
  }

  /** Drops everything (new game / load). Tile layers are reset by the caller. */
  clear(): void {
    this.map.clear();
    this.owners.clear();
    this.categories.clear();
    this.nextId = 1;
    this.added = new Set();
    this.changed = new Set();
    this.removed = [];
    this.journal = null;
  }

  save(): { nextId: number; list: Structure[] } {
    return { nextId: this.nextId, list: [...this.map.values()].map((s) => ({ ...s })) };
  }

  /** Restores structures from a save. Tile layers come from the saved layers. Unknown defs are dropped. */
  load(data: { nextId: number; list: Structure[] }): void {
    this.clear();
    for (const raw of data.list) {
      if (!this.defs.get(raw.key)) {
        const world = this.world;
        for (let yy = raw.y; yy < raw.y + raw.h; yy++) {
          for (let xx = raw.x; xx < raw.x + raw.w; xx++) {
            const i = yy * world.size + xx;
            world.structure.data[i] = 0;
            world.surface.data[i] = SURFACE_NONE;
          }
        }
        continue;
      }
      this.insert({ ...raw });
    }
    this.nextId = Math.max(data.nextId, this.nextId);
  }

  private insert(s: Structure): void {
    this.map.set(s.id, s);
    const def = this.defs.need(s.key);
    let o = this.owners.get(def.owner);
    if (!o) this.owners.set(def.owner, (o = new Set()));
    o.add(s);
    let c = this.categories.get(def.category);
    if (!c) this.categories.set(def.category, (c = new Set()));
    c.add(s);
    if (s.id >= this.nextId) this.nextId = s.id + 1;
  }
}

const EMPTY: ReadonlySet<Structure> = new Set();
