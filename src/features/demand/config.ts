/** Demand constants (SPEC 12). */

/** SPEC 12: residential employment term `55·(J/W − 0.92)·2`. */
export const EMPLOYMENT_WEIGHT = 55;
export const EMPLOYMENT_PIVOT = 0.92;
/**
 * Design addition: a virtual reserve of jobs and workers added to both sides of J/W,
 * so a brand-new city with no jobs and no workers reads as balanced instead of
 * 100% unemployed. It fades into irrelevance as the city grows.
 */
export const EMPLOYMENT_RESERVE = 250;
/** SPEC 12: pioneer bonus 60 below 600 residents, falling linearly to 0 at 2,000. */
export const PIONEER_BONUS = 60;
export const PIONEER_FULL = 600;
export const PIONEER_END = 2000;
/** SPEC 12: tax response per point above 7%. */
export const TAX_NEUTRAL = 7;
export const TAX_WEIGHT = 6;
export const POLLUTION_WEIGHT = 0.12;
export const CRIME_WEIGHT = 0.1;
export const AMENITY_WEIGHT = 12;
/**
 * SPEC 12: regional pull. A working city keeps attracting newcomers from the region, and
 * its industry sells beyond the city limits, so demand does not settle at zero growth.
 */
export const REGIONAL_PULL = 12;
export const EXPORT_FACTOR = 1.06;
/** SPEC 12: commercial target. */
export const COMMERCIAL_BASE = 0.14;
export const COMMERCIAL_GROWTH = 0.1;
export const COMMERCIAL_FULL_POP = 60000;
export const NEIGHBOUR_C_JOBS = 40;
export const NEIGHBOUR_I_JOBS = 60;
export const INDUSTRIAL_MIN_SHARE = 0.25;
export const GAP_WEIGHT = 90;
export const GAP_MIN_TARGET = 120;
/** SPEC 12: caps (positive demand × 0.25). */
export const CAP_FACTOR = 0.25;
export const CAP_R_AMENITY_POP = 25000;
export const CAP_R_AMENITY = 0.35;
export const CAP_R_STADIUM_POP = 60000;
export const CAP_C_JOBS = 9000;
export const CAP_I_JOBS = 7000;
/** SPEC 12: smoothing `new = old + (target − old) × 0.35`. */
export const SMOOTHING = 0.35;
/** SPEC 17 / 21: zoo +3 and a military base +6 commercial demand. */
export const ZOO_BONUS_C = 3;
export const MILITARY_BONUS_C = 6;
/** Workforce share used only when the population slice is not registered. */
export const FALLBACK_WORKFORCE_SHARE = 0.5;
