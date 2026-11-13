import type { ClientCore } from '@core/client';
import { ZONE_BUILDING_DEFS } from './config';
import { registerZoneRendering } from './render/zones';
import { registerZoneTools } from './ui/tools';

/** Registers the client part (rendering, tools, overlays) of the zoning slice. */
export function registerClient(client: ClientCore): void {
  client.world.defs.define(ZONE_BUILDING_DEFS);
  registerZoneRendering(client);
  registerZoneTools(client);
}
