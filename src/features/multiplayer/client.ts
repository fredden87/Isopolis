/**
 * Client part of the multiplayer slice (docs/MULTIPLAYER_SERVER_PLAN.md): the Multiplayer menu,
 * the Players and Chat windows and the connection badge, all for the city server
 * (`server.ts`). The networking lives in `core/net`; this slice only shows it.
 */
import type { ClientCore } from '@core/client';
import { ServerSession } from '@core/net/serverSession';
import { registerServerMultiplayer, type ServerMultiplayerControl } from './server';
import { MULTIPLAYER_CSS } from './ui/styles';

/** Test and tool handle: `window.__iso.multiplayer`. */
export type MultiplayerControl = ServerMultiplayerControl;

export function registerClient(client: ClientCore): MultiplayerControl {
  const { ui } = client;
  ui.addStyles('multiplayer', MULTIPLAYER_CSS);
  ui.menu.addMenu('multiplayer', 'Multiplayer', 45);
  // A page opened from a city link arrives with its session in place (app/main.ts).
  const server = registerServerMultiplayer(client, client.sim.session instanceof ServerSession ? client.sim.session : null);

  ui.windows.register({
    id: 'multiplayer.players',
    title: 'Players',
    width: 340,
    menu: false,
    render: (body) => server.renderPlayers(body),
  });
  ui.windows.register({
    id: 'multiplayer.chat',
    title: 'Chat',
    width: 320,
    height: 320,
    menu: false,
    render: (body) => server.renderChat(body),
  });
  ui.hotkeys.bind(
    'Enter',
    () => {
      if (server.active()) ui.windows.open('multiplayer.chat');
    },
    { description: 'Chat (multiplayer)' },
  );
  return server.control;
}
