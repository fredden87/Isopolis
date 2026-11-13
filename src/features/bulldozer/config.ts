/** Bulldozer constants (SPEC 7). Imported by the simulation and the client. */

/** SPEC 7: a structure costs ¤3 per footprint tile to demolish. */
export const STRUCTURE_COST_PER_TILE = 3;
/** SPEC 7: clearing rubble. */
export const RUBBLE_COST = 1;
/** SPEC 7: clearing trees. */
export const TREES_COST = 2;
/** SPEC 7: the demolition charge. */
export const BLAST_COST = 50;
/** SPEC 7: chance that a demolition charge starts a fire. */
export const BLAST_FIRE_CHANCE = 0.35;
/** SPEC 7: the blast reaches every tile within this Chebyshev radius. */
export const BLAST_RADIUS = 1;
/** First surface kind id that belongs to a network (roads, rails, power lines; SPEC 2.1). */
export const NETWORK_SURFACE_MIN = 10;
/** Treasury category of demolition spending. */
export const BULLDOZE_BUDGET = 'bulldoze';
/** Largest side of the bulldozer rectangle. */
export const MAX_RECT = 48;

export const ICONS = {
  group: '<path d="M3 17h11v-5H8l-2 5"/><circle cx="6" cy="18.5" r="1.8"/><circle cx="12" cy="18.5" r="1.8"/><path d="M14 14l4-6 3 1-1 8h-6"/>',
  bulldozer: '<path d="M3 17h11v-5H8l-2 5"/><circle cx="6" cy="18.5" r="1.8"/><circle cx="12" cy="18.5" r="1.8"/><path d="M14 14l4-6 3 1-1 8h-6"/>',
  charge: '<path d="M8 10h8v10H8z"/><path d="M12 10V6c0-2 2-3 4-2"/><path d="M17 3l1 1.5L19.5 4 19 5.5l1.5 1"/>',
};
