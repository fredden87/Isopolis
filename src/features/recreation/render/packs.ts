/**
 * Which crafted recreation models load before the first frame: the small park and the fountain,
 * which a young city can afford. `scripts/check-assets.ts` reads this to hold the start-up
 * download budget.
 */
export function isStartupModel(file: string): boolean {
  return file === 'smallPark' || file === 'fountain';
}
