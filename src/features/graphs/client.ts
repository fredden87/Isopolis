import type { ClientCore } from '@core/client';
import { GRAPHS_CSS, registerGraphsWindow } from './ui/graphsWindow';
import { MAP_CSS, registerMapWindow } from './ui/mapWindow';

/** Registers the client part of the graphs slice: the Graphs and Map windows (SPEC 27). */
export function registerClient(client: ClientCore): void {
  client.ui.addStyles('graphs', GRAPHS_CSS + MAP_CSS);
  registerGraphsWindow(client);
  registerMapWindow(client);
}
