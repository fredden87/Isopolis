import { describe, expect, it } from 'vitest';
import {
  SURFACE_NONE,
  SURFACE_RUBBLE,
  S_ABANDONED,
  S_CONSTRUCTING,
  S_NO_ACCESS,
  WATER_SALT,
  type Structure,
} from '@core/grid';
import { CoreCommands, createTestSim, runMonths, type SimCore } from '@core/sim';
import { DemandQ } from '@features/demand/contracts';
import { DisastersQ } from '@features/disasters/contracts';
import { LandValueQ } from '@features/land-value/contracts';
import { PowerQ } from '@features/power/contracts';
import { TransportQ } from '@features/transport/contracts';
import { WaterQ } from '@features/water/contracts';
import {
  ZONE_DEFS,
  ZONE_RES_DENSE,
  ZONE_RES_LIGHT,
  ZONING_LAYERS,
  ZoningCommands,
  ZoningModels,
  ZoningQ,
  type ZoneClass,
} from './contracts';
import { registerSim } from './sim/register';
import { decayCause, desirability, occupants, upgradeBlocker, utilityDraw } from './sim/rules';

interface Fakes {
  demand: { r: number; c: number; i: number };
  powered: boolean;
  access: boolean;
  watered: boolean;
  radiation: number;
  landValue: number | null;
}

function makeSim(over: Partial<Fakes> = {}, seed = 12345): { sim: SimCore; f: Fakes } {
  const f: Fakes = {
    demand: { r: 50, c: 50, i: 50 },
    powered: true,
    access: true,
    watered: true,
    radiation: 0,
    landValue: null,
    ...over,
  };
  const sim = createTestSim({
    size: 64,
    seed,
    funds: 100000,
    register: (s) => {
      registerSim(s);
      s.queries.provide(DemandQ, { r: () => f.demand.r, c: () => f.demand.c, i: () => f.demand.i });
      s.queries.provide(PowerQ, { isPowered: () => f.powered, capacity: () => 1000, demand: () => 0, plantCount: () => 0 });
      s.queries.provide(WaterQ, { isWatered: () => f.watered, supply: () => 1000, demand: () => 0 });
      s.queries.provide(TransportQ, {
        hasAccess: () => f.access,
        trafficAt: () => 0,
        isRoad: () => false,
        commuteScore: () => 1,
        averageTraffic: () => 0,
        edgeLinks: () => [
          { road: 0, highway: 0, rail: 0 },
          { road: 0, highway: 0, rail: 0 },
          { road: 0, highway: 0, rail: 0 },
          { road: 0, highway: 0, rail: 0 },
        ],
        transitShare: () => 0,
      });
      s.queries.provide(DisastersQ, { isBurning: () => false, radiationAt: () => f.radiation, activeCount: () => 0 });
      if (f.landValue !== null) {
        const lv = f.landValue;
        s.queries.provide(LandValueQ, { at: () => lv, average: () => lv });
      }
    },
  });
  return { sim, f };
}

function rect(sim: SimCore, x0: number, y0: number, w: number, h: number): number[] {
  return sim.world.rectTiles(x0, y0, w, h);
}

function zone(sim: SimCore, tiles: number[], z: number): void {
  const r = sim.commands.execute(ZoningCommands.Zone, { zone: z, tiles }, 'player');
  expect(r.ok).toBe(true);
}

function build(sim: SimCore, cls: ZoneClass, x: number, y: number, level: number, state = 0, size = 1): Structure {
  const s = sim.structures.place(ZONE_DEFS[cls], x, y, { level, state, w: size, h: size }, true);
  if (typeof s === 'string') throw new Error(s);
  return s;
}

function zoneBuildings(sim: SimCore): Structure[] {
  return [...sim.structures.ofOwner('zoning')];
}

