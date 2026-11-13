/** Pollution constants (SPEC 14). */

/** Traffic contributes `0.35 × trafficAt` per tile. */
export const TRAFFIC_FACTOR = 0.35;
/** Three passes of a 3×3 blur, each keeping 92% of the pollution. */
export const BLUR_PASSES = 3;
export const BLUR_KEEP = 0.92;
/** Each tree density level cleans 3 points on its tile. */
export const TREE_CLEANING = 3;
/** Zone buildings emit `def.pollution × level / 3 × IndustryQ.pollutionFactor()`. */
export const ZONE_LEVEL_DIVISOR = 3;

/** Labels for the query tool and the overlay legend (upper bounds). */
export const POLLUTION_BANDS: ReadonlyArray<{ max: number; label: string }> = [
  { max: 20, label: 'Clean' },
  { max: 60, label: 'Light' },
  { max: 110, label: 'Moderate' },
  { max: 170, label: 'Heavy' },
  { max: 256, label: 'Toxic' },
];

export function pollutionLabel(v: number): string {
  for (const b of POLLUTION_BANDS) if (v < b.max) return b.label;
  return 'Toxic';
}
