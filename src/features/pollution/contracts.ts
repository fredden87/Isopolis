/** pollution slice contract. SPEC.md section 14. */
import { defineQuery } from '@core/bus';

export const POLLUTION_LAYER = 'pollution.air';

export interface PollutionQueries {
  /** Air pollution 0..255 of the tile. */
  at(i: number): number;
  /** Mean over built-up tiles, 0..255. */
  average(): number;
}
export const PollutionQ = defineQuery<PollutionQueries>('pollution');
