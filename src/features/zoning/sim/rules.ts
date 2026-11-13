/** Pure zone growth rules (SPEC 11). No state, no queries: easy to test. */
import type { ZoneClass } from '../contracts';
import {
  CAPACITY,
  DECAY_DEMAND,
  DECAY_DESIRABILITY,
  DECAY_DRY_MONTHS,
  DECAY_NO_ACCESS_MONTHS,
  DECAY_NO_POWER_MONTHS,
  LIGHT_MAX_STAGE,
  MAX_STAGE,
  POWER_PER,
  UPGRADE_RULES,
  WATER_PER,
} from '../config';

export interface DesirabilityInputs {
  /** Land value 0..255. */
  landValue: number;
  /** Air pollution 0..255. */
  pollution: number;
  /** Crime 0..255. */
  crime: number;
  /** Traffic next to the building 0..255. */
  traffic: number;
  /** Commuter success around the building 0..1. */
  commute: number;
  /** Rail, highway or a seaport within 8 tiles. */
  freightLink: boolean;
}

/** SPEC 11.2: desirability 0..255 per class. */
export function desirability(cls: ZoneClass, d: DesirabilityInputs): number {
  let v: number;
  if (cls === 'r') {
    v = 40 + 0.9 * d.landValue - 0.8 * d.pollution - 0.6 * d.crime - 0.25 * d.traffic + 30 * d.commute;
  } else if (cls === 'c') {
    v = 50 + 0.6 * d.landValue + 0.35 * Math.min(120, d.traffic) - 0.5 * d.crime - 0.3 * d.pollution;
  } else {
    v = 110 - 0.25 * d.landValue - 0.2 * d.crime + (d.freightLink ? 25 : 0);
  }
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** SPEC 11.1: residents or jobs of a building. */
export function occupants(cls: ZoneClass, stage: number, tiles: number, occupancy: number): number {
  const cap = CAPACITY[cls][Math.max(0, Math.min(MAX_STAGE, stage))] ?? 0;
  return Math.round((cap * tiles * Math.max(0, Math.min(100, occupancy))) / 100);
}

/** SPEC 9.2 / 10: power draw (kW) and water draw (kL/month) for `amount` residents or jobs. */
export function utilityDraw(cls: ZoneClass, amount: number, powerMod: number, waterMod: number): { power: number; water: number } {
  return {
    power: Math.round(amount * POWER_PER[cls] * powerMod),
    water: Math.round(amount * WATER_PER[cls] * waterMod),
  };
}

export interface UpgradeContext {
  cls: ZoneClass;
  /** Target stage (current + 1). */
  target: number;
  dense: boolean;
  watered: boolean;
  desirability: number;
  landValue: number;
}

/** SPEC 11.2: the reason a building cannot reach `target`, or null when the stage rules allow it. */
export function upgradeBlocker(u: UpgradeContext): string | null {
  if (u.target > MAX_STAGE) return 'Fully developed';
  const rule = UPGRADE_RULES[u.target];
  if (!rule) return null;
  if (!u.dense && u.target > LIGHT_MAX_STAGE) return 'Light zones stop at stage 2: zone dense to grow taller';
  if (rule.dense && !u.dense) return 'Needs a dense zone';
  if (rule.water && !u.watered) return 'Needs water to grow taller';
  if (u.desirability < rule.desirability) return `Needs desirability ${rule.desirability} (now ${u.desirability})`;
  if (rule.landValue > 0 && u.cls !== 'i' && u.landValue < rule.landValue) {
    return `Needs land value ${rule.landValue} (now ${Math.round(u.landValue)})`;
  }
  return null;
}

export interface DecayContext {
  stage: number;
  noPowerMonths: number;
  noAccessMonths: number;
  dryMonths: number;
  demand: number;
  desirability: number;
}

/** SPEC 11.3: why a building is decaying this month, or null when nothing holds. */
export function decayCause(c: DecayContext): string | null {
  if (c.noPowerMonths >= DECAY_NO_POWER_MONTHS) return `No power for ${DECAY_NO_POWER_MONTHS}+ months`;
  if (c.noAccessMonths >= DECAY_NO_ACCESS_MONTHS) return `No road access for ${DECAY_NO_ACCESS_MONTHS}+ months`;
  if (c.demand < DECAY_DEMAND) return 'Demand has collapsed';
  if (c.desirability < DECAY_DESIRABILITY) return 'Nobody wants to live or work here';
  if (c.stage >= 3 && c.dryMonths >= DECAY_DRY_MONTHS) return `No water for ${DECAY_DRY_MONTHS}+ months`;
  return null;
}

/** Chebyshev distance transform (unit steps in 8 directions), capped at 255. `out[i] = 0` on source tiles. */
export function chebyshevDistance(size: number, isSource: (i: number) => boolean, out: Uint8Array): void {
  const n = size * size;
  for (let i = 0; i < n; i++) out[i] = isSource(i) ? 0 : 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      let d = out[i]!;
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, out[i - 1]! + 1);
      if (y > 0) {
        d = Math.min(d, out[i - size]! + 1);
        if (x > 0) d = Math.min(d, out[i - size - 1]! + 1);
        if (x < size - 1) d = Math.min(d, out[i - size + 1]! + 1);
      }
      out[i] = Math.min(255, d);
    }
  }
  for (let y = size - 1; y >= 0; y--) {
    for (let x = size - 1; x >= 0; x--) {
      const i = y * size + x;
      let d = out[i]!;
      if (d === 0) continue;
      if (x < size - 1) d = Math.min(d, out[i + 1]! + 1);
      if (y < size - 1) {
        d = Math.min(d, out[i + size]! + 1);
        if (x < size - 1) d = Math.min(d, out[i + size + 1]! + 1);
        if (x > 0) d = Math.min(d, out[i + size - 1]! + 1);
      }
      out[i] = Math.min(255, d);
    }
  }
}
