/** Population constants. SPEC 18. */
import { expDet } from '@core/sim';

/** 18 five-year age groups: 0-4, 5-9, ..., 80-84, 85+. */
export const AGE_GROUPS = 18;
export const AGE_LABELS: readonly string[] = Array.from({ length: AGE_GROUPS }, (_, k) => (k === AGE_GROUPS - 1 ? '85+' : `${k * 5}-${k * 5 + 4}`));

/** Group index ranges (inclusive). */
export const CHILDREN = [0, 3] as const; // 0-19
export const YOUNG_ADULTS = [4, 7] as const; // 20-39
export const OLDER = [8, 17] as const; // 40+
export const WORKING_AGE = [4, 12] as const; // 20-64

/** Migrants: 60% aged 20-39, 25% children, 15% older (SPEC 18). */
export const MIGRANT_SHARE = { young: 0.6, children: 0.25, older: 0.15 } as const;
/** Weights of the older migrants over 40-44 ... 85+ (our design: fewer the older they get). */
export const OLDER_WEIGHTS: readonly number[] = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

/** Workforce = residents aged 20-64 x 0.74 (SPEC 18). */
export const PARTICIPATION = 0.74;
/** Births per year = 0.012 x residents aged 20-39 x (LE / 75) (SPEC 18). */
export const BIRTH_RATE = 0.012;
/** Share of each group that moves up one group per year. */
export const AGEING_SHARE = 0.2;

/** Life expectancy (SPEC 18): 58 + 22 health - 10 pollution/255 + 4 culture + ordinances, 45..92, 5%/month. */
export const LE_BASE = 58;
export const LE_HEALTH = 22;
export const LE_POLLUTION = 10;
export const LE_CULTURE = 4;
/** Years of life per unit of the ordinance health multiplier above 1 (our design: Free Clinics +2 years). */
export const LE_ORDINANCE = 20;
export const LE_MIN = 45;
export const LE_MAX = 92;
export const LE_RATE = 0.05;

/** Education quotient (SPEC 18): 40 + 70 education + 20 culture, 0..150, 2%/month. */
export const EQ_BASE = 40;
export const EQ_EDUCATION = 70;
export const EQ_CULTURE = 20;
export const EQ_MAX = 150;
export const EQ_RATE = 0.02;

/** Values of a brand-new city. */
export const START_LE = 60;
export const START_EQ = 40;

/**
 * Yearly death rate of age group k (our design): nobody under 50 dies of old age; above,
 * the rate rises exponentially with how far the group's mid age lies past life expectancy.
 */
export function deathRate(k: number, lifeExpectancy: number): number {
  if (k < 10) return 0;
  const mid = k === AGE_GROUPS - 1 ? 90 : k * 5 + 2.5;
  return Math.min(0.95, 0.08 * expDet((mid - lifeExpectancy) / 8));
}
