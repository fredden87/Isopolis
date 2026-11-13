/**
 * Water slice serializer. Pipes and the pressure map are tile layers and tower
 * storage lives in Structure.value, so the only extra state is whether a flow
 * recompute is due (kept so a loaded city continues exactly like the original).
 */
import type { SliceSerializer } from '@core/persistence';

export interface WaterSave {
  /** A conductor or structure changed since the last flow computation. */
  pending: boolean;
}

export const WATER_SAVE_VERSION = 1;

export function waterSerializer(get: () => WaterSave, set: (data: WaterSave) => void): SliceSerializer<WaterSave> {
  return {
    key: 'water',
    version: WATER_SAVE_VERSION,
    save: () => ({ pending: get().pending }),
    load: (data) => set({ pending: Boolean(data?.pending) }),
  };
}
