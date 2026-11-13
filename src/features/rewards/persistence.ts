/** Rewards slice serializer: which milestone buildings the city has been granted. */
import type { SliceSerializer } from '@core/persistence';

export interface RewardsSave {
  /** Def keys, sorted. */
  granted: string[];
}

export const REWARDS_SAVE_VERSION = 1;

export function rewardsSerializer(get: () => RewardsSave, set: (data: RewardsSave) => void): SliceSerializer<RewardsSave> {
  return {
    key: 'rewards',
    version: REWARDS_SAVE_VERSION,
    save: () => ({ granted: [...get().granted].sort() }),
    load: (data) => set({ granted: Array.isArray(data?.granted) ? data.granted.filter((k): k is string => typeof k === 'string') : [] }),
  };
}
