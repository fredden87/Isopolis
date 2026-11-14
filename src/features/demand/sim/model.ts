/** The monthly RCI computation (SPEC 12) as pure functions. */
import { formatInt } from '@core/sim';
import {
  AMENITY_WEIGHT,
  CAP_C_JOBS,
  CAP_FACTOR,
  CAP_I_JOBS,
  CAP_R_AMENITY,
  CAP_R_AMENITY_POP,
  CAP_R_STADIUM_POP,
  COMMERCIAL_BASE,
  COMMERCIAL_FULL_POP,
  COMMERCIAL_GROWTH,
  CRIME_WEIGHT,
  EMPLOYMENT_PIVOT,
  EMPLOYMENT_RESERVE,
  EMPLOYMENT_WEIGHT,
  GAP_MIN_TARGET,
  GAP_WEIGHT,
  INDUSTRIAL_MIN_SHARE,
  NEIGHBOUR_C_JOBS,
  NEIGHBOUR_I_JOBS,
  PIONEER_BONUS,
  PIONEER_END,
  PIONEER_FULL,
  REGIONAL_PULL,
  EXPORT_FACTOR,
  POLLUTION_WEIGHT,
  SMOOTHING,
  TAX_NEUTRAL,
  TAX_WEIGHT,
} from '../config';

export interface Rci {
  r: number;
  c: number;
  i: number;
}

export interface DemandInputs {
  /** Residents. */
  P: number;
  /** Workforce. */
  W: number;
  /** Commercial, industrial and public jobs. */
  Jc: number;
  Ji: number;
  Jp: number;
  /** Tax rates in percent. */
  tax: Rci;
  avgPollution: number;
  avgCrime: number;
  /** 0..1, or null when the recreation slice is missing (no amenity term, no amenity cap). */
  amenity: number | null;
  /** null when unknown (no stadium cap). */
  hasStadium: boolean | null;
  /** Commercial / industrial job caps raised by ports; null when the ports slice is missing (no cap). */
  airportCapacity: number | null;
  seaportCapacity: number | null;
  /** A rail or highway link to a neighbour; null when the transport slice is missing (no cap). */
  freightLink: boolean | null;
  /** Neighbour trade bonus (each 0..25): used in the targets and as an additive modifier. */
  neighbour: Rci;
  /** Budget ordinance modifiers (additive). */
  budget: Rci;
  /** IndustryQ.demandModifier(). */
  industry: number;
  /** Other flat commercial bonuses (zoo, military base). */
  extraC: number;
}

export interface DemandResult extends Rci {
  notes: string[];
}

export function clamp100(v: number): number {
  return Math.max(-100, Math.min(100, v));
}

/** SPEC 12: pioneer bonus. */
export function pioneerBonus(P: number): number {
  if (P < PIONEER_FULL) return PIONEER_BONUS;
  if (P >= PIONEER_END) return 0;
  return (PIONEER_BONUS * (PIONEER_END - P)) / (PIONEER_END - PIONEER_FULL);
}

/** SPEC 12: commercial target Tc. */
export function commercialTarget(P: number, neighbourC: number): number {
  return P * (COMMERCIAL_BASE + COMMERCIAL_GROWTH * Math.min(1, P / COMMERCIAL_FULL_POP)) + neighbourC * NEIGHBOUR_C_JOBS;
}

/** SPEC 12: industrial target Ti. */
export function industrialTarget(W: number, Tc: number, Jp: number, neighbourI: number): number {
  return Math.max(W - Tc - Jp, INDUSTRIAL_MIN_SHARE * W) * EXPORT_FACTOR + neighbourI * NEIGHBOUR_I_JOBS;
}

/** Employment ratio J / W with the virtual reserve (see config). */
export function employmentRatio(J: number, W: number): number {
  return (Math.max(0, J) + EMPLOYMENT_RESERVE) / (Math.max(0, W) + EMPLOYMENT_RESERVE);
}

const fmt = (v: number): string => formatInt(Math.round(v));

