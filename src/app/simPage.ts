/**
 * The simulation without the renderer: the production worker and a SimClient, nothing else.
 * Served as `sim.html`; the cross-browser determinism test (tests/e2e/determinism.spec.ts)
 * uses it because headless browsers on machines without a GPU may have no WebGL at all.
 */
import { SimClient } from '@core/client';
import { workerConnection } from '@core/worker';

declare global {
  interface Window {
    /** Test handle of sim.html. */
    __sim?: { client: SimClient; ready: Promise<void> };
  }
}

const client = new SimClient(workerConnection(new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' })));
window.__sim = { client, ready: client.ready };
