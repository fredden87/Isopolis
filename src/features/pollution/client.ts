import type { ClientCore } from '@core/client';
import { RAMPS, ramp } from '@core/render';
import { POLLUTION_LAYER } from './contracts';
import { POLLUTION_BANDS } from './config';

/** Overlay scale: this much pollution shows as the darkest colour. */
const FULL = 190;

function css(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/** Registers the client part (the pollution overlay and legend) of the pollution slice. */
export function registerClient(client: ClientCore): void {
  client.render.overlays.register({
    id: 'pollution',
    label: 'Pollution',
    order: 40,
    deps: [POLLUTION_LAYER],
    color: (i, w) => {
      if (w.isWater(i)) return 0;
      const v = w.layers.get(POLLUTION_LAYER)?.data[i] ?? 0;
      return ramp(RAMPS.smog, v / FULL, v < 6 ? 0x60 : 0xd0);
    },
    legend: POLLUTION_BANDS.map((b, k) => {
      const lo = k === 0 ? 0 : (POLLUTION_BANDS[k - 1]?.max ?? 0);
      const mid = Math.min(255, (lo + Math.min(255, b.max)) / 2);
      return { label: b.label, color: css(ramp(RAMPS.smog, mid / FULL) >>> 8) };
    }),
  });
}
