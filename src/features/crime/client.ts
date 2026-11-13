import type { ClientCore } from '@core/client';
import { RAMPS, ramp } from '@core/render';
import { CRIME_LAYER } from './contracts';
import { CRIME_BANDS } from './config';

/** Overlay scale: this much crime shows as the hottest colour. */
const FULL = 170;

function css(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/** Registers the client part (the crime overlay and legend) of the crime slice. */
export function registerClient(client: ClientCore): void {
  client.render.overlays.register({
    id: 'crime',
    label: 'Crime',
    order: 41,
    deps: [CRIME_LAYER],
    color: (i, w) => {
      if (w.isWater(i)) return 0;
      const v = w.layers.get(CRIME_LAYER)?.data[i] ?? 0;
      return ramp(RAMPS.heat, v / FULL, v < 4 ? 0x50 : 0xd0);
    },
    legend: CRIME_BANDS.map((b, k) => {
      const lo = k === 0 ? 0 : (CRIME_BANDS[k - 1]?.max ?? 0);
      const mid = Math.min(255, (lo + Math.min(255, b.max)) / 2);
      return { label: b.label, color: css(ramp(RAMPS.heat, mid / FULL) >>> 8) };
    }),
  });
}
