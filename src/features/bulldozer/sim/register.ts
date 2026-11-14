/** Simulation part of the bulldozer slice: clearing and the demolition charge (SPEC 7). */
import { formatInt } from '@core/sim';
import { fail, ok } from '@core/bus';
import type { SimCore } from '@core/sim';
import { DisastersCommands } from '@features/disasters/contracts';
import { ZoningCommands, ZoningQ, ZONING_LAYERS } from '@features/zoning/contracts';
import { BLAST_COST, BLAST_FIRE_CHANCE, BLAST_RADIUS, BULLDOZE_BUDGET, NETWORK_SURFACE_MIN } from '../config';
import { BulldozerCommands } from '../contracts';
import { planClear, planSize, type ClearView } from '../plan';

const notEnoughFunds = (cost: number): string => `Not enough funds (needs ¤${formatInt(cost)})`;

/** The simulation's view for the clear planner. */
function simView(sim: SimCore): ClearView {
  return {
    world: sim.world,
    structureAt: (i) => sim.structures.at(i),
    defOf: (key) => sim.structures.defs.get(key),
    zoneAt: (i) => {
      const zoning = sim.queries.tryGet(ZoningQ);
      if (zoning) return zoning.zoneAt(i);
      return sim.world.hasLayer(ZONING_LAYERS.zone) ? sim.world.layer(ZONING_LAYERS.zone).get(i) : 0;
    },
  };
}

/** Registers the simulation part of the bulldozer slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;

  sim.commands.handle(BulldozerCommands.Clear, ({ tiles }) => {
    const plan = planClear(simView(sim), Array.isArray(tiles) ? tiles : []);
    if (planSize(plan) === 0) return fail(plan.protectedHit ? 'This building cannot be demolished' : 'Nothing to clear here');
    if (plan.cost > 0 && !sim.treasury.canAfford(plan.cost)) return fail(notEnoughFunds(plan.cost));
    let cleared = 0;
    for (const id of plan.structures) if (sim.structures.remove(id, 'bulldoze')) cleared++;
    for (const i of plan.surfaces) {
      sim.clearSurface(i, 'bulldoze');
      cleared++;
    }
    for (const i of plan.rubble) {
      sim.clearSurface(i, 'bulldoze');
      cleared++;
    }
    for (const i of plan.trees) {
      world.trees.set(i, 0);
      cleared++;
    }
    if (plan.dezone.length > 0) {
      const r = sim.commands.execute(ZoningCommands.Dezone, { tiles: plan.dezone });
      if (r.ok) cleared += r.data.dezoned;
      else if (cleared === 0) return fail(r.error);
    }
    if (cleared === 0) return fail('Nothing to clear here');
    if (plan.cost > 0) sim.treasury.spend(plan.cost, BULLDOZE_BUDGET);
    return ok({ cleared }, plan.cost);
  });

  sim.commands.handle(BulldozerCommands.Blast, ({ i }) => {
    if (!Number.isInteger(i) || i < 0 || i >= world.tileCount) return fail('Outside the city limits');
    if (!sim.treasury.canAfford(BLAST_COST)) return fail(notEnoughFunds(BLAST_COST));
    const cx = world.xOf(i);
    const cy = world.yOf(i);
    const ids: number[] = [];
    const area: number[] = [];
    for (let y = cy - BLAST_RADIUS; y <= cy + BLAST_RADIUS; y++) {
      for (let x = cx - BLAST_RADIUS; x <= cx + BLAST_RADIUS; x++) {
        if (!world.inBounds(x, y)) continue;
        const t = world.idx(x, y);
        area.push(t);
        const s = sim.structures.at(t);
        if (s && !ids.includes(s.id) && !sim.structures.defs.get(s.key)?.protected) ids.push(s.id);
      }
    }
    let destroyed = 0;
    for (const id of ids) if (sim.structures.remove(id, 'disaster')) destroyed++;
    for (const t of area) {
      if ((world.surface.data[t] ?? 0) >= NETWORK_SURFACE_MIN) {
        sim.clearSurface(t, 'disaster', !world.isWater(t));
        destroyed++;
      }
      if ((world.trees.data[t] ?? 0) > 0) world.trees.set(t, 0);
    }
    if (sim.rng.chance(BLAST_FIRE_CHANCE)) sim.commands.execute(DisastersCommands.Trigger, { kind: 'fire', tile: i });
    sim.treasury.spend(BLAST_COST, BULLDOZE_BUDGET);
    return ok({ destroyed }, BLAST_COST);
  });
}
