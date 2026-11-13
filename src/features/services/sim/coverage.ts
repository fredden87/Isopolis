/** Pure coverage rules of the services slice. SPEC 16. */
import { S_BURNING, S_CONSTRUCTING, S_DISABLED, S_NO_POWER } from '@core/grid';
import { INMATE_RATE, MAX_STRENGTH_FUNDING } from '../config';

/** A structure "works" when it is powered, enabled, finished and not on fire (SPEC 2.3). */
export function works(state: number): boolean {
  return (state & (S_NO_POWER | S_DISABLED | S_CONSTRUCTING | S_BURNING)) === 0;
}

export interface StrengthInput {
  /** Funding level of the department (1 = 100%). */
  funding: number;
  /** Ordinance multiplier for the kind (1 when none applies). */
  modifier: number;
  /** A road lies within reach of the building. */
  accessible: boolean;
  /** Powered, enabled, finished, not burning. */
  working: boolean;
  /** min(1, capacity / residents) for health and education, 1 otherwise. */
  capacityScale: number;
}

/** `strength = clamp(funding, 0, 1.2) × modifier × capacity scale`, halved without road access, 0 when not working. */
export function stationStrength(o: StrengthInput): number {
  if (!o.working) return 0;
  const funding = Math.max(0, Math.min(MAX_STRENGTH_FUNDING, o.funding));
  let s = funding * Math.max(0, o.modifier) * Math.max(0, Math.min(1, o.capacityScale));
  if (!o.accessible) s *= 0.5;
  return s;
}

/** min(1, capacity / residents); a city without residents is fully served. */
export function capacityScale(capacity: number, residents: number): number {
  if (residents <= 0) return 1;
  return Math.min(1, capacity / residents);
}

export interface Emitter {
  /** Centre of the footprint in tile units (fractional). */
  cx: number;
  cy: number;
  radius: number;
  strength: number;
}

/** Coverage value of one emitter at distance d: 255 × strength × (1 − d / radius), 0 outside. */
export function falloff(strength: number, radius: number, d: number): number {
  if (radius <= 0 || d >= radius || strength <= 0) return 0;
  return Math.min(255, Math.round(255 * strength * (1 - d / radius)));
}

/** Paints max-combined coverage into `out` (one cell per tile, size × size). Distances are Euclidean between tile centres. */
export function paintCoverage(out: Uint8Array, size: number, emitters: readonly Emitter[]): void {
  out.fill(0);
  for (const e of emitters) {
    if (e.strength <= 0 || e.radius <= 0) continue;
    const r = e.radius;
    const x0 = Math.max(0, Math.floor(e.cx - r));
    const x1 = Math.min(size - 1, Math.ceil(e.cx + r));
    const y0 = Math.max(0, Math.floor(e.cy - r));
    const y1 = Math.min(size - 1, Math.ceil(e.cy + r));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - e.cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - e.cx;
        const v = falloff(e.strength, r, Math.sqrt(dx * dx + dy * dy));
        if (v === 0) continue;
        const i = y * size + x;
        if (v > (out[i] ?? 0)) out[i] = v;
      }
    }
  }
}

/** Inmates the city produces: residents × average crime / 255 × 0.012. */
export function inmateDemand(residents: number, avgCrime: number): number {
  return Math.max(0, residents) * (Math.max(0, avgCrime) / 255) * INMATE_RATE;
}

/** Inmates / prison capacity. Without any prison capacity the load counts as 2 once there is crime. */
export function prisonLoadOf(residents: number, avgCrime: number, capacity: number): number {
  const demand = inmateDemand(residents, avgCrime);
  if (capacity <= 0) return demand > 0 ? 2 : 0;
  return demand / capacity;
}

/** 0..1 culture bonus: min(1, (library + museum capacity) / residents). */
export function cultureOf(capacity: number, residents: number): number {
  if (capacity <= 0) return 0;
  return Math.min(1, capacity / Math.max(1, residents));
}
