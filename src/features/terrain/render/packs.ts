/**
 * Which crafted terrain models load before the first frame: all of them (the trees of every new
 * map). `scripts/check-assets.ts` reads this to hold the start-up download budget.
 */
export function isStartupModel(_file: string): boolean {
  return true;
}
