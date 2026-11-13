/**
 * SPEC 7 clearing rules as a pure planner shared by the simulation (authoritative) and the
 * client (live red preview and cost). Per tile the first thing that applies is cleared:
 * a structure (once, ¤3 per footprint tile, protected defs refuse), a network surface
 * (its bulldoze cost), rubble (¤1), trees (¤2), else empty zoned land is de-zoned for free.
 * Water tiles are skipped, except for the bridges standing on them.
 */
import { SURFACE_RUBBLE, type Grid, type Structure, type StructureDef } from '@core/grid';
import { NETWORK_SURFACE_MIN, RUBBLE_COST, STRUCTURE_COST_PER_TILE, TREES_COST } from './config';

/** What the planner needs to know about the world (the sim grid or the client mirror). */
export interface ClearView {
  world: Grid;
  structureAt(i: number): Structure | undefined;
  defOf(key: string): StructureDef | undefined;
  zoneAt(i: number): number;
}

/** What a Clear command does, and what it costs. */
export interface ClearPlan {
  structures: number[];
  surfaces: number[];
  rubble: number[];
  trees: number[];
  dezone: number[];
  cost: number;
  /** A protected structure was among the tiles. */
  protectedHit: boolean;
  /** Every tile that will change (for previews). */
  affected: number[];
}

export function planClear(view: ClearView, tiles: readonly number[]): ClearPlan {
  const world = view.world;
  const plan: ClearPlan = { structures: [], surfaces: [], rubble: [], trees: [], dezone: [], cost: 0, protectedHit: false, affected: [] };
  const seenTile = new Set<number>();
  const seenStructure = new Set<number>();
  for (const raw of tiles) {
    const i = Number(raw);
    if (!Number.isInteger(i) || i < 0 || i >= world.tileCount || seenTile.has(i)) continue;
    seenTile.add(i);
    const s = view.structureAt(i);
    if (s) {
      if (view.defOf(s.key)?.protected) {
        plan.protectedHit = true;
        continue;
      }
      plan.affected.push(i);
      if (seenStructure.has(s.id)) continue;
      seenStructure.add(s.id);
      plan.structures.push(s.id);
      plan.cost += STRUCTURE_COST_PER_TILE * s.w * s.h;
      continue;
    }
    const kind = world.surface.data[i] ?? 0;
    if (kind >= NETWORK_SURFACE_MIN) {
      plan.surfaces.push(i);
      plan.affected.push(i);
      plan.cost += world.surfaces.get(kind)?.bulldozeCost ?? 0;
      continue;
    }
    if (world.isWater(i)) continue;
    if (kind === SURFACE_RUBBLE) {
      plan.rubble.push(i);
      plan.affected.push(i);
      plan.cost += RUBBLE_COST;
    } else if ((world.trees.data[i] ?? 0) > 0) {
      plan.trees.push(i);
      plan.affected.push(i);
      plan.cost += TREES_COST;
    } else if (view.zoneAt(i) !== 0) {
      plan.dezone.push(i);
      plan.affected.push(i);
    }
  }
  return plan;
}

/** Number of things a plan clears. */
export function planSize(plan: ClearPlan): number {
  return plan.structures.length + plan.surfaces.length + plan.rubble.length + plan.trees.length + plan.dezone.length;
}
