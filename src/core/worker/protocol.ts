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
  reason: 'init' | 'new' | 'load';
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

export type ToClient = SnapshotMsg | DiffMsg | ResultMsg;

export type ToSim = { t: 'hello' } | { t: 'cmd'; id: number; name: string; payload: unknown };

/** Transport between client and simulation. */
export interface SimConnection {
  post(msg: ToSim): void;
  onMessage: ((msg: ToClient) => void) | null;
  close(): void;
}
