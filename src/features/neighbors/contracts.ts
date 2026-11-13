/** neighbors slice contract. SPEC.md section 20. */
import { defineModel, defineQuery } from '@core/bus';

export interface NeighborInfo {
  /** 0 north, 1 east, 2 south, 3 west. */
  edge: number;
  name: string;
  population: number;
  /** Network links to this neighbour. */
  road: number;
  highway: number;
  rail: number;
  /** Reached across open sea (needs a seaport instead of links). */
  overseas: boolean;
}

export interface NeighborsQueries {
  /** Additive demand bonus from trade with neighbours (each in 0..25). */
  demandBonus(): { r: number; c: number; i: number };
  /** Total number of edge links (road + highway + rail). */
  connectionCount(): number;
  list(): NeighborInfo[];
}
export const NeighborsQ = defineQuery<NeighborsQueries>('neighbors');

export const NeighborsModels = { List: defineModel<NeighborInfo[]>('neighbors.list') };

/** The current trade bonus (same values as NeighborsQ.demandBonus()), for the Neighbours window. */
export const NeighborsBonusModel = defineModel<{ r: number; c: number; i: number }>('neighbors.bonus');
