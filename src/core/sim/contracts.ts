/** Events, commands and read models exposed by core/ itself. */
import { defineCommand } from '../bus/commands';
import { defineEvent } from '../bus/events';
import { defineModel } from '../bus/queries';
import type { RemoveReason, Structure } from '../grid/structures';
import type { SaveData } from '../persistence/save';

export interface NewGameOptions {
  /** 64, 128 or 256. */
  size: number;
  seed: number;
  name: string;
  startYear: number;
  /** Index into DIFFICULTIES. */
  difficulty: number;
  /** Terrain generator parameters; interpreted by the terrain slice. */
  terrain: Record<string, number | boolean>;
}

export const DIFFICULTIES = [
  { id: 0, name: 'Breezy', funds: 20000, loan: 0 },
  { id: 1, name: 'Steady', funds: 10000, loan: 0 },
  { id: 2, name: 'Gritty', funds: 10000, loan: 10000 },
] as const;

export const START_YEARS = [1900, 1950, 2000, 2050] as const;

export type NoticeKind = 'info' | 'good' | 'warn' | 'alert';
export interface Notice {
  text: string;
  kind: NoticeKind;
  /** Tile to jump to when the message is clicked. */
  tile?: number;
  /** Notices with the same tag are rate limited (see SimCore.notify). */
  tag?: string;
  /** Months before a notice with the same tag may repeat. Default 12. */
  cooldown?: number;
}

export interface InspectRow {
  group: string;
  label: string;
  value: string;
}
export interface InspectResult {
  tile: number;
  title: string;
  subtitle: string;
  rows: InspectRow[];
}

export const CoreEvents = {
  /** Every slice clears its state back to defaults. Emitted before a new game and before a load. */
  Reset: defineEvent<void>('core.reset'),
  /** A new map must be generated (the terrain slice listens). */
  NewGame: defineEvent<NewGameOptions>('core.newGame'),
  /** State was replaced wholesale: rebuild derived caches from layers, structures and slice state. */
  Rebuild: defineEvent<{ reason: 'new' | 'load' | 'undo' }>('core.rebuild'),
  Founded: defineEvent<{ year: number }>('core.founded', { client: true }),
  /** First tick of a month, before any system runs. `index` counts months since founding. */
  MonthStarted: defineEvent<{ year: number; month: number; index: number }>('core.month', { client: true }),
  YearStarted: defineEvent<{ year: number }>('core.year', { client: true }),
  StructureAdded: defineEvent<{ id: number }>('core.structureAdded'),
  /** The structure is already gone from the store and the tile layers. */
  StructureRemoved: defineEvent<{ structure: Structure; reason: RemoveReason }>('core.structureRemoved'),
  /** A non-structure surface tile was cleared (bulldozer, fire, disaster). `kind` is the old surface id. */
  TileCleared: defineEvent<{ i: number; kind: number; reason: RemoveReason }>('core.tileCleared'),
  /** Corner heights or water changed inside the tile rectangle (inclusive). */
  TerrainChanged: defineEvent<{ x0: number; y0: number; x1: number; y1: number }>('core.terrainChanged'),
  Notice: defineEvent<Notice>('core.notice', { client: true }),
};

export const CoreCommands = {
  NewGame: defineCommand<Partial<NewGameOptions>, void>('core.newGame', { when: 'any' }),
  /** Ends terrain-edit mode: the clock starts and building is allowed. */
  Found: defineCommand<void, void>('core.found', { when: 'any' }),
  SetSpeed: defineCommand<{ speed: number }, void>('core.setSpeed', { when: 'any' }),
  Rename: defineCommand<{ name: string }, void>('core.rename', { when: 'any' }),
  /** Generic "build this structure here"; charges the def's cost. */
  PlaceStructure: defineCommand<{ key: string; x: number; y: number }, { id: number }>('core.placeStructure', {
    undoable: true,
  }),
  /** Reverts the last undoable player command if it happened in the current month. */
  Undo: defineCommand<void, { refund: number }>('core.undo'),
  Save: defineCommand<void, SaveData>('core.save', { when: 'any' }),
  Load: defineCommand<SaveData, void>('core.load', { when: 'any' }),
  Inspect: defineCommand<{ i: number }, InspectResult>('core.inspect', { when: 'any' }),
  /** Returns the deterministic state hash (tests, e2e save/load comparison). */
  Hash: defineCommand<void, string>('core.hash', { when: 'any' }),
  /** Advances the simulation by `ticks` immediately (e2e tests and tools; ignores the speed setting). */
  Step: defineCommand<{ ticks: number }, { tick: number }>('core.step'),
};

export interface PerfModel {
  /** Average milliseconds per tick over the last measurement window. */
  tickMs: number;
  ticksPerSecond: number;
}

export const CoreModels = {
  /** def key -> reason it cannot be built right now (missing keys are buildable). */
  Locks: defineModel<Record<string, string>>('core.locks'),
  Perf: defineModel<PerfModel>('core.perf'),
};
