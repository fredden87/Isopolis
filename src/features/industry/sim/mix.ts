/** Pure industry-mix rules. SPEC 19. */
import { MIN_FACTOR, NEUTRAL_EQ, SECTORS, TAX_PENALTY, TREND_EPSILON } from '../config';

/** Normalises weights to shares summing to 1 (all zeros stay zeros). */
export function normalise(weights: readonly number[]): number[] {
  let total = 0;
  for (const w of weights) total += Math.max(0, w);
  if (total <= 0) return weights.map(() => 0);
  return weights.map((w) => Math.max(0, w) / total);
}

/** Target mix: base × (1 + affinity × (EQ − 70)/100) × (1 − 0.08 × adjust), normalised; sectors before their first year are 0. */
export function targetShares(eq: number, year: number, adjust: readonly number[]): number[] {
  const x = (eq - NEUTRAL_EQ) / 100;
  return normalise(
    SECTORS.map((s, k) => {
      if (year < s.firstYear) return 0;
      const edu = Math.max(MIN_FACTOR, 1 + s.affinity * x);
      const tax = Math.max(0, 1 - TAX_PENALTY * (adjust[k] ?? 0));
      return s.base * edu * tax;
    }),
  );
}

/** Moves shares part of the way toward the target and renormalises. */
export function drift(shares: readonly number[], target: readonly number[], rate: number): number[] {
  if (shares.every((v) => v <= 0)) return target.slice();
  return normalise(target.map((t, k) => (shares[k] ?? 0) + (t - (shares[k] ?? 0)) * rate));
}

/** Σ share × pollution weight. */
export function pollutionFactorOf(shares: readonly number[]): number {
  let f = 0;
  SECTORS.forEach((s, k) => (f += (shares[k] ?? 0) * s.pollution));
  return f;
}

/** Σ share × (1 + adjust / 7). */
export function taxMultiplierOf(shares: readonly number[], adjust: readonly number[]): number {
  let total = 0;
  let m = 0;
  shares.forEach((v, k) => {
    total += v;
    m += v * (1 + (adjust[k] ?? 0) / 7);
  });
  return total > 0 ? m : 1;
}

/** −4 × Σ share × adjust. */
export function demandModifierOf(shares: readonly number[], adjust: readonly number[]): number {
  let d = 0;
  shares.forEach((v, k) => (d += v * (adjust[k] ?? 0)));
  return -4 * d;
}

/** −1, 0 or 1 comparing a share with its value a year ago. */
export function trendOf(now: number, before: number): number {
  const d = now - before;
  return d > TREND_EPSILON ? 1 : d < -TREND_EPSILON ? -1 : 0;
}
