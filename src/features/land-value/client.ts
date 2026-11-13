import type { ClientCore } from '@core/client';
import { RAMPS, ramp } from '@core/render';
import { LAND_VALUE_LAYER } from './contracts';
import { LAND_VALUE_BANDS } from './config';

/** Overlay scale: this land value shows as the best colour. */
const FULL = 210;

function css(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/** Registers the client part (the land value overlay and legend) of the land-value slice. */
export function registerClient(client: ClientCore): void {
  client.render.overlays.register({
    id: 'landValue',
    label: 'Land value',
    order: 42,
    deps: [LAND_VALUE_LAYER],
    color: (i, w) => {
      if (w.isWater(i)) return 0;
      const v = w.layers.get(LAND_VALUE_LAYER)?.data[i] ?? 0;
      return ramp(RAMPS.good, v / FULL);
    },
    legend: LAND_VALUE_BANDS.map((b, k) => {
      const lo = k === 0 ? 0 : (LAND_VALUE_BANDS[k - 1]?.max ?? 0);
      const mid = Math.min(255, (lo + Math.min(255, b.max)) / 2);
      return { label: b.label, color: css(ramp(RAMPS.good, mid / FULL) >>> 8) };
    }),
  });
}
