/**
 * Which crafted transport models load before the first frame: all of them. Stations, vehicles and
 * street furniture are small and a young city uses them at once. `scripts/check-assets.ts` reads
 * this to hold the start-up download budget.
 */
export function isStartupModel(_file: string): boolean {
  return true;
}
