/**
 * Structures: everything that occupies a rectangular footprint (plants, services,
 * zone buildings, parks, ...). This file is the shared data schema; the simulation
 * store lives in core/sim/structureStore.ts and the client keeps a mirror.
 */

/** Structure state bit flags. */
export const S_CONSTRUCTING = 1;
export const S_ABANDONED = 2;
export const S_NO_POWER = 4;
export const S_NO_WATER = 8;
export const S_BURNING = 16;
/** Not operating (unfunded, failed, flooded, ...). */
export const S_DISABLED = 32;
export const S_NO_ACCESS = 64;

export interface StructureDef {
  /** Unique key, namespaced by slice: `power.coal`, `services.police`, `zoning.res`. */
  key: string;
  /** Owning slice key. */
  owner: string;
  name: string;
  /** Free-form grouping used by tools, the query tool and scans (`plant`, `service`, `zone`, `park`, ...). */
  category: string;
  /** Default footprint in tiles. */
  w: number;
  h: number;
  /** Build cost in credits (¤). */
  cost: number;
  /** First calendar year the player may build it. */
  unlockYear?: number;
  /** Monthly upkeep at 100% funding. */
  maintenance?: number;
  /** Treasury / budget department: `power`, `water`, `transit`, `police`, `fire`, `health`, `education`, `parks`, `build`. */
  budget?: string;
  /** Default power draw (kW) and water draw (kL/month) of an instance. */
  powerUse?: number;
  waterUse?: number;
  /**
   * Water only becomes essential from this `Structure.level` on: below it a dry structure
   * still carries S_NO_WATER but shows no warning icon. Default 0 (always essential).
   */
  needsWaterFromLevel?: number;
  /** Default residents / jobs of an instance. */
  pop?: number;
  jobs?: number;
  /** Air pollution emitted (0..255 at the footprint, spreading outward). */
  pollution?: number;
  /** Land value effect (+/-) within landValueRadius tiles. */
  landValue?: number;
  landValueRadius?: number;
  /** Crime effect (+ attracts, - deters) within crimeRadius tiles. */
  crime?: number;
  crimeRadius?: number;
  /** 0..100: how readily it catches fire. Default 40. */
  flammability?: number;
  /** Requires a level footprint. Default true. */
  needsFlat?: boolean;
  /** `land` (default) or `coast` (on land, touching water). */
  placement?: 'land' | 'coast';
  /** Conducts electricity to neighbours. Default true. */
  conductive?: boolean;
  /** The player cannot bulldoze it directly (default false). */
  protected?: boolean;
  /** One-line description for tooltips and the query tool. */
  blurb?: string;
  /** Slice-specific numbers (capacity, radius, lifespan, ...). */
  meta?: Record<string, number>;
  /** Slice-specific labels. */
  tags?: string[];
}

export interface Structure {
  id: number;
  /** StructureDef key. */
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Tick at which it was placed. */
  built: number;
  /** Slice-defined: density level, upgrade tier, ... */
  level: number;
  /** Slice-defined visual variant. */
  variant: number;
  /** S_* bit flags. */
  state: number;
  /** Residents living here. */
  pop: number;
  /** Jobs offered here. */
  jobs: number;
  /** Power draw in kW. */
  powerUse: number;
  /** Water draw in kL per month. */
  waterUse: number;
  /** 0..100 */
  hp: number;
  /** Slice-defined extra number (capacity used, age, ...). */
  value: number;
}

export type StructureInit = Partial<
  Pick<Structure, 'w' | 'h' | 'level' | 'variant' | 'state' | 'pop' | 'jobs' | 'powerUse' | 'waterUse' | 'hp' | 'value'>
>;

export type RemoveReason = 'bulldoze' | 'fire' | 'disaster' | 'replace' | 'decay' | 'undo';

/** Registry of structure definitions. Slices define the same defs on the sim and on the client. */
export class StructureDefs {
  private defs = new Map<string, StructureDef>();

  define(defs: StructureDef | readonly StructureDef[]): void {
    const list = Array.isArray(defs) ? (defs as readonly StructureDef[]) : [defs as StructureDef];
    for (const d of list) {
      if (this.defs.has(d.key)) continue;
      this.defs.set(d.key, d);
    }
  }
  get(key: string): StructureDef | undefined {
    return this.defs.get(key);
  }
  need(key: string): StructureDef {
    const d = this.defs.get(key);
    if (!d) throw new Error(`Unknown structure def: ${key}`);
    return d;
  }
  all(): StructureDef[] {
    return [...this.defs.values()];
  }
  ofOwner(owner: string): StructureDef[] {
    return this.all().filter((d) => d.owner === owner);
  }
}

/** Tile index list of a structure footprint. */
export function footprint(size: number, s: { x: number; y: number; w: number; h: number }): number[] {
  const out: number[] = [];
  for (let yy = s.y; yy < s.y + s.h; yy++) for (let xx = s.x; xx < s.x + s.w; xx++) out.push(yy * size + xx);
  return out;
}