describe('zoning: placement', () => {
  it('zones only free, dry, unzoned tiles and charges per tile', () => {
    const { sim } = makeSim();
    const tiles = rect(sim, 10, 10, 3, 3);
    sim.world.water.data[tiles[0]!] = WATER_SALT;
    sim.world.surface.data[tiles[1]!] = 10;
    const before = sim.treasury.funds;
    const r = sim.commands.execute(ZoningCommands.Zone, { zone: ZONE_RES_LIGHT, tiles }, 'player');
    expect(r.ok && r.data.zoned).toBe(7);
    expect(sim.treasury.funds).toBe(before - 7 * 5);
    const zoneLayer = sim.world.layer(ZONING_LAYERS.zone).data;
    expect(zoneLayer[tiles[0]!]).toBe(0);
    expect(zoneLayer[tiles[1]!]).toBe(0);
    expect(zoneLayer[tiles[2]!]).toBe(ZONE_RES_LIGHT);
    // Already zoned: nothing to do.
    const again = sim.commands.execute(ZoningCommands.Zone, { zone: ZONE_RES_DENSE, tiles: tiles.slice(2) }, 'player');
    expect(again.ok).toBe(false);
    // Dense costs 10 per tile.
    const dense = sim.commands.execute(ZoningCommands.Zone, { zone: ZONE_RES_DENSE, tiles: rect(sim, 20, 20, 2, 2) }, 'player');
    expect(dense.ok && dense.cost).toBe(40);
    const q = sim.queries.get(ZoningQ);
    expect(q.zoneAt(tiles[2]!)).toBe(ZONE_RES_LIGHT);
    expect(q.zonedTiles()[ZONE_RES_LIGHT]).toBe(7);
    expect(q.zonedTiles()[ZONE_RES_DENSE]).toBe(4);
    expect(q.vacantTiles('r')).toBe(11);
    expect(sim.models.get(ZoningModels.Stats)?.zonedTiles[ZONE_RES_LIGHT]).toBe(7);
  });

  it('refuses unknown zones and unaffordable zoning', () => {
    const { sim } = makeSim();
    expect(sim.commands.execute(ZoningCommands.Zone, { zone: 9, tiles: [5] }, 'player').ok).toBe(false);
    sim.treasury.reset(20);
    const r = sim.commands.execute(ZoningCommands.Zone, { zone: ZONE_RES_LIGHT, tiles: rect(sim, 0, 0, 3, 3) }, 'player');
    expect(r.ok).toBe(false);
    expect(sim.treasury.funds).toBe(20);
    expect(sim.world.layer(ZONING_LAYERS.zone).data[0]).toBe(0);
  });

  it('undoes zoning within the month and refunds it', () => {
    const { sim } = makeSim();
    const before = sim.treasury.funds;
    const tiles = rect(sim, 30, 30, 4, 2);
    zone(sim, tiles, ZONE_RES_DENSE);
    expect(sim.treasury.funds).toBe(before - 80);
    const u = sim.commands.execute(CoreCommands.Undo, undefined, 'player');
    expect(u.ok).toBe(true);
    expect(sim.treasury.funds).toBe(before);
    for (const i of tiles) expect(sim.world.layer(ZONING_LAYERS.zone).data[i]).toBe(0);
    expect(sim.queries.get(ZoningQ).zonedTiles()[ZONE_RES_DENSE]).toBe(0);
  });

  it('de-zones empty tiles only', () => {
    const { sim } = makeSim();
    const tiles = rect(sim, 5, 30, 2, 1);
    zone(sim, tiles, ZONE_RES_LIGHT);
    build(sim, 'r', 5, 30, 1);
    const r = sim.commands.execute(ZoningCommands.Dezone, { tiles }, 'player');
    expect(r.ok && r.data.dezoned).toBe(1);
    const z = sim.world.layer(ZONING_LAYERS.zone).data;
    expect(z[tiles[0]!]).toBe(ZONE_RES_LIGHT);
    expect(z[tiles[1]!]).toBe(0);
  });

  it('does not let the generic place command build zone buildings', () => {
    const { sim } = makeSim();
    const r = sim.commands.execute(CoreCommands.PlaceStructure, { key: ZONE_DEFS.r, x: 3, y: 3 }, 'player');
    expect(r.ok).toBe(false);
  });
});

