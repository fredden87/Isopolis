/** industry slice contract. SPEC.md section 19. */
import { defineCommand, defineModel, defineQuery } from '@core/bus';
import { num, object, str } from '@core/bus/validate';

export interface IndustryQueries {
  /** Multiplier on industrial pollution from the current industry mix (about 0.4..1.3). */
  pollutionFactor(): number;
  /** Additive change to industrial demand from per-industry tax rates (about -20..+20). */
  demandModifier(): number;
  /** Multiplier on industrial tax revenue from per-industry tax rates (1 when all are at the base rate). */
  taxMultiplier(): number;
}
export const IndustryQ = defineQuery<IndustryQueries>('industry');

export const IndustryCommands = {
  /** Sets the tax adjustment of one industry, in percentage points relative to the industrial property tax (-5..+5). */
  SetTax: defineCommand<{ industry: string; adjust: number }, void>('industry.setTax', {
    validate: object({ industry: str(32), adjust: num(-5, 5) }),
  }),
};

export interface IndustryRow {
  key: string;
  name: string;
  /** Share of industrial jobs, 0..1. */
  share: number;
  jobs: number;
  /** Tax adjustment in percentage points. */
  adjust: number;
  /** Trend of the share over the last year: -1, 0 or 1. */
  trend: number;
}
export const IndustryModels = { Rows: defineModel<IndustryRow[]>('industry.rows') };
