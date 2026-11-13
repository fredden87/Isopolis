/**
 * Power slice serializer. Lines and the energised map are tile layers and plant
 * ages live in the structures, so the only extra state is whether a flow
 * recompute is due (kept so a loaded city continues exactly like the original).
 */
import type { SliceSerializer } from '@core/persistence';

export interface PowerSave {
  /** A conductor or structure changed since the last flow computation. */
  pending: boolean;
}

export const POWER_SAVE_VERSION = 1;

export function powerSerializer(get: () => PowerSave, set: (data: PowerSave) => void): SliceSerializer<PowerSave> {
  return {
    key: 'power',
    version: POWER_SAVE_VERSION,
    save: () => ({ pending: get().pending }),
    load: (data) => set({ pending: Boolean(data?.pending) }),
  };
}
