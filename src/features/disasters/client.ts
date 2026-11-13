/** Client part of the disasters slice: visual effects, menus, Emergency tools and sounds (SPEC 23). */
import type { ClientCore } from '@core/client';
import { registerActors } from './render/actors';
import { registerEffects } from './render/effects';
import { registerHazards } from './render/hazards';
import { registerDisasterUi } from './ui/menus';

/** Registers the client part (rendering, tools, windows) of the disasters slice. */
export function registerClient(client: ClientCore): void {
  registerHazards(client);
  registerActors(client);
  registerEffects(client);
  registerDisasterUi(client);
}
