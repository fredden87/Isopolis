/** Rewards slice structure definitions and thresholds. SPEC 25. */
import { formatInt } from '@core/sim';
import type { StructureDef } from '@core/grid';
import { REWARD_DEFS } from './contracts';

export const ALREADY_BUILT = 'Already built';

function reward(key: string, name: string, threshold: number, size: number, blurb: string, extra: Partial<StructureDef>): StructureDef {
  return {
    key,
    owner: 'rewards',
    name,
    category: 'reward',
    w: size,
    h: size,
    cost: 0,
    flammability: 20,
    blurb,
    ...extra,
    meta: { threshold, ...(extra.meta ?? {}) },
  };
}

/** SPEC 25, in threshold order. */
export const REWARD_STRUCTURES: readonly StructureDef[] = [
  reward(REWARD_DEFS.lodge, "Founder's Lodge", 2000, 2, 'A timber lodge for the mayor, granted at 2,000 residents. Land value +20 nearby.', {
    landValue: 20,
    landValueRadius: 8,
  }),
  reward(REWARD_DEFS.hall, 'Civic Hall', 10000, 3, 'A domed hall for the council, granted at 10,000 residents. Land value up, crime down nearby.', {
    landValue: 15,
    landValueRadius: 10,
    crime: -15,
    crimeRadius: 10,
    jobs: 150,
  }),
  reward(REWARD_DEFS.monument, "Founders' Monument", 30000, 1, 'A gilded obelisk, granted at 30,000 residents. Land value +25 nearby.', {
    landValue: 25,
    landValueRadius: 6,
    flammability: 0,
  }),
  reward(REWARD_DEFS.otter, 'Otter Pavilion', 60000, 3, 'A whimsical water garden with a famous otter fountain, granted at 60,000 residents. Counts 15,000 amenity points.', {
    landValue: 30,
    landValueRadius: 10,
    meta: { amenity: 15000 },
  }),
  reward(REWARD_DEFS.plaza, 'Skyline Medal Plaza', 100000, 2, 'A plaza crowned by a giant medal, granted at 100,000 residents. Land value +35 nearby.', {
    landValue: 35,
    landValueRadius: 8,
  }),
];

export function thresholdOf(def: StructureDef): number {
  return def.meta?.['threshold'] ?? 0;
}

export function needsText(def: StructureDef): string {
  return `Needs ${formatInt(thresholdOf(def))} residents`;
}

export type RewardStatus = 'locked' | 'granted' | 'built';

/** Lock reason for a reward: not granted yet, already standing, or none (may be built). */
export function rewardLock(def: StructureDef, status: RewardStatus): string | null {
  if (status === 'locked') return needsText(def);
  if (status === 'built') return ALREADY_BUILT;
  return null;
}