describe('zoning: growth', () => {
  const grown = (over: Partial<Fakes>): number => {
    const { sim } = makeSim(over);
    zone(sim, rect(sim, 20, 20, 8, 8), ZONE_RES_LIGHT);
    runMonths(sim, 3);
    return zoneBuildings(sim).length;
  };

  it('starts buildings on powered, accessible tiles with demand', () => {
    expect(grown({})).toBeGreaterThan(0);
  });
  it('needs power', () => {
    expect(grown({ powered: false })).toBe(0);
  });
  it('needs transport access', () => {
    expect(grown({ access: false })).toBe(0);
  });
  it('needs demand above 5', () => {
    expect(grown({ demand: { r: 5, c: 50, i: 50 } })).toBe(0);
  });
  it('does not grow on radiation', () => {
    expect(grown({ radiation: 40 })).toBe(0);
  });

  it('new buildings are under construction for two months, then fill 25% per month', () => {
    const { sim } = makeSim({ demand: { r: 10, c: 0, i: 0 } });
    zone(sim, [sim.world.idx(5, 1)], ZONE_RES_LIGHT);
    const s = build(sim, 'r', 5, 1, 1, S_CONSTRUCTING);
    runMonths(sim, 1);
    expect(s.state & S_CONSTRUCTING).toBe(S_CONSTRUCTING);
    expect(s.pop).toBe(0);
    runMonths(sim, 1);
    expect(s.state & S_CONSTRUCTING).toBe(0);
    expect(s.pop).toBe(2);
    runMonths(sim, 1);
    expect(s.pop).toBe(4);
    runMonths(sim, 2);
    expect(s.pop).toBe(8);
    expect(s.powerUse).toBe(16);
    expect(s.waterUse).toBe(1);
    expect(s.level).toBe(1);
  });

  it('flags buildings without road access', () => {
    const { sim } = makeSim({ access: false, demand: { r: 10, c: 0, i: 0 } });
    zone(sim, [sim.world.idx(7, 2)], ZONE_RES_LIGHT);
    const s = build(sim, 'r', 7, 2, 1);
    runMonths(sim, 1);
    expect(s.state & S_NO_ACCESS).toBe(S_NO_ACCESS);
  });

  it('replaces four small buildings with a 2×2 at stage 3', () => {
    const { sim } = makeSim({ demand: { r: 100, c: 0, i: 0 } });
    zone(sim, rect(sim, 8, 1, 2, 2), ZONE_RES_DENSE);
    const small = [build(sim, 'r', 8, 1, 2), build(sim, 'r', 9, 1, 2), build(sim, 'r', 8, 2, 2), build(sim, 'r', 9, 2, 2)];
    runMonths(sim, 12);
    for (const s of small) expect(sim.structures.get(s.id)).toBeUndefined();
    const list = zoneBuildings(sim);
    expect(list.length).toBe(1);
    expect(list[0]!.w).toBe(2);
    expect(list[0]!.h).toBe(2);
    expect(list[0]!.level).toBeGreaterThanOrEqual(3);
    expect(list[0]!.x).toBe(8);
    expect(list[0]!.y).toBe(1);
  });

  it('replaces a 2×2 and small neighbours with a 3×3 at stage 5', () => {
    const { sim } = makeSim({ demand: { r: 100, c: 0, i: 0 }, landValue: 200 });
    zone(sim, rect(sim, 20, 1, 3, 3), ZONE_RES_DENSE);
    build(sim, 'r', 20, 1, 4, 0, 2);
    for (const [x, y] of [
      [22, 1],
      [22, 2],
      [20, 3],
      [21, 3],
      [22, 3],
    ] as const) {
      build(sim, 'r', x, y, 1);
    }
    runMonths(sim, 36);
    const list = zoneBuildings(sim);
    expect(list.length).toBe(1);
    expect(list[0]!.w).toBe(3);
    expect(list[0]!.level).toBe(5);
  });

  it('keeps light zones at stage 2 at most', () => {
    const { sim } = makeSim({ demand: { r: 100, c: 0, i: 0 } });
    zone(sim, rect(sim, 40, 1, 2, 2), ZONE_RES_LIGHT);
    for (const [x, y] of [
      [40, 1],
      [41, 1],
      [40, 2],
      [41, 2],
    ] as const) {
      build(sim, 'r', x, y, 2);
    }
    runMonths(sim, 12);
    for (const s of zoneBuildings(sim)) {
      expect(s.w).toBe(1);
      expect(s.level).toBeLessThanOrEqual(2);
    }
  });
});

describe('zoning: decay', () => {
  it('loses stages without power, is abandoned and recovers once power returns', () => {
    const { sim, f } = makeSim({ powered: false });
    zone(sim, [sim.world.idx(30, 2)], ZONE_RES_LIGHT);
    const s = build(sim, 'r', 30, 2, 2);
    let abandonedAt = -1;
    for (let m = 0; m < 80 && abandonedAt < 0; m++) {
      runMonths(sim, 1);
      expect(s.level).toBeLessThanOrEqual(2);
      if (s.state & S_ABANDONED) abandonedAt = m;
    }
    expect(abandonedAt).toBeGreaterThanOrEqual(3);
    expect(s.level).toBe(1);
    expect(s.pop).toBe(0);
    expect(s.powerUse).toBe(0);
    f.powered = true;
    runMonths(sim, 1);
    expect(s.state & S_ABANDONED).toBe(0);
    runMonths(sim, 1);
    expect(s.pop).toBeGreaterThan(0);
  });

  it('collapses after 18 months abandoned and the rubble clears after 6 months', () => {
    const { sim } = makeSim({ powered: false });
    const i = sim.world.idx(12, 3);
    zone(sim, [i], ZONE_RES_LIGHT);
    const s = build(sim, 'r', 12, 3, 1, S_ABANDONED);
    runMonths(sim, 17);
    expect(sim.structures.get(s.id)).toBeDefined();
    runMonths(sim, 1);
    expect(sim.structures.get(s.id)).toBeUndefined();
    expect(sim.world.surface.data[i]).toBe(SURFACE_RUBBLE);
    expect(sim.world.layer(ZONING_LAYERS.zone).data[i]).toBe(ZONE_RES_LIGHT);
    runMonths(sim, 5);
    expect(sim.world.surface.data[i]).toBe(SURFACE_RUBBLE);
    runMonths(sim, 1);
    expect(sim.world.surface.data[i]).toBe(SURFACE_NONE);
  });

  it('reports decay causes', () => {
    const base = { stage: 2, noPowerMonths: 0, noAccessMonths: 0, dryMonths: 0, demand: 0, desirability: 100 };
    expect(decayCause(base)).toBeNull();
    expect(decayCause({ ...base, noPowerMonths: 3 })).not.toBeNull();
    expect(decayCause({ ...base, noAccessMonths: 3 })).not.toBeNull();
    expect(decayCause({ ...base, demand: -31 })).not.toBeNull();
    expect(decayCause({ ...base, desirability: 19 })).not.toBeNull();
    expect(decayCause({ ...base, dryMonths: 6 })).toBeNull();
    expect(decayCause({ ...base, stage: 3, dryMonths: 6 })).not.toBeNull();
  });
});

