/** demand slice contract. SPEC.md section 12. */
import { defineModel, defineQuery } from '@core/bus';

export interface DemandQueries {
  /** Residential, commercial and industrial demand, each in -100..100. */
  r(): number;
  c(): number;
  i(): number;
}
export const DemandQ = defineQuery<DemandQueries>('demand');

export interface DemandModel {
  r: number;
  c: number;
  i: number;
  /** Plain-language reasons shown in the demand tooltip, e.g. "Commercial is capped: build an airport". */
  notes: string[];
}
export const DemandModels = { Demand: defineModel<DemandModel>('demand.rci') };
