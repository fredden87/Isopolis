/** Worker bootstrap: creates the SimCore, registers the slices and serves messages. */
import { SimCore } from '../sim/simCore';
import { SimHost } from './host';
import type { ToClient, ToSim } from './protocol';

export type SimRegistrar = (sim: SimCore) => void;

/** Builds a fully registered simulation (used by the worker, the soak test and integration tests). */
export function createSim(registrars: readonly SimRegistrar[]): SimCore {
  const sim = new SimCore();
  for (const register of registrars) register(sim);
  return sim;
}

interface WorkerScope {
  postMessage(msg: unknown, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent) => void) | null;
}

/** Call from the worker entry module. */
export function bootWorker(registrars: readonly SimRegistrar[]): void {
  const scope = self as unknown as WorkerScope;
  const sim = createSim(registrars);
  const host = new SimHost(sim, (msg: ToClient, transfer) => scope.postMessage(msg, transfer));
  sim.newGame({ seed: (Date.now() & 0x7fffffff) | 1 });
  scope.onmessage = (ev: MessageEvent) => host.receive(ev.data as ToSim);
  host.start();
}
