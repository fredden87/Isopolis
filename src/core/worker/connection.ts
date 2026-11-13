/** Client-side transports to the simulation. */
import { SimCore } from '../sim/simCore';
import type { SimRegistrar } from './bootstrap';
import { SimHost } from './host';
import type { SimConnection, ToClient, ToSim } from './protocol';

/** Connects to a simulation running in a Web Worker. */
export function workerConnection(worker: Worker): SimConnection {
  const conn: SimConnection = {
    onMessage: null,
    post: (msg: ToSim) => worker.postMessage(msg),
    close: () => worker.terminate(),
  };
  worker.onmessage = (ev: MessageEvent) => conn.onMessage?.(ev.data as ToClient);
  worker.onerror = (ev) => console.error('Simulation worker error:', ev.message);
  return conn;
}

export interface LocalConnection extends SimConnection {
  readonly sim: SimCore;
  readonly host: SimHost;
}

/**
 * Runs the simulation in-process. Used by tests (deterministic, synchronous) and as a
 * fallback when Web Workers are unavailable. With `autoStart` the host paces itself
 * with timers exactly as it does inside the worker.
 */
export function localConnection(registrars: readonly SimRegistrar[], opts: { autoStart?: boolean; seed?: number } = {}): LocalConnection {
  const sim = new SimCore();
  for (const register of registrars) register(sim);
  const conn: LocalConnection = {
    sim,
    host: undefined as unknown as SimHost,
    onMessage: null,
    post: (msg: ToSim) => host.receive(structuredClone(msg)),
    close: () => host.stop(),
  };
  const host = new SimHost(sim, (msg) => conn.onMessage?.(msg));
  (conn as { host: SimHost }).host = host;
  sim.newGame({ seed: opts.seed ?? 1 });
  if (opts.autoStart) host.start();
  return conn;
}
