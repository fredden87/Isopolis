/** Messages between the client and the simulation (worker or in-process). */
import type { CommandResult } from '../bus/commands';
import type { LayerData } from '../grid/layers';
import type { Structure } from '../grid/structures';

export interface SimState {
  tick: number;
  year: number;
  /** 0..11 */
  month: number;
  speed: number;
  founded: boolean;
  name: string;
  funds: number;
  size: number;
  seaLevel: number;
  difficulty: number;
  seed: number;
  /** Sequence number of the last frame the simulation received (0 before the first). */
  frame: number;
  /**
   * Last frame the simulation has finished: its ticks are run and its commands applied (a paused
   * simulation with nothing queued has finished every frame it received).
   */
  doneFrame: number;
  /** Highest tick the simulation may run to (the last frame's `upTo`). */
  upTo: number;
  /** Commands that arrived after their tick had passed (always 0 unless something is wrong). */
  late: number;
  /**
   * Speed commands from frames applied so far. The sequencer trusts `speed` only when this
   * equals the number it has stamped, so a report from before a speed change is not taken for after.
   */
  speedCmds: number;
  /** Average milliseconds of work per tick lately (the sequencer sizes the Warp lead with it). */
  tickMs: number;
}

/** One sequenced command: run it when the clock shows `tick` (before tick + 1 runs). */
export interface FrameCmd {
  tick: number;
  /** Player id in the session roster. */
  player: number;
  /** The player's own command number; the result is reported under it. */
  seq: number;
  name: string;
  payload: unknown;
}

/**
 * From the sequencer: run every tick up to `upTo`, applying these commands at their ticks.
 * While the game is paused the simulation applies queued commands at once, in order (they
 * reach every player at the same paused tick, so the outcome is the same everywhere).
 */
export interface FrameMsg {
  t: 'frame';
  seq: number;
  upTo: number;
  cmds: FrameCmd[];
}

export interface LayerPatch {
  id: string;
  /** Full replacement of the layer. */
  all?: LayerData;
  /** Sparse update: cell indices and their new values. */
  idx?: Uint32Array;
  val?: LayerData;
}

export interface StructurePatch {
  add: Structure[];
  chg: Structure[];
  del: number[];
}

export interface SnapshotMsg {
  t: 'snapshot';
  /** `sync`: the city was replaced by the session's (join, resync); keep the camera and the tool. */
  reason: 'init' | 'new' | 'load' | 'sync';
  state: SimState;
  layers: LayerPatch[];
  structures: Structure[];
  models: Array<[string, unknown]>;
  /** Bulk layers and how they travel from the city server (LayerSpec.sync); the browser ignores it. */
  classes?: Record<string, 'slow' | 'demand'>;
}

export interface DiffMsg {
  t: 'diff';
  state: SimState;
  layers: LayerPatch[];
  structures: StructurePatch | null;
  models: Array<[string, unknown]>;
  events: Array<[string, unknown]>;
}

export interface ResultMsg {
  t: 'result';
  id: number;
  result: CommandResult<unknown>;
  /** The player whose command this was (the city server's host reports every player's results). */
  player?: number;
}

export type ToClient = SnapshotMsg | DiffMsg | ResultMsg;

export type ToSim =
  /** `player`: this client's id; results of its frame commands are reported (0 in single player). */
  | { t: 'hello'; player?: number }
  /**
   * A local or host command: runs at once, outside the frame stream. `player`: the actor (the city
   * server names the player; a browser's own simulation uses its session's player).
   */
  | { t: 'cmd'; id: number; name: string; payload: unknown; player?: number }
  | FrameMsg;

/** Transport between client and simulation. */
export interface SimConnection {
  post(msg: ToSim): void;
  onMessage: ((msg: ToClient) => void) | null;
  close(): void;
}
