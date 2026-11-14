/**
 * Which crafted service models load before the first frame: the ones a young city builds first.
 * The larger institutions follow in the background. `scripts/check-assets.ts` reads this to hold
 * the start-up download budget.
 */
export function isStartupModel(file: string): boolean {
  return file === 'police' || file === 'fire' || file === 'school';
}
