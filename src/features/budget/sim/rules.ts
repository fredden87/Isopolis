/** Pure budget rules: tax yield, ordinance amounts and modifiers, credit rating, booking. SPEC 22. */
import {
  ADDITIVE_KEYS,
  GRACE_MONTHS,
  GRACE_RATING,
  LV_BASE,
  LV_DIVISOR,
  MIN_ORDINANCE_COST,
  MODIFIER_KEYS,
  ORDINANCES,
  RATINGS,
  TAX_FACTOR,
  type OrdinanceDef,
} from '../config';
import type { ModifierKey } from '../contracts';

export interface TaxInputs {
  residents: number;
  jobsCommercial: number;
  jobsIndustrial: number;
  rates: { r: number; c: number; i: number };
  avgLandValue: number;
  /** IndustryQ.taxMultiplier() */
  industryMultiplier: number;
}

/** `0.7 + avgLandValue / 300` */
export function landValueFactor(avgLandValue: number): number {
  return LV_BASE + Math.max(0, avgLandValue) / LV_DIVISOR;
}

/** Yearly property tax yield per class (SPEC 22.1). */
export function yearlyTaxes(o: TaxInputs): { r: number; c: number; i: number } {
  const lv = landValueFactor(o.avgLandValue);
  return {
    r: Math.max(0, o.residents) * o.rates.r * TAX_FACTOR.r * lv,
    c: Math.max(0, o.jobsCommercial) * o.rates.c * TAX_FACTOR.c * lv,
    i: Math.max(0, o.jobsIndustrial) * o.rates.i * TAX_FACTOR.i * Math.max(0, o.industryMultiplier) * lv,
  };
}

/** Monthly taxes: 1/12 of the yearly yield. */
export function monthlyTaxes(o: TaxInputs): { r: number; c: number; i: number } {
  const y = yearlyTaxes(o);
  return { r: y.r / 12, c: y.c / 12, i: y.i / 12 };
}

/** Signed monthly treasury effect of an enacted ordinance: + for levies, − for programmes (at least ¤1 when it costs anything). */
export function ordinanceAmount(def: OrdinanceDef, base: { residents: number; commercial: number }): number {
  const units = def.base === 'residents' ? base.residents : def.base === 'commercial' ? base.commercial : 0;
  const amount = def.rate * Math.max(0, units);
  if (def.income) return amount;
  if (def.rate <= 0) return 0;
  return -Math.max(MIN_ORDINANCE_COST, amount);
}

/** Neutral modifiers: multipliers 1, additive demand modifiers 0. */
export function neutralModifiers(): Record<ModifierKey, number> {
  const out = {} as Record<ModifierKey, number>;
  for (const k of MODIFIER_KEYS) out[k] = ADDITIVE_KEYS.includes(k) ? 0 : 1;
  return out;
}

/** Combined modifiers of the enacted ordinances: multipliers multiply, demand modifiers add. */
export function modifiersOf(enacted: Iterable<string>): Record<ModifierKey, number> {
  const out = neutralModifiers();
  const on = new Set(enacted);
  for (const def of ORDINANCES) {
    if (!on.has(def.key)) continue;
    for (const [k, v] of Object.entries(def.mods) as Array<[ModifierKey, number]>) {
      if (ADDITIVE_KEYS.includes(k)) out[k] += v;
      else out[k] *= v;
    }
  }
  return out;
}

/** Rating for a debt / yearly income ratio. */
export function ratingFor(ratio: number): string {
  for (const r of RATINGS) if (ratio <= r.maxRatio) return r.rating;
  return RATINGS[RATINGS.length - 1]!.rating;
}

/** Yearly interest in percent for a rating. */
export function interestFor(rating: string): number {
  return RATINGS.find((r) => r.rating === rating)?.rate ?? RATINGS[RATINGS.length - 1]!.rate;
}

/** Credit rating of the city: A during its first two years, then by debt / yearly income. */
export function creditRatingOf(debt: number, yearlyIncome: number, monthIndex: number): string {
  if (monthIndex < GRACE_MONTHS) return GRACE_RATING;
  return ratingFor(debt / Math.max(1, yearlyIncome));
}

/**
 * Turns a fractional amount into whole credits, carrying the remainder to the next
 * month so that yearly totals follow the formulas exactly.
 */
export function bookAmount(carry: Record<string, number>, cat: string, raw: number): number {
  if (!(raw > 0)) return 0;
  const total = raw + (carry[cat] ?? 0);
  const whole = Math.floor(total + 1e-9);
  carry[cat] = total - whole;
  return whole;
}
