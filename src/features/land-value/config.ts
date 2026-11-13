/** Land value constants (SPEC 13). */

export const BASE = 45;
/** 2 points per height level above the sea, at most 12 levels. */
export const HEIGHT_WEIGHT = 2;
export const HEIGHT_MAX_LEVELS = 12;
/** Water bonus: 30 within 3 tiles, 15 within 6 (Chebyshev distance). */
export const WATER_NEAR = 3;
export const WATER_NEAR_BONUS = 30;
export const WATER_FAR = 6;
export const WATER_FAR_BONUS = 15;
/** Trees: 4 per tree density level within radius 2; the term is capped at 24. */
export const TREE_RADIUS = 2;
export const TREE_WEIGHT = 4;
export const TREE_CAP = 24;
/** Services: 0.08 × the mean of the four coverage layers. */
export const SERVICE_WEIGHT = 0.08;
export const POLLUTION_WEIGHT = 0.45;
export const CRIME_WEIGHT = 0.35;
export const TRAFFIC_WEIGHT = 0.12;
/** Centre bonus: up to 25 at the population centroid, falling linearly to 0 at the radius. */
export const CENTRE_BONUS = 25;
/** Design choice: radius 16 + sqrt(residents) / 6 tiles, at most half the map. */
export const CENTRE_RADIUS_BASE = 16;
export const CENTRE_RADIUS_PER_SQRT_POP = 1 / 6;
/** 2-tile box blur. */
export const BLUR_RADIUS = 2;

export const LAND_VALUE_BANDS: ReadonlyArray<{ max: number; label: string }> = [
  { max: 40, label: 'Very low' },
  { max: 80, label: 'Low' },
  { max: 130, label: 'Average' },
  { max: 180, label: 'High' },
  { max: 256, label: 'Prime' },
];

export function landValueLabel(v: number): string {
  for (const b of LAND_VALUE_BANDS) if (v < b.max) return b.label;
  return 'Prime';
}
