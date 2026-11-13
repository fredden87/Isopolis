import type { ClientCore } from '@core/client';
import { DEMO } from './config';
import { DemoCommands } from './contracts';

/**
 * Loads the demo city. The pre-built save (made by `npm run demo:build`) loads at once; if
 * it is missing or no longer loadable the city is built live by the scripted mayor instead.
 */
export async function loadDemoCity(client: ClientCore): Promise<boolean> {
  let loaded = false;
  try {
    const text = (await import('./demo.save.json?raw')).default;
    loaded = await client.importJson(text);
  } catch {
    loaded = false;
  }
  if (!loaded) {
    client.ui.toast(`Building ${DEMO.name}… this takes a few seconds`, 'info', 6000);
    const result = await client.run(DemoCommands.Load, undefined);
    loaded = result.ok;
    if (result.ok) client.ui.toast(`${DEMO.name}: ${result.data.population.toLocaleString('en-US')} residents`, 'good');
  }
  if (loaded) {
    client.ui.dialogs.closeAll();
    const c = client.world.size / 2;
    client.render.camera.focus(c, c, client.render.heightAt(c, c), true);
  }
  return loaded;
}

/** Registers the client part of the demo-city slice: File ▸ Load demo city. */
export function registerClient(client: ClientCore): void {
  client.ui.menu.add('file', {
    id: 'demo',
    label: 'Load demo city',
    order: 70,
    separator: true,
    action: () => {
      if (!client.sim.state.founded) {
        void loadDemoCity(client);
        return;
      }
      void client.ui.dialogs
        .confirm('Load demo city', `Replace the current city with ${DEMO.name}, a ready-made city of about 40,000 residents? Unsaved progress is lost.`, 'Load demo')
        .then((yes) => {
          if (yes) void loadDemoCity(client);
        });
    },
  });
}
