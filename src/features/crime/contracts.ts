/** crime slice contract. SPEC.md section 15. */
import { defineQuery } from '@core/bus';

export const CRIME_LAYER = 'crime.rate';

export interface CrimeQueries {
  /** Crime rate 0..255 of the tile. */
  at(i: number): number;
  /** Mean over built-up tiles, 0..255. */
  average(): number;
}
export const CrimeQ = defineQuery<CrimeQueries>('crime');
