import { fail, ok } from '@core/bus';
import { S_ABANDONED } from '@core/grid';
import { CoreEvents, charge, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import {
  ZONE_IND_DENSE,
  ZONE_NONE,
  ZONING_LAYERS,
  ZoningCommands,
  ZoningModels,
  ZoningQ,
  zoneClass,
  zoneIsDense,
  type ZoneClass,
} from '../contracts';
import {
  GROWTH_BANDS,
  GROWTH_EVERY,
  ZONE_BUILDING_DEFS,
  ZONE_COST_DENSE,
  ZONE_COST_LIGHT,
  classOfKey,
} from '../config';
import { ZoneGrowth } from './growth';
import { BuildingStates, type ZoningSave } from './state';

/** Layer id of the rubble timers on zoned tiles (not synced, persisted). */
export const RUBBLE_LAYER = 'zoning.rubble';

/** Registers the simulation part of the zoning slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  const zone = world.addLayer<Uint8Array>({ id: ZONING_LAYERS.zone, type: 'u8', sync: true });
  const rubble = world.addLayer<Uint8Array>({ id: RUBBLE_LAYER, type: 'u8' });
  sim.structures.define(ZONE_BUILDING_DEFS);
  // Zone buildings grow by themselves; the generic "place structure" command must not build them.
  for (const def of ZONE_BUILDING_DEFS) {
    sim.structures.setValidator(def.key, () => 'Zone buildings grow by themselves: draw a zone instead');
  }

  const states = new BuildingStates();
  const growth = new ZoneGrowth(sim, zone, rubble, states);

  // ---------------------------------------------------------------- derived counts (ZoningQ)
  let countsDirty = true;
  const counts = [0, 0, 0, 0, 0, 0, 0];
  const vacant: Record<ZoneClass, number> = { r: 0, c: 0, i: 0 };
  growth.onZonesChanged = () => {
    countsDirty = true;
  };
  const refreshCounts = (): void => {
    if (!countsDirty) return;
    countsDirty = false;
    counts.fill(0);
    vacant.r = vacant.c = vacant.i = 0;
    const data = zone.data;
    const sid = world.structure.data;
    for (let i = 0; i < data.length; i++) {
      const z = data[i] ?? 0;
      if (z === ZONE_NONE || z > ZONE_IND_DENSE) continue;
      counts[z] = (counts[z] ?? 0) + 1;
      if ((sid[i] ?? 0) === 0) {
        const cls = zoneClass(z);
        if (cls) vacant[cls]++;
      }
    }
  };

  const publishStats = (): void => {
    refreshCounts();
    const buildings = { r: 0, c: 0, i: 0 };
    let abandoned = 0;
    for (const s of sim.structures.ofOwner('zoning')) {
      const cls = classOfKey(s.key);
      if (!cls) continue;
      buildings[cls]++;
      if (s.state & S_ABANDONED) abandoned++;
    }
    sim.models.set(ZoningModels.Stats, { zonedTiles: counts.slice(), buildings, abandoned });
  };

  sim.events.on(CoreEvents.Reset, () => {
    states.clear();
    growth.invalidate();
    countsDirty = true;
  });
  sim.events.on(CoreEvents.Rebuild, () => {
    growth.invalidate();
    countsDirty = true;
    publishStats();
  });
  sim.events.on(CoreEvents.StructureAdded, ({ id }) => {
    countsDirty = true;
    const s = sim.structures.get(id);
    if (!s || classOfKey(s.key)) return;
    // Another building now stands on these tiles: they lose their zone.
    for (let yy = s.y; yy < s.y + s.h; yy++) {
      for (let xx = s.x; xx < s.x + s.w; xx++) {
        const i = world.idx(xx, yy);
        if ((zone.data[i] ?? 0) !== ZONE_NONE) zone.set(i, ZONE_NONE);
      }
    }
  });
  sim.events.on(CoreEvents.StructureRemoved, ({ structure }) => {
    countsDirty = true;
    if (classOfKey(structure.key)) states.delete(structure.id);
  });

  // ---------------------------------------------------------------- commands
  const zoneable = (i: number): boolean =>
    Number.isInteger(i) && i >= 0 && i < world.tileCount && (zone.data[i] ?? 0) === ZONE_NONE && world.isBuildable(i);

  sim.commands.handle(ZoningCommands.Zone, (payload) => {
    const z = Number(payload?.zone);
    if (!Number.isInteger(z) || z <= ZONE_NONE || z > ZONE_IND_DENSE) return fail('Unknown zone type');
    const tiles = Array.isArray(payload?.tiles) ? payload.tiles : [];
    const seen = new Set<number>();
    const valid: number[] = [];
    for (const raw of tiles) {
      const i = Number(raw);
      if (seen.has(i)) continue;
      seen.add(i);
      if (zoneable(i)) valid.push(i);
    }
    if (valid.length === 0) return fail('Nothing to zone here: zones need open, dry, unzoned land');
    const cost = valid.length * (zoneIsDense(z) ? ZONE_COST_DENSE : ZONE_COST_LIGHT);
    return charge(sim, cost, 'build', () => {
      for (const i of valid) {
        zone.set(i, z);
        rubble.set(i, 0);
      }
      countsDirty = true;
      publishStats();
      return ok({ zoned: valid.length }, cost);
    });
  });

  sim.commands.handle(ZoningCommands.Dezone, (payload) => {
    const tiles = Array.isArray(payload?.tiles) ? payload.tiles : [];
    let dezoned = 0;
    for (const raw of tiles) {
      const i = Number(raw);
      if (!Number.isInteger(i) || i < 0 || i >= world.tileCount) continue;
      if ((zone.data[i] ?? 0) === ZONE_NONE || (world.structure.data[i] ?? 0) !== 0) continue;
      zone.set(i, ZONE_NONE);
      rubble.set(i, 0);
      dezoned++;
    }
    if (dezoned === 0) return fail('Nothing to de-zone here: only empty zoned land can be de-zoned');
    countsDirty = true;
    publishStats();
    return ok({ dezoned });
  });

  // ---------------------------------------------------------------- queries
  sim.queries.provide(ZoningQ, {
    zoneAt: (i) => zone.data[i] ?? 0,
    zonedTiles: () => {
      refreshCounts();
      return counts.slice();
    },
    vacantTiles: (cls) => {
      refreshCounts();
      return vacant[cls] ?? 0;
    },
  });

  // ---------------------------------------------------------------- systems
  sim.systems.add({
    id: 'zoning.growth',
    phase: Phase.Growth,
    order: 0,
    every: GROWTH_EVERY,
    run: () => {
      const band = Math.floor(sim.clock.tick / GROWTH_EVERY) % GROWTH_BANDS;
      growth.visitBand(band);
    },
  });
  sim.systems.add({
    id: 'zoning.stats',
    phase: Phase.Growth,
    order: 5,
    every: 'month',
    run: () => {
      publishStats();
      const t = growth.tally;
      const waitingPower = t.waitingPower;
      const waitingAccess = t.waitingAccess;
      t.waitingPower = 0;
      t.waitingAccess = 0;
      if (waitingPower >= 12) {
        sim.notify({
          text: 'New buildings are waiting for power: connect your zones to a power plant',
          kind: 'warn',
          tag: 'zoning.noPower',
          cooldown: 12,
        });
      }
      if (waitingAccess >= 12) {
        sim.notify({
          text: 'Zones need a road within 3 tiles before anything can be built',
          kind: 'warn',
          tag: 'zoning.noAccess',
          cooldown: 12,
        });
      }
    },
  });

  // ---------------------------------------------------------------- persistence
  sim.persistence.register<ZoningSave>({
    key: 'zoning',
    version: 1,
    save: () => states.save(),
    load: (data) => states.load(data),
  });

  // ---------------------------------------------------------------- inspection
  sim.inspect.add((i, rows) => {
    for (const r of growth.explain(i)) rows.push(r);
  }, 20);
}
