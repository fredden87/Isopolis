/** land-value slice contract. SPEC.md section 13. */
import { defineQuery } from '@core/bus';

export const LAND_VALUE_LAYER = 'landValue.value';

export interface LandValueQueries {
  /** Land value 0..255 of the tile. */
  at(i: number): number;
  /** Mean over built-up tiles, 0..255. */
  average(): number;
}
export const LandValueQ = defineQuery<LandValueQueries>('landValue');
