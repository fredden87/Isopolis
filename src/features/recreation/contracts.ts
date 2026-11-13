/** recreation slice contract: parks, fountain, zoo, stadium, marina. SPEC.md section 17. */
import { defineQuery } from '@core/bus';

export interface RecreationQueries {
  /** City-wide amenity score 0..1 (recreation capacity relative to population). */
  amenity(): number;
  hasStadium(): boolean;
  hasZoo(): boolean;
}
export const RecreationQ = defineQuery<RecreationQueries>('recreation');

export const RECREATION_DEFS = {
  smallPark: 'recreation.smallPark',
  bigPark: 'recreation.bigPark',
  fountain: 'recreation.fountain',
  zoo: 'recreation.zoo',
  stadium: 'recreation.stadium',
  marina: 'recreation.marina',
} as const;
