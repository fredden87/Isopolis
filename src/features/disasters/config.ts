/** Disaster constants (SPEC 23). Imported by the simulation and the client. */
import type { DisasterKind } from './contracts';

export interface DisasterInfo {
  kind: DisasterKind;
  name: string;
  /** SPEC 23: base chance per year of a random occurrence. */
  yearly: number;
  /** The Disasters menu asks the player to click the site. */
  targeted: boolean;
  /** Menu hint. */
  blurb: string;
}

/** SPEC 23 table. */
export const DISASTER_INFO: Record<DisasterKind, DisasterInfo> = {
  fire: { kind: 'fire', name: 'Fire', yearly: 0.06, targeted: true, blurb: 'Click a building to set it alight' },
  flood: { kind: 'flood', name: 'Flood', yearly: 0.02, targeted: false, blurb: 'Water rises over the low shore' },
  tornado: { kind: 'tornado', name: 'Tornado', yearly: 0.02, targeted: true, blurb: 'Click where the funnel touches down' },
  earthquake: { kind: 'earthquake', name: 'Earthquake', yearly: 0.01, targeted: true, blurb: 'Click the epicentre' },
  cyclone: { kind: 'cyclone', name: 'Cyclone', yearly: 0.015, targeted: false, blurb: 'A storm crosses in from the sea' },
  riot: { kind: 'riot', name: 'Riot', yearly: 0.02, targeted: false, blurb: 'Unrest spreads between buildings' },
  meltdown: { kind: 'meltdown', name: 'Reactor Meltdown', yearly: 0.005, targeted: false, blurb: 'A nuclear plant fails' },
  beamMisfire: { kind: 'beamMisfire', name: 'Beam Misfire', yearly: 0.008, targeted: false, blurb: 'An orbital receiver misses its dish' },
  airCrash: { kind: 'airCrash', name: 'Air Crash', yearly: 0.01, targeted: false, blurb: 'A plane goes down near the airport' },
  mossback: { kind: 'mossback', name: 'Mossback', yearly: 0.006, targeted: false, blurb: 'A colossal mossy tortoise wades ashore' },
};

/** SPEC 23: no random disasters in the first 3 years or under 1,500 residents. */
export const RANDOM_GRACE_MONTHS = 36;
export const RANDOM_MIN_POPULATION = 1500;
/** SPEC 23: difficulty factor on random chances (Breezy, Steady, Gritty). */
export const DIFFICULTY_FACTOR = [0.5, 1, 1.5] as const;
/** SPEC 23: riots need average crime above this or unemployment above RIOT_UNEMPLOYMENT. */
export const RIOT_CRIME = 110;
export const RIOT_UNEMPLOYMENT = 0.18;
/** SPEC 23: riots are twice as likely in June, July and August (months 5..7). */
export const SUMMER_MONTHS = [5, 6, 7] as const;

/** Fire (SPEC 23). Intensities are 0..255 per tile. */
export const FIRE = {
  ignite: 160,
  spreadIgnite: 60,
  /** Growth per step while fuel remains. */
  grow: 40,
  /** Decay per step without fuel (rubble, open ground). */
  burnOut: 35,
  /** Spread probability per neighbour and step: SPREAD × flammability/100 × (1 − coverage/255 × 0.85). */
  spread: 0.12,
  coverageShield: 0.85,
  /** Suppression by fire coverage: coverage² / COVERAGE_DIV per step (coverage 200 → 125). */
  coverageDiv: 320,
  /** Dispatched fire crews: −80 per step within 2 tiles. */
  unitPower: 80,
  unitRadius: 2,
  /** Structure damage per step: BASE + intensity / 64. */
  damageBase: 2,
  /** Flammability of a wooded tile. */
  trees: 60,
  /** Default flammability of a structure without its own value. */
  structureDefault: 40,
  /** Intensity at which a flammable surface (power line) burns away. */
  surfaceBurn: 200,
} as const;

/** Riot (SPEC 23), designed like fire among occupied buildings. */
export const RIOT = {
  ignite: 140,
  /** Anger at the start; it fades by 1 every ANGER_FADE steps. */
  anger: 22,
  angerFade: 5,
  spread: 0.1,
  coverageShield: 0.85,
  /** Police coverage² / COVERAGE_DIV per step. */
  coverageDiv: 400,
  unitPower: 90,
  unitRadius: 3,
  /** Decay per step where nobody lives or works. */
  empty: 40,
  /** Chance per rioting tile and step of a fire, scaled by intensity / 255. */
  arson: 0.004,
} as const;

/** Flood (SPEC 23). */
export const FLOOD = {
  radius: 12,
  holdMonthsMin: 4,
  holdMonthsMax: 8,
  /** Steps between one-level drops while receding. */
  recedeEvery: 6,
  /** Monthly share of flooded structures that are destroyed. */
  monthlyLoss: 0.15,
  maxDepth: 3,
} as const;

/**
 * Moving disasters: speeds in tiles per step (a step is 2 ticks). Headings are integer angles,
 * 256 steps per turn (`@core/sim` sinA / cosA, deterministic in every browser); `wobble` is the
 * full range of the random turn per step in those units (20 ≈ 0.5 rad, 6 ≈ 0.15 rad, 8 ≈ 0.2 rad),
 * `aimSpread` the range around the aim at the coast (16 ≈ 0.4 rad).
 */
export const TORNADO = { speed: 0.6, minPath: 30, maxPath: 60, wobble: 20 } as const;
export const CYCLONE = { speed: 0.5, wobble: 6, aimSpread: 16, damage: 0.45 } as const;
export const MOSSBACK = { speed: 0.4, minPath: 20, maxPath: 40, maxAge: 700, wobble: 8 } as const;

/** Earthquake: magnitude 5–8; share of buildings destroyed near the epicentre. */
export const QUAKE = { shakeSteps: 8, fireChance: 0.25, networkShare: 0.25 } as const;

/** Meltdown: contamination radius 10; −1 every other month ≈ 40 years from 255. */
export const MELTDOWN = { radius: 10, fires: 6, steps: 10 } as const;
export const BEAM = { length: 12, steps: 8 } as const;
export const AIR_CRASH = { range: 20, steps: 6 } as const;

/** Steps (2 ticks each) per month. */
export const STEPS_PER_MONTH = 12;

export const ICONS = {
  emergency: '<path d="M12 3l9 16H3z"/><path d="M12 9v5M12 16.5v.5"/>',
  fireCrew: '<path d="M12 3c1 3 4 4.5 4 8.5a4 4 0 0 1-8 0c0-2 1-3 1.5-4 .5 1.5 1.5 2 2.5 2 0-2-1-4 0-6.5z"/><path d="M5 21h14"/>',
  police: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9.5 12l2 2 3.5-4"/>',
};
