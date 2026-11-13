/**
 * Surface kinds: what physically occupies the ground slot of a tile.
 * core/ defines only the three generic kinds; slices register their own
 * (road, rail, power line, ...) with the stable ids listed in SPEC.md section 2.
 */
export const SURFACE_NONE = 0;
export const SURFACE_STRUCTURE = 1;
export const SURFACE_RUBBLE = 2;

export interface SurfaceKind {
  /** Stable numeric id stored in the `surface` layer and in save files. */
  id: number;
  /** e.g. `transport.road` */
  key: string;
  /** Owning slice key. */
  owner: string;
  name: string;
  /** Cost to bulldoze one tile of this kind. */
  bulldozeCost: number;
  /** Other linear networks may be built across this kind (the owner keeps its own layer). */
  crossable?: boolean;
  /** 0..100: how readily fire spreads onto this kind. */
  flammability?: number;
  /** Power flows through this kind. */
  conductive?: boolean;
}

export class SurfaceKinds {
  private byId = new Map<number, SurfaceKind>();
  private byKeyMap = new Map<string, SurfaceKind>();

  constructor() {
    this.define({ id: SURFACE_NONE, key: 'core.none', owner: 'core', name: 'Open land', bulldozeCost: 0 });
    this.define({
      id: SURFACE_STRUCTURE,
      key: 'core.structure',
      owner: 'core',
      name: 'Building',
      bulldozeCost: 0,
      conductive: true,
    });
    this.define({ id: SURFACE_RUBBLE, key: 'core.rubble', owner: 'core', name: 'Rubble', bulldozeCost: 1 });
  }

  define(kind: SurfaceKind): void {
    const existing = this.byId.get(kind.id);
    if (existing) {
      if (existing.key !== kind.key) {
        throw new Error(`Surface id ${kind.id} is already used by ${existing.key} (wanted by ${kind.key})`);
      }
      return;
    }
    this.byId.set(kind.id, kind);
    this.byKeyMap.set(kind.key, kind);
  }

  get(id: number): SurfaceKind | undefined {
    return this.byId.get(id);
  }

  byKey(key: string): SurfaceKind | undefined {
    return this.byKeyMap.get(key);
  }

  all(): SurfaceKind[] {
    return [...this.byId.values()];
  }
}
