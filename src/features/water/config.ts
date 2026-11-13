/** Water slice constants, structure definitions and pure rules. SPEC 10. */
import type { StructureDef } from '@core/grid';
import { WATER_DEFS } from './contracts';

/** SPEC 10: pipe cost per tile. */
export const PIPE_COST = 4;
/** Removing a pipe in the underground view costs this much per tile (SPEC 7 leaves it open; it matches a power line's bulldoze cost). */
export const PIPE_REMOVE_COST = 1;
/** SPEC 10 (mirrors 9.2): flow recompute interval in ticks. */
export const FLOW_INTERVAL = 12;
/** SPEC 10: pump output and its bonus beside fresh water. */
export const PUMP_OUTPUT = 600;
export const PUMP_FRESH_BONUS = 3;
/** SPEC 10: tower storage and its maximum monthly release. */
export const TOWER_STORAGE = 4000;
export const TOWER_RELEASE = 800;
/** SPEC 10: desalination output. */
export const DESAL_OUTPUT = 2400;

/** SPEC 10 seasons: pump output × 1.2 in Mar–May, × 0.8 in Jun–Aug (month is 0..11). */
export function seasonFactor(month: number): number {
  if (month >= 2 && month <= 4) return 1.2;
  if (month >= 5 && month <= 7) return 0.8;
  return 1;
}

/** SPEC 10: monthly output of a working pump. */
export function pumpOutput(besideFreshWater: boolean, month: number): number {
  return PUMP_OUTPUT * (besideFreshWater ? PUMP_FRESH_BONUS : 1) * seasonFactor(month);
}

/** What a tower can add to its network this month. */
export function towerRelease(stored: number): number {
  return Math.max(0, Math.min(TOWER_RELEASE, stored));
}

/**
 * SPEC 10 tower buffering for one month and one network: towers (in id order) absorb the
 * surplus up to their capacity, or release up to TOWER_RELEASE each to cover a shortfall.
 * Returns the new stored amounts.
 */
export function updateTowers(stored: readonly number[], production: number, demand: number): number[] {
  const out = [...stored];
  if (production >= demand) {
    let surplus = production - demand;
    for (let k = 0; k < out.length && surplus > 0; k++) {
      const add = Math.min(surplus, TOWER_STORAGE - out[k]!);
      if (add <= 0) continue;
      out[k] = out[k]! + add;
      surplus -= add;
    }
  } else {
    let short = demand - production;
    for (let k = 0; k < out.length && short > 0; k++) {
      const rel = Math.min(towerRelease(out[k]!), short);
      out[k] = out[k]! - rel;
      short -= rel;
    }
  }
  return out;
}

const base = { owner: 'water', category: 'utility', budget: 'water' } as const;

/** SPEC 10. Power draws (kW) are our own numbers: SPEC only says "needs power". */
export const WATER_STRUCTURES: readonly StructureDef[] = [
  {
    ...base,
    key: WATER_DEFS.pump,
    name: 'Water Pump',
    w: 1,
    h: 1,
    cost: 150,
    unlockYear: 1900,
    maintenance: 4,
    powerUse: 60,
    jobs: 4,
    flammability: 10,
    blurb: 'Pumps 600 kL a month, three times as much beside a river or lake. Needs power.',
    meta: { output: PUMP_OUTPUT },
  },
  {
    ...base,
    key: WATER_DEFS.tower,
    name: 'Water Tower',
    w: 2,
    h: 2,
    cost: 400,
    unlockYear: 1900,
    maintenance: 6,
    jobs: 2,
    flammability: 10,
    blurb: 'Stores up to 4,000 kL of spare water and releases up to 800 a month during shortages.',
    meta: { storage: TOWER_STORAGE, release: TOWER_RELEASE },
  },
  {
    ...base,
    key: WATER_DEFS.treatment,
    name: 'Treatment Plant',
    w: 2,
    h: 2,
    cost: 900,
    unlockYear: 1935,
    maintenance: 20,
    powerUse: 400,
    jobs: 25,
    pollution: -40,
    flammability: 15,
    blurb: 'Cleans waste water: less pollution nearby and longer lives citywide. Needs power.',
  },
  {
    ...base,
    key: WATER_DEFS.desalination,
    name: 'Desalination Plant',
    w: 3,
    h: 3,
    cost: 2200,
    unlockYear: 1990,
    maintenance: 35,
    powerUse: 1200,
    jobs: 40,
    flammability: 15,
    placement: 'coast',
    blurb: 'Turns sea water into 2,400 kL a month. Must touch the sea. Needs power.',
    meta: { output: DESAL_OUTPUT },
  },
];
