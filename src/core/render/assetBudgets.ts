/**
 * Budgets of the crafted model assets (docs/BLENDER_ASSETS_PLAN.md, "Budgets"). Enforced by
 * `npm run assets:check`, which is part of lint: a model over its budget fails the build.
 *
 * Triangle limits are [lod0, lod1] per model. Every scene triangle is drawn about four times per
 * frame on `high` (shadow map, ambient occlusion, outline ids, main pass), so these are strict.
 */

/** Triangle budgets by kind: [lod0, lod1]. */
export const ASSET_BUDGETS: Readonly<Record<string, readonly [number, number]>> = {
  /** Zone building, stage 1-2 (one tile). */
  zone12: [450, 150],
  /** Zone building, stage 3-4 (2 x 2 tiles). */
  zone34: [1400, 500],
  /** Zone building, stage 5 (3 x 3 tiles). */
  zone5: [2500, 900],
  /** Service, plant, station, park, port, reward building. */
  landmark: [2500, 900],
  /** Arcology, stadium, airport. */
  hero: [5000, 1800],
  tree: [40, 16],
  car: [100, 40],
  /** Bus, locomotive, carriage, emergency vehicle. */
  vehicle: [140, 56],
  /** Ship, aircraft. */
  craft: [320, 130],
  /** Street furniture and other pieces drawn many times by chunk layers. */
  prop: [90, 36],
  /** Pieces of the shared construction-site kit (siteKit.ts). */
  site: [180, 60],
  /** Lot dressing: per tile of the lot (see budgetOf). */
  lot: [170, 60],
  /** Disaster actors. */
  actor: [700, 280],
  /** Calibration shapes; not part of the game. */
  reference: [1000, 1000],
};

/** Total compressed size of all model files the game may download. */
export const DOWNLOAD_BUDGET = 2_500_000;
/** Compressed size of the models fetched before the first frame. */
export const STARTUP_BUDGET = 1_000_000;

/** Triangle budget [lod0, lod1] of a model, or null for an unknown kind. */
export function budgetOf(kind: string, footprint: readonly [number, number]): readonly [number, number] | null {
  const b = ASSET_BUDGETS[kind];
  if (!b) return null;
  if (kind !== 'lot') return b;
  const tiles = Math.max(1, Math.round(footprint[0] * footprint[1]));
  return [b[0] * tiles, b[1] * tiles];
}
