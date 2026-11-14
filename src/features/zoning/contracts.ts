/** zoning slice contract. SPEC.md section 11. */
import { defineCommand, defineModel, defineQuery } from '@core/bus';
import { int, object, tileList } from '@core/bus/validate';

/** Zone ids stored in the `zoning.zone` layer. */
export const ZONE_NONE = 0;
export const ZONE_RES_LIGHT = 1;
export const ZONE_RES_DENSE = 2;
export const ZONE_COM_LIGHT = 3;
export const ZONE_COM_DENSE = 4;
export const ZONE_IND_LIGHT = 5;
export const ZONE_IND_DENSE = 6;

export type ZoneClass = 'r' | 'c' | 'i';
/** 'r' | 'c' | 'i' for a zone id, or null for ZONE_NONE. */
export function zoneClass(zone: number): ZoneClass | null {
  return zone === 1 || zone === 2 ? 'r' : zone === 3 || zone === 4 ? 'c' : zone === 5 || zone === 6 ? 'i' : null;
}
export function zoneIsDense(zone: number): boolean {
  return zone === 2 || zone === 4 || zone === 6;
}

export const ZONING_LAYERS = {
  /** u8, synced: zone id per tile. */
  zone: 'zoning.zone',
} as const;

/** Structure def keys of zone buildings (category `zone`). Structure.level is the stage 1..5. */
export const ZONE_DEFS = { r: 'zoning.res', c: 'zoning.com', i: 'zoning.ind' } as const;

export interface ZoningQueries {
  /** Zone id of the tile. Zoned tiles conduct electricity. */
  zoneAt(i: number): number;
  /** Zoned tile counts indexed by zone id (index 0 unused). */
  zonedTiles(): number[];
  /** Zoned tiles of a class that have no building yet. */
  vacantTiles(cls: ZoneClass): number;
}
export const ZoningQ = defineQuery<ZoningQueries>('zoning');

export const ZoningCommands = {
  /** Zones the free tiles among `tiles`. */
  Zone: defineCommand<{ zone: number; tiles: number[] }, { zoned: number }>('zoning.zone', {
    undoable: true,
    validate: object({ zone: int(ZONE_RES_LIGHT, ZONE_IND_DENSE), tiles: tileList() }),
  }),
  /** Removes the zone designation from empty tiles (buildings must be bulldozed first). */
  Dezone: defineCommand<{ tiles: number[] }, { dezoned: number }>('zoning.dezone', { validate: object({ tiles: tileList() }) }),
};

export interface ZoningStats {
  zonedTiles: number[];
  buildings: { r: number; c: number; i: number };
  abandoned: number;
}
export const ZoningModels = { Stats: defineModel<ZoningStats>('zoning.stats') };
