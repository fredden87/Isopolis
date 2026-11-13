/** Arcologies slice serializer: which arcologies the city has unlocked (they stay unlocked). */
import type { SliceSerializer } from '@core/persistence';

export interface ArcologiesSave {
  /** Def keys, sorted. */
  unlocked: string[];
}

export const ARCOLOGIES_SAVE_VERSION = 1;

export function arcologiesSerializer(get: () => ArcologiesSave, set: (data: ArcologiesSave) => void): SliceSerializer<ArcologiesSave> {
  return {
    key: 'arcologies',
    version: ARCOLOGIES_SAVE_VERSION,
    save: () => ({ unlocked: [...get().unlocked].sort() }),
    load: (data) => set({ unlocked: Array.isArray(data?.unlocked) ? data.unlocked.filter((k): k is string => typeof k === 'string') : [] }),
  };
}
