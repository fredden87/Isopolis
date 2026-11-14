/** Arcologies slice constants, structure definitions and the fill / drain rule. SPEC 24. */
import { formatInt } from '@core/sim';
import type { StructureDef } from '@core/grid';
import { ARCOLOGY_DEFS } from './contracts';

/** SPEC 24: residents arrive or leave at up to this share of capacity per month. */
export const FILL_SHARE = 0.05;
/** SPEC 24: draw per resident. */
export const POWER_PER_RESIDENT = 1.5;
export const WATER_PER_RESIDENT = 0.12;
/** Our addition: the empty building still runs lifts, lights and pumps, so it needs power (and water) before anyone moves in. */
export const BASE_POWER = 200;
export const BASE_WATER = 100;

function arcology(key: string, name: string, year: number, residents: number, capacity: number, cost: number, upkeep: number, blurb: string, extra: Partial<StructureDef> = {}): StructureDef {
  const noWater = extra.meta?.['noWater'] === 1;
  return {
    key,
    owner: 'arcologies',
    name,
    category: 'arcology',
    budget: 'build',
    w: 4,
    h: 4,
    cost,
    unlockYear: year,
    maintenance: upkeep,
    powerUse: BASE_POWER,
    waterUse: noWater ? 0 : BASE_WATER,
    flammability: 20,
    blurb,
    ...extra,
    meta: { residents, capacity, ...(extra.meta ?? {}) },
  };
}

/** SPEC 24. */
export const ARCOLOGY_STRUCTURES: readonly StructureDef[] = [
  arcology(ARCOLOGY_DEFS.beacon, 'Beacon Commons', 2000, 30000, 8000, 60000, 150, 'A stepped glass ziggurat for 8,000 people with 1,500 jobs inside.', { jobs: 1500 }),
  arcology(ARCOLOGY_DEFS.verdant, 'Verdant Spire', 2030, 50000, 12000, 90000, 180, 'A terraced garden tower for 12,000. Cleans the air and lifts land value.', {
    landValue: 25,
    landValueRadius: 10,
    pollution: -30,
  }),
  arcology(ARCOLOGY_DEFS.ironreach, 'Ironreach Bastion', 2060, 80000, 18000, 120000, 220, 'A buttressed industrial keep for 18,000 with 6,000 jobs. Smoky and rough.', {
    jobs: 6000,
    pollution: 90,
    crime: 20,
    crimeRadius: 8,
  }),
  arcology(ARCOLOGY_DEFS.aurora, 'Aurora Ring', 2090, 120000, 24000, 180000, 260, 'A ring city on pylons around a glowing core. Makes its own water.', {
    meta: { noWater: 1 },
  }),
];

export function residentsNeeded(def: StructureDef): number {
  return def.meta?.['residents'] ?? 0;
}
export function capacityOf(def: StructureDef): number {
  return def.meta?.['capacity'] ?? 0;
}
export function needsWater(def: StructureDef): boolean {
  return def.meta?.['noWater'] !== 1;
}
export function lockText(def: StructureDef): string {
  return `Needs ${formatInt(residentsNeeded(def))} residents`;
}

/**
 * SPEC 24 monthly rule: residents fill toward capacity by up to 5% of it while residential
 * demand is positive and the arcology is powered (and watered, unless it makes its own);
 * they leave at 5% a month while it is unpowered.
 */
export function nextPopulation(pop: number, capacity: number, demandR: number, powered: boolean, watered: boolean): number {
  const step = Math.ceil(capacity * FILL_SHARE);
  if (!powered) return Math.max(0, pop - step);
  if (watered && demandR > 0) return Math.min(capacity, pop + step);
  return pop;
}

/** Power (kW) and water (kL/month) draw for a population. */
export function drawFor(pop: number, def: StructureDef): { powerUse: number; waterUse: number } {
  return {
    powerUse: BASE_POWER + Math.round(pop * POWER_PER_RESIDENT),
    waterUse: needsWater(def) ? BASE_WATER + Math.round(pop * WATER_PER_RESIDENT) : 0,
  };
}
