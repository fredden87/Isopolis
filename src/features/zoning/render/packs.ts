/**
 * Which crafted zoning models load before the first frame. A young city only has one-tile
 * buildings (stages 1 and 2) and their lot dressing; the larger stages follow in the background.
 * `scripts/check-assets.ts` reads this to hold the start-up download budget.
 */
export function isStartupModel(file: string): boolean {
  return /^[rci][12]_/.test(file) || file.startsWith('lot');
}
