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
}

/**
 * A network snapshot of this simulation (join, resync): the save, plus what a follower needs to
 * continue exactly from this point. Taken between frames.
 */
export interface FollowerSnapshot {
  tick: number;
  save: unknown;
  extra: {
    speed: number;
    upTo: number;
    frame: number;
    queue: FrameCmd[];
    volatile: unknown;
    /** Results of the latest commands, so a player resynced from this snapshot learns how theirs went. */
    recent: Array<{ player: number; seq: number; result: CommandResult<unknown> }>;
    speedCmds: number;
  };
}

export interface NetSnapshotMsg {
  t: 'netSnapshot';
  id: number;
  snapshot: FollowerSnapshot;
}

/** Per-slice state hashes at a month start (multiplayer hash checks, step 3.1). */
export interface HashAtMsg {
  t: 'hashAt';
  tick: number;
  slices: Record<string, string>;
}

export type ToClient = SnapshotMsg | DiffMsg | ResultMsg | NetSnapshotMsg | HashAtMsg;

export type ToSim =
  /**
   * `player` is this client's id in the session: results of its frame commands are reported.
   * `hashes`: report per-slice hashes at every month start (multiplayer only; it costs time).
   */
  | { t: 'hello'; player?: number; hashes?: boolean }
  /** Session settings that change while playing (becoming a host or a guest). */
  | { t: 'net'; player: number; hashes: boolean }
  /** Asks for a FollowerSnapshot (posted as `netSnapshot` with the same id). */
  | { t: 'snapshotReq'; id: number }
  /** Replaces the simulation with a snapshot from the session (join, resync). */
  | { t: 'loadSnapshot'; snapshot: FollowerSnapshot; reason: 'join' | 'resync' }
  /** A local or host command: runs at once, outside the frame stream. */
  | { t: 'cmd'; id: number; name: string; payload: unknown }
  | FrameMsg;

/** Transport between client and simulation. */
export interface SimConnection {
  post(msg: ToSim): void;
  onMessage: ((msg: ToClient) => void) | null;
  close(): void;
}
