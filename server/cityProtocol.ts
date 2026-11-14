/**
 * Messages between a city (server/city.ts, the main thread) and its simulation worker
 * (server/simWorker.ts, a worker_thread). The worker is the browser's simulation worker plus a
 * pacer: `SimHost` and `SimCore` exactly as in the browser, driven by a `Sequencer` on the wall
 * clock, reporting every player's results.
 */
import type { CommandNet, CommandResult } from '../src/core/bus/commands';
import type { NewGameOptions } from '../src/core/sim/contracts';
import type { ToClient } from '../src/core/worker/protocol';

export type ToCityWorker =
  /** Starts the city: from save text (the save codec's JSON), or a new map. Answered by `ready`. */
  | { t: 'init'; save: string | null; newGame?: Partial<NewGameOptions> }
  /**
   * A player's command, already checked by the city (role, rules, validator). `player` is the actor
   * (-1: the server itself, e.g. a speed decided by vote). Answered by a `result` under (player, seq).
   */
  | { t: 'cmd'; player: number; seq: number; name: string; payload: unknown; net: CommandNet }
  /** Pauses or resumes the clock without changing the speed setting (an empty city pauses). */
  | { t: 'run'; on: boolean }
  /** Asks for the save text (autosave, shutdown, download). Answered by `saved`. */
  | { t: 'save'; id: number };

export type FromCityWorker =
  | { t: 'ready'; tick: number }
  /** A message of the simulation: `snapshot`, `diff`, or `result` (with `player`). */
  | { t: 'sim'; msg: ToClient }
  | { t: 'saved'; id: number; text: string | null; error?: string; tick: number }
  /** The city could not start (a damaged save). */
  | { t: 'failed'; error: string };

/** A command result for (player, seq). */
export interface CityResult {
  player: number;
  seq: number;
  result: CommandResult<unknown>;
}
