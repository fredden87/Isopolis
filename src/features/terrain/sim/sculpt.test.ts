import { describe, expect, it } from 'vitest';
import { WATER_FRESH, WATER_NONE, WATER_SALT, type StructureDef } from '@core/grid';
import { CoreEvents, SimCore, createTestSim } from '@core/sim';
import { TerrainCommands } from '../contracts';
import { registerSim } from './register';

const HUT: StructureDef = { key: 'test.hut', owner: 'test', name: 'Hut', category: 'test', w: 2, h: 2, cost: 0 };

function sim(opts: { funds?: number; unfounded?: boolean } = {}): SimCore {
  return createTestSim({
    size: 64,
    funds: opts.funds ?? 50000,
    unfounded: opts.unfounded,
    register: (s) => {
      registerSim(s);
      s.structures.define(HUT);
    },
  });
}

function corners(s: SimCore, x: number, y: number): number[] {
  const w = s.world;
  return [w.cornerH(x, y), w.cornerH(x + 1, y), w.cornerH(x, y + 1), w.cornerH(x + 1, y + 1)];
}

function maxStep(s: SimCore): number {
  const w = s.world;
  let worst = 0;
  for (let y = 0; y <= w.size; y++) {
    for (let x = 0; x < w.size; x++) worst = Math.max(worst, Math.abs(w.cornerH(x, y) - w.cornerH(x + 1, y)));
  }
  for (let y = 0; y < w.size; y++) {
    for (let x = 0; x <= w.size; x++) worst = Math.max(worst, Math.abs(w.cornerH(x, y) - w.cornerH(x, y + 1)));
  }
  for (let i = 0; i < w.tileCount; i++) worst = Math.max(worst, w.tileSlope(i));
  return worst;
}

