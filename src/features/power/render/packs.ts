/**
 * Which crafted power plants load before the first frame: the ones a new city can build.
 * The later technologies follow in the background. `scripts/check-assets.ts` reads this to hold
 * the start-up download budget.
 */
export function isStartupModel(file: string): boolean {
  return file === 'coal' || file === 'hydro' || file === 'oil' || file === 'wind';
}
