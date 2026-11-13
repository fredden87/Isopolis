/** Terrain constants (SPEC 6). Imported by the simulation and the client. */
import type { SculptTool } from './contracts';

/** SPEC 6.1: default sea level of generated maps. */
export const DEFAULT_SEA_LEVEL = 4;
/** SPEC 6.3: SetSeaLevel accepts 0..12. */
export const SEA_LEVEL_MIN = 0;
export const SEA_LEVEL_MAX = 12;
/** SPEC 6.1: flat test maps stand at this height unless `flatHeight` says otherwise. */
export const DEFAULT_FLAT_HEIGHT = 4;

/** SPEC 6.3: costs after founding. Raise / lower / level are charged per corner moved. */
export const SCULPT_COST = {
  corner: 25,
  water: 100,
  trees: 3,
  clearTrees: 1,
} as const;

/** Treasury category of terrain spending (SPEC 6.3). */
export const TERRAIN_BUDGET = 'terrain';

/** SPEC 6.3: trees per tile 0..3. */
export const MAX_TREES = 3;

/** Toolbar entries of the Landscape group (SPEC 4.1, order 110). */
export const TERRAIN_TOOLS: ReadonlyArray<{ tool: SculptTool; label: string; blurb: string; icon: string }> = [
  {
    tool: 'raise',
    label: 'Raise terrain',
    blurb: 'Press and hold to lift the ground; neighbouring slopes follow.',
    icon: '<path d="M3 19h18"/><path d="M6 19l6-10 6 10"/><path d="M12 3v4M9.5 5.5L12 3l2.5 2.5"/>',
  },
  {
    tool: 'lower',
    label: 'Lower terrain',
    blurb: 'Press and hold to dig the ground down.',
    icon: '<path d="M3 9h18"/><path d="M6 9l6 8 6-8"/><path d="M12 21v-3M9.5 19.5L12 22l2.5-2.5"/>',
  },
  {
    tool: 'level',
    label: 'Level terrain',
    blurb: 'Drag to flatten the ground to the height where you started.',
    icon: '<path d="M3 15h18"/><path d="M5 11h14"/><path d="M8 7l-3 4M16 7l3 4"/>',
  },
  {
    tool: 'water',
    label: 'Place water',
    blurb: 'Turns a tile into fresh water at its lowest corner.',
    icon: '<path d="M12 3c3.5 4.5 6 7.6 6 10.5a6 6 0 0 1-12 0C6 10.6 8.5 7.5 12 3z"/><path d="M9 14a3 3 0 0 0 3 3"/>',
  },
  {
    tool: 'trees',
    label: 'Plant trees',
    blurb: 'Adds trees (up to a dense forest). Forests raise land value.',
    icon: '<path d="M12 3l-5 7h3l-4 6h12l-4-6h3z"/><path d="M12 16v5"/>',
  },
  {
    tool: 'clearTrees',
    label: 'Clear trees',
    blurb: 'Cuts down every tree on the tile.',
    icon: '<path d="M12 4l-4 6h2.5L7 15h10l-3.5-5H16z"/><path d="M4 20L20 4"/>',
  },
];

export const TERRAIN_GROUP_ICON = '<path d="M2 19l6-9 4 5 3-4 7 8z"/><circle cx="17" cy="6" r="2"/>';
