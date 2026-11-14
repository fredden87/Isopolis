/** terrain slice contract. Heights, water and trees live in core/grid (shared tile schema); this slice owns generating and editing them. SPEC.md section 6. */
import { defineCommand } from '@core/bus';
import { coord, num, object, oneOf, optional } from '@core/bus/validate';

/** Map generator parameters (CoreCommands.NewGame `terrain`). All sliders are 0..1. */
export interface TerrainParams {
  hills: number;
  water: number;
  trees: number;
  /** One edge of the map is open sea. */
  coast: boolean;
  /** A river crosses the map. */
  river: boolean;
  /** Test maps: completely flat dry land at `flatHeight` (default 4), sea level 2, no trees. */
  flat?: boolean;
  flatHeight?: number;
}

export const DEFAULT_TERRAIN: TerrainParams = { hills: 0.45, water: 0.4, trees: 0.5, coast: true, river: true };

export type SculptTool = 'raise' | 'lower' | 'level' | 'water' | 'trees' | 'clearTrees';

export const TerrainCommands = {
  /**
   * Applies a terrain tool at tile (x, y). `level` is the target height for the level tool.
   * Free before the city is founded; costs money afterwards (SPEC.md 6.3).
   * Refuses to move corners under structures or networks.
   */
  Sculpt: defineCommand<{ tool: SculptTool; x: number; y: number; level?: number }, { changed: number }>('terrain.sculpt', {
    when: 'any',
    validate: object({ tool: oneOf('raise', 'lower', 'level', 'water', 'trees', 'clearTrees'), x: coord, y: coord, level: optional(num(0, 31)) }),
  }),
  /** Changes the sea level; only allowed before the city is founded. */
  SetSeaLevel: defineCommand<{ level: number }, void>('terrain.setSeaLevel', { when: 'any', validate: object({ level: num(0, 12) }) }),
};
