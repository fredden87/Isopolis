/** Pure population rules: migration, ageing, workforce, life expectancy and education. SPEC 18. */
import {
  AGE_GROUPS,
  AGEING_SHARE,
  BIRTH_RATE,
  CHILDREN,
  deathRate,
  EQ_BASE,
  EQ_CULTURE,
  EQ_EDUCATION,
  EQ_MAX,
  EQ_RATE,
  LE_BASE,
  LE_CULTURE,
  LE_HEALTH,
  LE_MAX,
  LE_MIN,
  LE_ORDINANCE,
  LE_POLLUTION,
  LE_RATE,
  MIGRANT_SHARE,
  OLDER,
  OLDER_WEIGHTS,
  PARTICIPATION,
  WORKING_AGE,
  YOUNG_ADULTS,
} from '../config';

export function emptyAges(): number[] {
  return new Array<number>(AGE_GROUPS).fill(0);
}

export function sumRange(ages: readonly number[], from: number, to: number): number {
  let s = 0;
  for (let k = from; k <= to; k++) s += ages[k] ?? 0;
  return s;
}

export function sum(ages: readonly number[]): number {
  return sumRange(ages, 0, ages.length - 1);
}

/**
 * Rescales the age groups toward the structure total: growth arrives as migrants
 * (60% aged 20-39, 25% children, 15% older), shrinkage leaves proportionally.
 * The result always sums to `target` (up to rounding).
 */
export function migrate(ages: readonly number[], target: number): number[] {
  const out = ages.slice(0, AGE_GROUPS);
  while (out.length < AGE_GROUPS) out.push(0);
  if (!(target > 0)) return emptyAges();
  const current = sum(out);
  if (target < current) {
    const f = target / current;
    return out.map((v) => v * f);
  }
  const d = target - current;
  if (d <= 0) return out;
  const nChildren = CHILDREN[1] - CHILDREN[0] + 1;
  const nYoung = YOUNG_ADULTS[1] - YOUNG_ADULTS[0] + 1;
  for (let k = CHILDREN[0]; k <= CHILDREN[1]; k++) out[k] = (out[k] ?? 0) + (d * MIGRANT_SHARE.children) / nChildren;
  for (let k = YOUNG_ADULTS[0]; k <= YOUNG_ADULTS[1]; k++) out[k] = (out[k] ?? 0) + (d * MIGRANT_SHARE.young) / nYoung;
  const wsum = OLDER_WEIGHTS.reduce((a, b) => a + b, 0);
  for (let k = OLDER[0]; k <= OLDER[1]; k++) out[k] = (out[k] ?? 0) + (d * MIGRANT_SHARE.older * (OLDER_WEIGHTS[k - OLDER[0]] ?? 0)) / wsum;
  return out;
}

export interface YearResult {
  ages: number[];
  births: number;
  deaths: number;
}

/**
 * One year passes: a fifth of each group moves up a group, babies are born
 * (0.012 x residents aged 20-39 x LE/75) and the oldest groups lose people at a rate set by LE.
 */
export function ageOneYear(ages: readonly number[], lifeExpectancy: number): YearResult {
  const next = emptyAges();
  for (let k = 0; k < AGE_GROUPS; k++) {
    const v = ages[k] ?? 0;
    if (k === AGE_GROUPS - 1) {
      next[k] = (next[k] ?? 0) + v;
    } else {
      next[k] = (next[k] ?? 0) + v * (1 - AGEING_SHARE);
      next[k + 1] = (next[k + 1] ?? 0) + v * AGEING_SHARE;
    }
  }
  const births = BIRTH_RATE * sumRange(ages, YOUNG_ADULTS[0], YOUNG_ADULTS[1]) * (lifeExpectancy / 75);
  next[0] = (next[0] ?? 0) + births;
  let deaths = 0;
  for (let k = 0; k < AGE_GROUPS; k++) {
    const rate = deathRate(k, lifeExpectancy);
    if (rate <= 0) continue;
    const d = (next[k] ?? 0) * rate;
    next[k] = (next[k] ?? 0) - d;
    deaths += d;
  }
  return { ages: next, births, deaths };
}

/** Residents aged 20-64 x 0.74. */
export function workforceOf(ages: readonly number[]): number {
  return sumRange(ages, WORKING_AGE[0], WORKING_AGE[1]) * PARTICIPATION;
}

/** max(0, 1 - jobs / workforce); 0 without a workforce. */
export function unemploymentOf(jobs: number, workforce: number): number {
  if (workforce <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - jobs / workforce));
}

export interface LifeInputs {
  /** Population-weighted health coverage 0..1. */
  health: number;
  /** Average pollution 0..255. */
  pollution: number;
  /** Culture 0..1. */
  culture: number;
  /** Ordinance multiplier on health (1 = none). */
  healthModifier: number;
}

/** Target life expectancy, clamped to 45..92. */
export function lifeTarget(o: LifeInputs): number {
  const t =
    LE_BASE +
    LE_HEALTH * clamp01(o.health) -
    (LE_POLLUTION * Math.max(0, Math.min(255, o.pollution))) / 255 +
    LE_CULTURE * clamp01(o.culture) +
    LE_ORDINANCE * (o.healthModifier - 1);
  return Math.max(LE_MIN, Math.min(LE_MAX, t));
}

/** Target education quotient, clamped to 0..150. */
export function educationTarget(education: number, culture: number): number {
  return Math.max(0, Math.min(EQ_MAX, EQ_BASE + EQ_EDUCATION * clamp01(education) + EQ_CULTURE * clamp01(culture)));
}

/** One monthly step toward the targets (LE at 5%, EQ at 2%). */
export function approach(current: number, target: number, rate: number): number {
  return current + (target - current) * rate;
}
export const stepLife = (le: number, target: number): number => approach(le, target, LE_RATE);
export const stepEducation = (eq: number, target: number): number => approach(eq, target, EQ_RATE);

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}
