/** power slice contract. SPEC.md section 9. */
import { defineCommand, defineModel, defineQuery } from '@core/bus';
import { object, tileList } from '@core/bus/validate';

/** Surface kind id of a power line on otherwise empty land. */
export const SURFACE_POWER_LINE = 20;

export const POWER_LAYERS = {
  /** u8, synced: 1 = a power line runs over this tile (also set where a line crosses a road or rail). */
  lines: 'power.lines',
  /** u8, synced: 1 = the tile is energised. */
  powered: 'power.powered',
} as const;

export interface PowerQueries {
  /** True when the tile is connected to a plant with spare capacity. */
  isPowered(i: number): boolean;
  /** Total working generation in MW. */
  capacity(): number;
  /** Total demand in MW. */
  demand(): number;
  /** Number of working plants with this def key (e.g. `power.nuclear`). */
  plantCount(key: string): number;
}
export const PowerQ = defineQuery<PowerQueries>('power');

export const PowerCommands = {
  /** Builds power lines along the dragged tiles (crossing roads and rails where needed). */
  Line: defineCommand<{ tiles: number[] }, { built: number }>('power.line', { undoable: true, validate: object({ tiles: tileList() }) }),
};

export interface PowerStats {
  capacityMW: number;
  demandMW: number;
  /** Tiles that want power but have none. */
  unpoweredTiles: number;
  plants: Array<{ id: number; key: string; name: string; outputMW: number; ageYears: number; lifeYears: number }>;
}
export const PowerModels = { Stats: defineModel<PowerStats>('power.stats') };

/** Plant def keys (category `plant`). */
export const PLANT_KEYS = {
  coal: 'power.coal',
  hydro: 'power.hydro',
  oil: 'power.oil',
  gas: 'power.gas',
  nuclear: 'power.nuclear',
  wind: 'power.wind',
  solar: 'power.solar',
  orbital: 'power.orbital',
  fusion: 'power.fusion',
} as const;
