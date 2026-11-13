/** Recreation slice serializer: the monthly amenity score (read by demand between recomputes). */
import type { SliceSerializer } from '@core/persistence';

export interface RecreationSave {
  amenity: number;
}

export const RECREATION_SAVE_VERSION = 1;

export function recreationSerializer(get: () => RecreationSave, set: (data: RecreationSave) => void): SliceSerializer<RecreationSave> {
  return {
    key: 'recreation',
    version: RECREATION_SAVE_VERSION,
    save: () => ({ amenity: get().amenity }),
    load: (data) => {
      const a = Number(data?.amenity);
      set({ amenity: Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 0 });
    },
  };
}
