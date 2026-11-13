import type { ClientCore } from '@core/client';
import { RAMPS, ramp } from '@core/render';
import { STATION_DEFS, TRANSPORT_SURFACES } from './config';
import { SURFACE_RAIL, SURFACE_RAMP, SURFACE_ROAD, TRANSPORT_LAYERS } from './contracts';
import { registerNetworkRender } from './render/networks';
import { registerStationViews } from './render/stations';
import { registerVehicles } from './render/vehicles';
import { registerTransportTools } from './ui/tools';

/** Registers the client part (rendering, tools, windows) of the transport slice. */
export function registerClient(client: ClientCore): void {
  const { world, render } = client;
  for (const kind of TRANSPORT_SURFACES) world.surfaces.define({ ...kind });
  world.defs.define(STATION_DEFS);

  registerNetworkRender(client);
  registerStationViews(client);
  registerVehicles(client);
  registerTransportTools(client);

  // SPEC 4.5: congestion ramp on network tiles.
  render.overlays.register({
    id: 'traffic',
    label: 'Traffic',
    order: 30,
    deps: [TRANSPORT_LAYERS.traffic, 'surface'],
    color: (i, w) => {
      const s = w.surface.data[i] ?? 0;
      if (s < SURFACE_ROAD || s > SURFACE_RAMP || s === SURFACE_RAIL) return 0;
      const t = w.hasLayer(TRANSPORT_LAYERS.traffic) ? (w.layer(TRANSPORT_LAYERS.traffic).data[i] ?? 0) : 0;
      return ramp(RAMPS.heat, 0.1 + (t / 255) * 0.9, 0xe8);
    },
    legend: [
      { label: 'Free flowing', color: '#38a169' },
      { label: 'Busy', color: '#ecc94b' },
      { label: 'Congested', color: '#dd6b20' },
      { label: 'Gridlock', color: '#c53030' },
    ],
  });
}