describe('terrain sculpting', () => {
  it('generates a flat test map through CoreEvents.NewGame', () => {
    const s = sim();
    expect(s.world.cornerH(10, 10)).toBe(4);
    expect(s.world.seaLevel).toBe(2);
  });

  it('raises a tile for ¤25 per corner and relaxes the neighbours', () => {
    const s = sim();
    const r1 = s.commands.execute(TerrainCommands.Sculpt, { tool: 'raise', x: 10, y: 10 });
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.data.changed).toBe(4);
      expect(r1.cost).toBe(100);
    }
    expect(corners(s, 10, 10)).toEqual([5, 5, 5, 5]);
    expect(s.world.cornerH(9, 10)).toBe(4);
    expect(s.treasury.funds).toBe(49900);
    const r2 = s.commands.execute(TerrainCommands.Sculpt, { tool: 'raise', x: 10, y: 10 });
    expect(r2.ok).toBe(true);
    // The four corners rise to 6 and the ring of twelve corners around them follows to 5.
    if (r2.ok) {
      expect(r2.data.changed).toBe(16);
      expect(r2.cost).toBe(400);
    }
    expect(corners(s, 10, 10)).toEqual([6, 6, 6, 6]);
    expect(s.world.cornerH(9, 9)).toBe(5);
    expect(s.world.cornerH(12, 12)).toBe(5);
    expect(s.world.cornerH(8, 8)).toBe(4);
    expect(maxStep(s)).toBeLessThanOrEqual(1);
    expect(s.treasury.funds).toBe(49500);
  });

  it('lowers and levels', () => {
    const s = sim();
    expect(s.commands.execute(TerrainCommands.Sculpt, { tool: 'lower', x: 20, y: 20 }).ok).toBe(true);
    expect(corners(s, 20, 20)).toEqual([3, 3, 3, 3]);
    expect(s.commands.execute(TerrainCommands.Sculpt, { tool: 'raise', x: 30, y: 30 }).ok).toBe(true);
    const lv = s.commands.execute(TerrainCommands.Sculpt, { tool: 'level', x: 30, y: 30, level: 4 });
    expect(lv.ok && lv.cost).toBe(100);
    expect(corners(s, 30, 30)).toEqual([4, 4, 4, 4]);
    const again = s.commands.execute(TerrainCommands.Sculpt, { tool: 'level', x: 30, y: 30, level: 4 });
    expect(again.ok).toBe(false);
    expect(maxStep(s)).toBeLessThanOrEqual(1);
  });

  it('never moves corners under structures', () => {
    const s = sim();
    expect(typeof s.structures.place('test.hut', 40, 40)).toBe('object');
    const funds = s.treasury.funds;
    const blocked = s.commands.execute(TerrainCommands.Sculpt, { tool: 'raise', x: 40, y: 40 });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toBe('Something is built here');
    expect(corners(s, 40, 40)).toEqual([4, 4, 4, 4]);
    expect(s.treasury.funds).toBe(funds);
    // Next to the hut only the two free corners move.
    const partial = s.commands.execute(TerrainCommands.Sculpt, { tool: 'raise', x: 42, y: 40 });
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.data.changed).toBe(2);
      expect(partial.cost).toBe(50);
    }
    expect(corners(s, 42, 40)).toEqual([4, 5, 4, 5]);
    // Lowering a neighbour that would drag a hut corner along is refused for that corner.
    const lower = s.commands.execute(TerrainCommands.Sculpt, { tool: 'lower', x: 42, y: 42 });
    expect(lower.ok).toBe(true);
    expect(s.world.cornerH(42, 42)).toBe(4);
  });

  it('places fresh water for ¤100 and plants and clears trees', () => {
    const s = sim();
    const i = s.world.idx(12, 30);
    const r = s.commands.execute(TerrainCommands.Sculpt, { tool: 'water', x: 12, y: 30 });
    expect(r.ok && r.cost).toBe(100);
    expect(s.world.water.data[i]).toBe(WATER_FRESH);
    expect(s.world.waterLevel.data[i]).toBe(4);
    expect(corners(s, 12, 30)).toEqual([3, 3, 3, 3]);
    expect(s.commands.execute(TerrainCommands.Sculpt, { tool: 'water', x: 12, y: 30 }).ok).toBe(false);
    expect(s.commands.execute(TerrainCommands.Sculpt, { tool: 'trees', x: 12, y: 30 }).ok).toBe(false);

    const t = s.world.idx(5, 5);
    for (let k = 1; k <= 3; k++) {
      const res = s.commands.execute(TerrainCommands.Sculpt, { tool: 'trees', x: 5, y: 5 });
      expect(res.ok && res.cost).toBe(3);
      expect(s.world.trees.data[t]).toBe(k);
    }
    expect(s.commands.execute(TerrainCommands.Sculpt, { tool: 'trees', x: 5, y: 5 }).ok).toBe(false);
    const clear = s.commands.execute(TerrainCommands.Sculpt, { tool: 'clearTrees', x: 5, y: 5 });
    expect(clear.ok && clear.cost).toBe(1);
    expect(s.world.trees.data[t]).toBe(0);
    expect(s.commands.execute(TerrainCommands.Sculpt, { tool: 'clearTrees', x: 5, y: 5 }).ok).toBe(false);
  });

  it('lets the sea flow into land lowered below sea level and emits TerrainChanged', () => {
    const s = sim();
    const w = s.world;
    // A coast along x = 0: corner heights 1, 2, 3 and then 4 eastwards; the first column is sea.
    for (let cy = 0; cy <= w.size; cy++) {
      w.heights.data[w.cornerIdx(0, cy)] = 1;
      w.heights.data[w.cornerIdx(1, cy)] = 2;
      w.heights.data[w.cornerIdx(2, cy)] = 3;
    }
    for (let y = 0; y < w.size; y++) {
      w.water.data[w.idx(0, y)] = WATER_SALT;
      w.waterLevel.data[w.idx(0, y)] = 2;
    }
    const changes: Array<{ x0: number; x1: number }> = [];
    s.events.on(CoreEvents.TerrainChanged, (e) => changes.push(e));
    const r = s.commands.execute(TerrainCommands.Sculpt, { tool: 'lower', x: 1, y: 10 });
    expect(r.ok).toBe(true);
    expect(w.water.data[w.idx(1, 10)]).toBe(WATER_SALT);
    expect(w.waterLevel.data[w.idx(1, 10)]).toBe(2);
    expect(w.water.data[w.idx(1, 20)]).toBe(WATER_NONE);
    expect(changes.length).toBe(1);
    expect(changes[0]!.x0).toBeLessThanOrEqual(1);
    expect(changes[0]!.x1).toBeGreaterThanOrEqual(1);
    // Raising it again dries the tile out.
    expect(s.commands.execute(TerrainCommands.Sculpt, { tool: 'raise', x: 1, y: 10 }).ok).toBe(true);
    expect(w.water.data[w.idx(1, 10)]).toBe(WATER_NONE);
  });

  it('is free before founding and refuses without funds afterwards', () => {
    const before = sim({ unfounded: true });
    const funds = before.treasury.funds;
    const r = before.commands.execute(TerrainCommands.Sculpt, { tool: 'raise', x: 3, y: 3 });
    expect(r.ok && r.cost).toBe(0);
    expect(before.treasury.funds).toBe(funds);

    const poor = sim({ funds: 50 });
    const refused = poor.commands.execute(TerrainCommands.Sculpt, { tool: 'raise', x: 3, y: 3 });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain('Not enough funds');
    expect(corners(poor, 3, 3)).toEqual([4, 4, 4, 4]);
    expect(poor.treasury.funds).toBe(50);
  });

  it('changes the sea level only before founding', () => {
    const founded = sim();
    expect(founded.commands.execute(TerrainCommands.SetSeaLevel, { level: 3 }).ok).toBe(false);
    expect(founded.world.seaLevel).toBe(2);

    const s = sim({ unfounded: true });
    expect(s.commands.execute(TerrainCommands.SetSeaLevel, { level: 13 }).ok).toBe(false);
    expect(s.commands.execute(TerrainCommands.SetSeaLevel, { level: 5 }).ok).toBe(true);
    expect(s.world.seaLevel).toBe(5);
    expect(Array.from(s.world.water.data).every((v) => v !== WATER_NONE)).toBe(true);
    expect(s.commands.execute(TerrainCommands.SetSeaLevel, { level: 2 }).ok).toBe(true);
    expect(Array.from(s.world.water.data).every((v) => v === WATER_NONE)).toBe(true);
  });

  it('saves and restores the sea edge (hash round trip)', () => {
    const a = new SimCore();
    registerSim(a);
    a.newGame({ size: 64, seed: 5, terrain: { coast: true, river: true } });
    const save = a.save();
    expect((save.slices['terrain']?.data as { coastEdge: number }).coastEdge).toBeGreaterThanOrEqual(0);
    const b = new SimCore();
    registerSim(b);
    b.load(save);
    expect(b.hash()).toBe(a.hash());
    // The restored sea edge decides which water turns salt when the sea level changes.
    expect(a.commands.execute(TerrainCommands.SetSeaLevel, { level: 6 }).ok).toBe(true);
    expect(b.commands.execute(TerrainCommands.SetSeaLevel, { level: 6 }).ok).toBe(true);
    expect(b.hash()).toBe(a.hash());
  });
});
