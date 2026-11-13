/** rewards slice contract: milestone buildings. SPEC.md section 25. */
import { defineModel } from '@core/bus';

export const REWARD_DEFS = {
  lodge: 'rewards.lodge',
  hall: 'rewards.hall',
  monument: 'rewards.monument',
  otter: 'rewards.otterPavilion',
  plaza: 'rewards.medalPlaza',
} as const;

export interface RewardRow {
  key: string;
  name: string;
  /** Residents needed. */
  threshold: number;
  /** granted = may be built once; built = already placed. */
  status: 'locked' | 'granted' | 'built';
}
export const RewardsModels = { Rows: defineModel<RewardRow[]>('rewards.rows') };
