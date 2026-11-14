/** water slice contract. SPEC.md section 10. */
import { defineCommand, defineModel, defineQuery } from '@core/bus';
import { object, tileList } from '@core/bus/validate';

export const WATER_LAYERS = {
  /** u8, synced: 1 = a pipe lies under this tile (structures carry water without one). */
  pipes: 'water.pipes',
  /** u8, synced: 1 = the tile has water pressure. */
  watered: 'water.watered',
} as const;

export interface WaterQueries {
  isWatered(i: number): boolean;
  /** Supply and demand in kL per month. */
  supply(): number;
  demand(): number;
}
export const WaterQ = defineQuery<WaterQueries>('water');

export const WaterCommands = {
  Pipe: defineCommand<{ tiles: number[] }, { built: number }>('water.pipe', { undoable: true, validate: object({ tiles: tileList() }) }),
  /** Removes pipes (bulldozer in underground view). */
  RemovePipes: defineCommand<{ tiles: number[] }, { removed: number }>('water.removePipes', { validate: object({ tiles: tileList() }) }),
};

export interface WaterStats {
  supply: number;
  demand: number;
  dryTiles: number;
}
export const WaterModels = { Stats: defineModel<WaterStats>('water.stats') };

/** Structure def keys owned by this slice (category `utility`, budget `water`). */
export const WATER_DEFS = {
  pump: 'water.pump',
  tower: 'water.tower',
  treatment: 'water.treatment',
  desalination: 'water.desalination',
} as const;