describe('zoning: rules', () => {
  it('applies the upgrade thresholds', () => {
    const u = { cls: 'r' as ZoneClass, target: 2, dense: false, watered: false, desirability: 54, landValue: 0 };
    expect(upgradeBlocker(u)).not.toBeNull();
    expect(upgradeBlocker({ ...u, desirability: 55 })).toBeNull();
    const s3 = { ...u, target: 3, desirability: 80, watered: true };
    expect(upgradeBlocker(s3)).not.toBeNull();
    expect(upgradeBlocker({ ...s3, dense: true })).toBeNull();
    expect(upgradeBlocker({ ...s3, dense: true, watered: false })).not.toBeNull();
    expect(upgradeBlocker({ ...s3, dense: true, desirability: 79 })).not.toBeNull();
    const s4 = { ...u, target: 4, dense: true, watered: true, desirability: 105, landValue: 70 };
    expect(upgradeBlocker(s4)).toBeNull();
    expect(upgradeBlocker({ ...s4, landValue: 69 })).not.toBeNull();
    expect(upgradeBlocker({ ...s4, cls: 'c', landValue: 69 })).not.toBeNull();
    expect(upgradeBlocker({ ...s4, cls: 'i', landValue: 0 })).toBeNull();
    const s5 = { ...s4, target: 5, desirability: 130, landValue: 95 };
    expect(upgradeBlocker(s5)).toBeNull();
    expect(upgradeBlocker({ ...s5, desirability: 129 })).not.toBeNull();
    expect(upgradeBlocker({ ...s5, landValue: 94 })).not.toBeNull();
    expect(upgradeBlocker({ ...s5, target: 6 })).not.toBeNull();
  });

  it('computes desirability per class', () => {
    const d = { landValue: 100, pollution: 0, crime: 0, traffic: 0, commute: 1, freightLink: false };
    expect(desirability('r', d)).toBe(160);
    expect(desirability('r', { ...d, pollution: 50, crime: 50 })).toBe(160 - 40 - 30);
    expect(desirability('c', { ...d, traffic: 200 })).toBe(50 + 60 + 42);
    expect(desirability('i', { ...d, freightLink: true })).toBe(110 - 25 + 25);
  });

  it('computes occupants and utility draw', () => {
    expect(occupants('r', 1, 1, 100)).toBe(8);
    expect(occupants('r', 3, 4, 100)).toBe(240);
    expect(occupants('c', 5, 9, 50)).toBe(765);
    expect(occupants('i', 2, 1, 25)).toBe(5);
    expect(utilityDraw('r', 8, 1, 1)).toEqual({ power: 16, water: 1 });
    expect(utilityDraw('c', 6, 1, 1)).toEqual({ power: 18, water: 1 });
    expect(utilityDraw('i', 8, 1, 1)).toEqual({ power: 32, water: 2 });
    expect(utilityDraw('r', 8, 0.9, 0.9)).toEqual({ power: 14, water: 1 });
  });
});

describe('zoning: persistence and determinism', () => {
  const play = (seed: number): SimCore => {
    const { sim } = makeSim({}, seed);
    zone(sim, rect(sim, 10, 10, 10, 6), ZONE_RES_DENSE);
    zone(sim, rect(sim, 30, 10, 6, 6), ZONE_RES_LIGHT);
    runMonths(sim, 8);
    return sim;
  };

  it('round-trips through save and load', () => {
    const a = play(7);
    expect(zoneBuildings(a).length).toBeGreaterThan(0);
    const save = a.save();
    const h = a.hash();
    const { sim: b } = makeSim({}, 99);
    b.load(save);
    expect(b.hash()).toBe(h);
    runMonths(a, 3);
    runMonths(b, 3);
    expect(b.hash()).toBe(a.hash());
  });

  it('is deterministic for a seed', () => {
    expect(play(3).hash()).toBe(play(3).hash());
    expect(play(3).hash()).not.toBe(play(4).hash());
  });
});