/** SPEC 12: un-smoothed targets with caps and explanatory notes. */
export function computeTargets(inp: DemandInputs): DemandResult {
  const notes: string[] = [];
  const J = inp.Jc + inp.Ji + inp.Jp;
  const ratio = employmentRatio(J, inp.W);
  const pioneer = pioneerBonus(inp.P);
  const amenity = inp.amenity ?? 0;

  let r =
    EMPLOYMENT_WEIGHT * (ratio - EMPLOYMENT_PIVOT) * 2 +
    pioneer +
    REGIONAL_PULL -
    TAX_WEIGHT * (inp.tax.r - TAX_NEUTRAL) -
    POLLUTION_WEIGHT * inp.avgPollution -
    CRIME_WEIGHT * inp.avgCrime +
    AMENITY_WEIGHT * amenity +
    inp.budget.r +
    inp.neighbour.r;
  r = clamp100(r);

  const Tc = commercialTarget(inp.P, inp.neighbour.c);
  let c =
    (GAP_WEIGHT * (Tc - inp.Jc)) / Math.max(GAP_MIN_TARGET, Tc) -
    TAX_WEIGHT * (inp.tax.c - TAX_NEUTRAL) +
    inp.budget.c +
    inp.neighbour.c +
    inp.extraC;
  c = clamp100(c);

  const Ti = industrialTarget(inp.W, Tc, inp.Jp, inp.neighbour.i);
  let i =
    (GAP_WEIGHT * (Ti - inp.Ji)) / Math.max(GAP_MIN_TARGET, Ti) -
    TAX_WEIGHT * (inp.tax.i - TAX_NEUTRAL) +
    inp.industry +
    inp.budget.i +
    inp.neighbour.i;
  i = clamp100(i);

  // Caps: positive demand is cut to a quarter.
  if (inp.amenity !== null && inp.P > CAP_R_AMENITY_POP && inp.amenity < CAP_R_AMENITY) {
    if (r > 0) r *= CAP_FACTOR;
    notes.push('Residential is capped: the city needs more parks and recreation');
  } else if (inp.hasStadium === false && inp.P > CAP_R_STADIUM_POP) {
    if (r > 0) r *= CAP_FACTOR;
    notes.push('Residential is capped: a city this size wants a stadium');
  }
  if (inp.airportCapacity !== null && inp.Jc > CAP_C_JOBS + inp.airportCapacity) {
    if (c > 0) c *= CAP_FACTOR;
    notes.push(
      inp.airportCapacity > 0
        ? 'Commercial is capped: the airports are at capacity, build another'
        : 'Commercial is capped: build an airport',
    );
  }
  if (inp.seaportCapacity !== null && inp.freightLink === false && inp.Ji > CAP_I_JOBS + inp.seaportCapacity) {
    if (i > 0) i *= CAP_FACTOR;
    notes.push('Industry is capped: build a seaport or connect a rail line or highway to a neighbour');
  }

  // Plain-language drivers.
  if (pioneer > 0) notes.push('Pioneers are eager to settle in the young city');
  if (inp.W > 400 && ratio < 0.85) notes.push(`Too few jobs: ${fmt(inp.W - J)} workers are looking for work`);
  if (inp.W > 400 && ratio > 1.1) notes.push(`Jobs are waiting for workers: ${fmt(J - inp.W)} positions are open`);
  if (Tc - inp.Jc > 150) notes.push(`Shoppers want about ${fmt(Tc - inp.Jc)} more commercial jobs`);
  if (Ti - inp.Ji > 150) notes.push(`Industry could employ about ${fmt(Ti - inp.Ji)} more workers`);
  const taxNames: Array<[keyof Rci, string]> = [
    ['r', 'Residential'],
    ['c', 'Commercial'],
    ['i', 'Industrial'],
  ];
  for (const [k, name] of taxNames) {
    if (inp.tax[k] >= TAX_NEUTRAL + 3) notes.push(`${name} taxes of ${inp.tax[k]}% hold demand back`);
    else if (inp.tax[k] <= TAX_NEUTRAL - 3) notes.push(`Low ${name.toLowerCase()} taxes (${inp.tax[k]}%) attract growth`);
  }
  if (inp.avgPollution > 60) notes.push('Pollution is driving residents away');
  if (inp.avgCrime > 60) notes.push('Crime is driving residents away');
  if (inp.amenity !== null && inp.P > 2000 && inp.amenity < 0.2) notes.push('Residents would like more parks');
  return { r, c, i, notes };
}

/** SPEC 12: exponential smoothing toward the target, clamped to -100..100. */
export function smooth(old: number, target: number): number {
  return clamp100(old + (target - old) * SMOOTHING);
}
