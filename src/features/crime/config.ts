/** Crime constants (SPEC 15). */

/** Residents + jobs within this radius count as density. */
export const DENSITY_RADIUS = 2;
/** Residents + jobs within the density window that count as full density (255). */
export const DENSITY_FULL = 3000;
/** Tiles with no residents or jobs within this radius have no crime. */
export const PRESENCE_RADIUS = 3;
export const DENSITY_WEIGHT = 0.25;
export const UNEMPLOYMENT_WEIGHT = 60;
export const LAND_VALUE_PIVOT = 140;
export const LAND_VALUE_WEIGHT = 0.2;
/** Full police coverage removes 75% of crime. */
export const POLICE_STRENGTH = 0.75;
/** Police are only 70% as effective while the prisons are full. */
export const FULL_PRISON_FACTOR = 0.7;

export const CRIME_BANDS: ReadonlyArray<{ max: number; label: string }> = [
  { max: 15, label: 'Safe' },
  { max: 45, label: 'Low' },
  { max: 90, label: 'Moderate' },
  { max: 150, label: 'High' },
  { max: 256, label: 'Dangerous' },
];

export function crimeLabel(v: number): string {
  for (const b of CRIME_BANDS) if (v < b.max) return b.label;
  return 'Dangerous';
}
