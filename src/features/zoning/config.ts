/**
 * Zoning constants and zone building defs (SPEC 11). Imported by the simulation and the client.
 */
import type { StructureDef } from '@core/grid';
import { ZONE_DEFS, type ZoneClass } from './contracts';

/** SPEC 11: zoning cost per tile. */
export const ZONE_COST_LIGHT = 5;
export const ZONE_COST_DENSE = 10;

/** SPEC 11.1: residents (R) or jobs (C, I) per footprint tile, indexed by stage 1..5. */
export const CAPACITY: Record<ZoneClass, readonly number[]> = {
  r: [0, 8, 24, 60, 120, 220],
  c: [0, 6, 18, 45, 90, 170],
  i: [0, 8, 20, 40, 70, 110],
};
/** SPEC 11.1: the footprint side length a stage needs. */
export const STAGE_FOOTPRINT = [1, 1, 1, 2, 2, 3] as const;
export const MAX_STAGE = 5;
/** Highest stage a light zone reaches (stage 3 needs a dense zone). */
export const LIGHT_MAX_STAGE = 2;

/** SPEC 11.2: growth. */
export const START_CHANCE = 0.6;
export const START_MIN_DEMAND = 5;
export const UPGRADE_CHANCE = 0.35;
export const UPGRADE_MIN_DEMAND = 6;
export const CONSTRUCTION_MONTHS = 2;
/** SPEC 11.1: occupancy climbs 25 points per month. */
export const OCCUPANCY_STEP = 25;

export interface UpgradeRule {
  desirability: number;
  dense: boolean;
  water: boolean;
  /** Minimum land value for residential and commercial buildings (0 = none). */
  landValue: number;
}
/** SPEC 11.2: requirements to reach each stage (index = target stage). */
export const UPGRADE_RULES: readonly (UpgradeRule | null)[] = [
  null,
  null,
  { desirability: 55, dense: false, water: false, landValue: 0 },
  { desirability: 80, dense: true, water: true, landValue: 0 },
  { desirability: 105, dense: true, water: true, landValue: 70 },
  { desirability: 130, dense: true, water: true, landValue: 95 },
];

/** SPEC 11.3: decay. */
export const DECAY_CHANCE = 0.2;
export const DECAY_NO_POWER_MONTHS = 3;
export const DECAY_NO_ACCESS_MONTHS = 3;
export const DECAY_DRY_MONTHS = 6;
export const DECAY_DEMAND = -30;
export const DECAY_DESIRABILITY = 20;
export const RECOVER_DEMAND = 10;
export const COLLAPSE_MONTHS = 18;
export const RUBBLE_CLEAR_MONTHS = 6;

/** SPEC 9.2 / 10: draw per resident (R) or job (C, I). */
export const POWER_PER: Record<ZoneClass, number> = { r: 2, c: 3, i: 4 };
export const WATER_PER: Record<ZoneClass, number> = { r: 0.15, c: 0.12, i: 0.25 };

/** SPEC 1.2: growth runs every 2 ticks over one of 12 row bands, so the whole map is visited once a month. */
export const GROWTH_EVERY = 2;
export const GROWTH_BANDS = 12;
/** SPEC 11.2: industrial desirability bonus for rail, highway or a seaport within this many tiles. */
export const INDUSTRY_LINK_RADIUS = 8;

/** Visual variants per stage (SPEC 11.4 asks for at least four). */
export const VARIANTS = 4;

/** SPEC 11.4: wealth tier from land value (low / mid / high). */
export function wealthTier(landValue: number): number {
  return landValue < 85 ? 0 : landValue < 140 ? 1 : 2;
}
/** SPEC 11.4: building era from the calendar year (pre-1950 brick, 1950-1999 concrete, 2000+ glass). */
export function eraOf(year: number): number {
  return year < 1950 ? 0 : year < 2000 ? 1 : 2;
}
/** Structure.variant of a zone building packs the shape variant, the wealth tier and the era. */
export function packVariant(shape: number, tier: number, era: number): number {
  return (shape & 3) | ((tier & 3) << 2) | ((era & 3) << 4);
}
export function unpackVariant(variant: number): { shape: number; tier: number; era: number } {
  return { shape: variant & 3, tier: Math.min(2, (variant >> 2) & 3), era: Math.min(2, (variant >> 4) & 3) };
}

export const CLASS_NAMES: Record<ZoneClass, string> = { r: 'Residential', c: 'Commercial', i: 'Industrial' };
/** Display names per class and stage. */
export const STAGE_NAMES: Record<ZoneClass, readonly string[]> = {
  r: ['Vacant lot', 'Cottages', 'Townhouses', 'Apartments', 'Apartment block', 'Residential tower'],
  c: ['Vacant lot', 'Corner shops', 'Shopping row', 'Office building', 'Office block', 'Commercial tower'],
  i: ['Vacant lot', 'Workshops', 'Small factory', 'Factory', 'Industrial works', 'Heavy industry complex'],
};

/** SPEC 11 / 14: zone building defs (category `zone`, cost 0, level = stage). */
export const ZONE_BUILDING_DEFS: StructureDef[] = [
  {
    key: ZONE_DEFS.r,
    owner: 'zoning',
    name: 'Residential',
    category: 'zone',
    w: 1,
    h: 1,
    cost: 0,
    needsFlat: true,
    needsWaterFromLevel: 3,
    flammability: 50,
    pollution: 0,
    blurb: 'Homes grow here when the zone has power, road access and residential demand.',
  },
  {
    key: ZONE_DEFS.c,
    owner: 'zoning',
    name: 'Commercial',
    category: 'zone',
    w: 1,
    h: 1,
    cost: 0,
    needsFlat: true,
    needsWaterFromLevel: 3,
    flammability: 45,
    pollution: 0,
    blurb: 'Shops and offices grow here when the zone has power, road access and commercial demand.',
  },
  {
    key: ZONE_DEFS.i,
    owner: 'zoning',
    name: 'Industrial',
    category: 'zone',
    w: 1,
    h: 1,
    cost: 0,
    needsFlat: true,
    needsWaterFromLevel: 3,
    flammability: 60,
    pollution: 150,
    blurb: 'Workshops and factories grow here when the zone has power, road access and industrial demand.',
  },
];

/** Zone class of a zone building def key, or null for any other structure. */
export function classOfKey(key: string): ZoneClass | null {
  return key === ZONE_DEFS.r ? 'r' : key === ZONE_DEFS.c ? 'c' : key === ZONE_DEFS.i ? 'i' : null;
}

/** Zone colours (sRGB): residential green, commercial blue, industrial yellow; dense darker (SPEC 4.5). */
export const ZONE_COLORS: readonly number[] = [0, 0x6fd17f, 0x2f9e48, 0x6cb3f2, 0x2a6fc4, 0xf0d060, 0xc29a14];
export const ZONE_LABELS: readonly string[] = [
  'Unzoned',
  'Light residential',
  'Dense residential',
  'Light commercial',
  'Dense commercial',
  'Light industrial',
  'Dense industrial',
];
