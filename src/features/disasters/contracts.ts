/** disasters slice contract. SPEC.md section 23. */
import { defineCommand, defineEvent, defineModel, defineQuery } from '@core/bus';
import { bool, object, oneOf, optional, tile } from '@core/bus/validate';

export type DisasterKind =
  | 'fire'
  | 'flood'
  | 'tornado'
  | 'earthquake'
  | 'cyclone'
  | 'riot'
  | 'meltdown'
  | 'beamMisfire'
  | 'airCrash'
  | 'mossback';

export const DISASTER_KINDS: readonly DisasterKind[] = [
  'fire',
  'flood',
  'tornado',
  'earthquake',
  'cyclone',
  'riot',
  'meltdown',
  'beamMisfire',
  'airCrash',
  'mossback',
];

export const DISASTER_LAYERS = {
  /** u8, synced: fire intensity 0..255. */
  fire: 'disasters.fire',
  /** u8, synced: flood depth 0..3. */
  flood: 'disasters.flood',
  /** u8, synced: radioactive contamination 0..255. */
  radiation: 'disasters.radiation',
  /** u8, synced: riot intensity 0..255. */
  riot: 'disasters.riot',
} as const;

export interface DisastersQueries {
  isBurning(i: number): boolean;
  /** Contamination 0..255; nothing grows where it is above 0. */
  radiationAt(i: number): number;
  /** Number of disasters currently in progress. */
  activeCount(): number;
}
export const DisastersQ = defineQuery<DisastersQueries>('disasters');

export const DisastersCommands = {
  /** Starts a disaster now (Disasters menu). `tile` picks the location where that makes sense. */
  Trigger: defineCommand<{ kind: DisasterKind; tile?: number }, { tile: number }>('disasters.trigger', {
    validate: object({ kind: oneOf(...DISASTER_KINDS), tile: optional(tile) }),
  }),
  /** Enables or disables random occurrences of one kind, or of all kinds with `all`. */
  SetEnabled: defineCommand<{ kind: DisasterKind | 'all'; on: boolean }, void>('disasters.setEnabled', {
    validate: object({ kind: oneOf(...DISASTER_KINDS, 'all'), on: bool }),
  }),
  /** Sends an emergency unit to a tile. One unit per working station; re-dispatching moves the oldest unit. */
  Dispatch: defineCommand<{ unit: 'fire' | 'police'; tile: number }, { units: number }>('disasters.dispatch', {
    validate: object({ unit: oneOf('fire', 'police'), tile }),
  }),
};

export const DisastersEvents = {
  Started: defineEvent<{ kind: DisasterKind; tile: number }>('disasters.started', { client: true }),
  Ended: defineEvent<{ kind: DisasterKind }>('disasters.ended', { client: true }),
  /** A visible one-off effect: `explosion`, `quake` (camera shake), `crash`, `scorch`. */
  Effect: defineEvent<{ effect: string; tile: number; power: number }>('disasters.effect', { client: true }),
};

export interface DisasterActor {
  kind: DisasterKind;
  /** Position in tile coordinates (fractional). */
  x: number;
  y: number;
  /** Heading in radians. */
  heading: number;
}
export interface DisastersModel {
  /** Master switch and per-kind switches for random disasters. */
  enabled: boolean;
  kinds: Record<DisasterKind, boolean>;
  active: DisasterKind[];
  /** Moving things to draw: tornado funnel, Mossback, cyclone eye. */
  actors: DisasterActor[];
  units: Array<{ unit: 'fire' | 'police'; tile: number }>;
  available: { fire: number; police: number };
}
export const DisastersModels = { State: defineModel<DisastersModel>('disasters.state') };
