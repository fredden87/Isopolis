/**
 * Composition root of the browser app: connects to the simulation worker, builds the
 * ClientCore and registers every slice's client part.
 *
 * URL parameters (used by the end-to-end tests and for quick manual checks):
 *   ?autostart        skip the New City dialog and found a city immediately
 *   &size=64|128|256  map size        &seed=N  map seed       &year=N  start year
 *   &flat             completely flat test map
 *   &local            run the simulation on the main thread instead of a worker
 *   &quality=low|medium|high
 *   &models=crafted|classic   Blender-built or procedural models (docs/BLENDER_ASSETS_PLAN.md)
 *   ?gallery          every model on a flat test map (the review scene of the asset work)
 *   &shading=standard PBR shading experiment (docs/GRAPHICS_PLAN.md step 3.4c); default is lambert
 *   ?demo             load the demo city at start-up
 *   ?city=ID          play in a city on the city server (an invite link; `main` is the shared
 *                     city; docs/MULTIPLAYER_SERVER_PLAN.md). `&name=` for the player name,
 *                     `&mptransport=ws` to skip WebRTC, `&mplatency=`, `&mpjitter=`, `&mploss=`
 *                     to simulate a bad network
 */
import { ClientCore } from '@core/client';
import { LoopbackSession, type SessionPort } from '@core/net';
import { setCityShading } from '@core/render';
import { CoreCommands } from '@core/sim';
import { localConnection, workerConnection, type SimConnection } from '@core/worker';
import { loadDemoCity } from '@features/demo-city/client';
import { registerClient as registerMultiplayer, type MultiplayerControl } from '@features/multiplayer/client';
import { cityFromLocation, citySession, storedName, storeName } from '@features/multiplayer/connect';
import { CLIENT_SLICES } from './clientSlices';
import { openGallery, type Gallery } from './gallery';
import { SIM_SLICES } from './simSlices';

declare global {
  interface Window {
    /** Debug / test handle. */
    __iso?: { client: ClientCore; ready: Promise<void>; errors: string[]; gallery?: Gallery; multiplayer?: MultiplayerControl };
  }
}

async function main(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) throw new Error('Missing #app element');
  const params = new URLSearchParams(location.search);
  const errors: string[] = [];
  window.addEventListener('error', (ev) => errors.push(String(ev.message)));
  window.addEventListener('unhandledrejection', (ev) => errors.push(String(ev.reason)));

  // A city server link: the city runs on the server, this page only draws it (no local simulation).
  const city = cityFromLocation();
  let session: SessionPort = new LoopbackSession();
  let joinError: string | null = null;
  let conn: SimConnection | null = null;
  if (city) {
    const name = params.get('name') ?? storedName();
    storeName(name);
    const s = citySession(city, name);
    try {
      await s.connect();
      session = s;
      conn = s.connection;
    } catch (err) {
      joinError = err instanceof Error ? err.message : String(err);
    }
  }
  if (!conn) {
    if (params.has('local') || typeof Worker === 'undefined') conn = localConnection(SIM_SLICES, { autoStart: true, seed: (Date.now() & 0x7fffffff) | 1 });
    else conn = workerConnection(new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' }));
  }

  // City materials are created while the client is built, so the shading model is chosen first.
  if (params.get('shading') === 'standard') setCityShading('standard');
  const autostart = params.has('autostart');
  const demo = params.has('demo');
  const gallery = params.has('gallery');
  // Single player is a session of one: a loopback sequencer paces the local simulation.
  const client = new ClientCore(conn, root, { skipIntro: autostart || demo || gallery || city !== null, session });
  session.start();
  const quality = params.get('quality');
  if (quality === 'low' || quality === 'medium' || quality === 'high') client.settings.set('quality', quality);
  const models = params.get('models');
  if (models === 'crafted' || models === 'classic') client.settings.set('models', models);
  // `&experiments=detail,bevels,portraits` switches on experiments of the crafted models (all off by default).
  const experiments = params.get('experiments');
  if (experiments !== null) {
    const on = experiments.split(',');
    client.settings.set('detailTexture', on.includes('detail'));
    client.settings.set('smoothBevels', on.includes('bevels'));
    client.settings.set('portraits', on.includes('portraits'));
  }
  for (const register of CLIENT_SLICES) register(client);
  const multiplayer = registerMultiplayer(client);
  if (joinError) void client.ui.dialogs.alert('Could not join', `The city on the city server could not be opened (${joinError}). You can play on your own instead.`);
  client.render.attach(client.ui.canvas);
  // The start-up pack is awaited before the first city is shown; the other packs follow in the
  // background and rebuild the models that were drawn procedurally until then.
  const assets = client.render.assets.loadStartup().then(() => void client.render.assets.loadRest());

  const ready = (async (): Promise<void> => {
    await Promise.all([client.sim.ready, assets]);
    if (autostart) {
      const size = Number(params.get('size') ?? 64);
      await client.sim.exec(CoreCommands.NewGame, {
        size: [64, 128, 256].includes(size) ? size : 64,
        seed: Number(params.get('seed') ?? 7),
        startYear: Number(params.get('year') ?? 2000),
        name: params.get('name') ?? 'Testopolis',
        difficulty: Number(params.get('difficulty') ?? 0),
        terrain: params.has('flat') ? { flat: true } : {},
      });
      await client.sim.exec(CoreCommands.Found, undefined);
    }
    if (demo) await loadDemoCity(client);
    if (gallery && window.__iso) window.__iso.gallery = await openGallery(client, params);
  })();
  window.__iso = { client, ready, errors, multiplayer };
  await ready;
}

main().catch((err) => {
  console.error(err);
  const root = document.getElementById('app');
  if (root) root.textContent = `Isopolis could not start: ${err instanceof Error ? err.message : String(err)}`;
});
