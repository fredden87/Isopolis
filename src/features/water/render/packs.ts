/**
 * Which crafted water structures load before the first frame: pump and tower, which every young
 * city builds. `scripts/check-assets.ts` reads this to hold the start-up download budget.
 */
export function isStartupModel(file: string): boolean {
  return file === 'pump' || file === 'tower';
}
