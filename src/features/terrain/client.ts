/** Client part of the terrain slice: rendering, Landscape tools and the New City dialog (SPEC 3, 6). */
import type { ClientCore } from '@core/client';
import { registerTerrainRender } from './render/surface';
import { installNewCity } from './ui/newCity';
import { installTerrainTools } from './ui/tools';

/** Registers the client part (rendering, tools, windows) of the terrain slice. */
export function registerClient(client: ClientCore): void {
  registerTerrainRender(client);
  installTerrainTools(client);
  installNewCity(client);
}
