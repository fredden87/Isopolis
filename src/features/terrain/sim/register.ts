/** Simulation part of the terrain slice: map generation, sculpting and sea level (SPEC 6). */
import { fail, ok, type CommandResult } from '@core/bus';
import { SURFACE_NONE, WATER_FRESH, WATER_NONE, WATER_SALT } from '@core/grid';
import { CoreEvents, type SimCore } from '@core/sim';
import { MAX_TREES, SEA_LEVEL_MAX, SEA_LEVEL_MIN, TERRAIN_BUDGET } from '../config';
import { TerrainCommands, type SculptTool } from '../contracts';
import { generateTerrain, normalizeParams } from './generate';
import { levelTarget, makeCornerLock, planHeights, sculptCost, tileCorners } from './sculpt';
import { classifyWater, isWetAt, rederiveWater } from './water';

/** Serialized terrain state: which map edge is the open sea. */
export interface TerrainState {
  coastEdge: number;
}

const notEnoughFunds = (cost: number): string => `Not enough funds (needs ¤${cost.toLocaleString('en-US')})`;

/** Registers the simulation part of the terrain slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  const state: TerrainState = { coastEdge: -1 };

  sim.events.on(CoreEvents.Reset, () => {
    state.coastEdge = -1;
  });
  sim.events.on(CoreEvents.NewGame, (opts) => {
    const map = generateTerrain(world, opts.seed, normalizeParams(opts.terrain));
    state.coastEdge = map.coastEdge;
  });

  const charged = (cost: number): number => (sim.city.founded ? cost : 0);

  const treeTool = (tool: 'trees' | 'clearTrees', i: number): CommandResult<{ changed: number }> => {
    const trees = world.trees.data[i] ?? 0;
    if (tool === 'trees') {
      if (world.isWater(i)) return fail('Trees do not grow in water');
      if ((world.surface.data[i] ?? 0) !== SURFACE_NONE) return fail('Something is built here');
      if (trees >= MAX_TREES) return fail('This is already a dense forest');
    } else if (trees === 0) {
      return fail('There are no trees here');
    }
    const cost = charged(sculptCost(tool, 0));
    if (!sim.treasury.canAfford(cost)) return fail(notEnoughFunds(cost));
    world.trees.set(i, tool === 'trees' ? trees + 1 : 0);
    if (cost > 0) sim.treasury.spend(cost, TERRAIN_BUDGET);
    return ok({ changed: 1 }, cost);
  };

  const heightTool = (tool: Exclude<SculptTool, 'trees' | 'clearTrees'>, x: number, y: number, level: number | undefined): CommandResult<{ changed: number }> => {
    const size = world.size;
    const i = world.idx(x, y);
    if (tool === 'water') {
      if (world.isWater(i)) return fail('This tile is already water');
      if ((world.surface.data[i] ?? 0) !== SURFACE_NONE) return fail('Something is built here');
    }
    const target = typeof level === 'number' && Number.isFinite(level) ? level : levelTarget(world, i);
    const plan = planHeights(world.heights.data, size, tool, x, y, target, makeCornerLock(world));
    if (tool === 'water') {
      const after = new Map(plan.corners.map((c) => [c.k, c.to]));
      const top = Math.max(...tileCorners(size, x, y).map((k) => after.get(k) ?? world.heights.data[k] ?? 0));
      if (top >= plan.waterLevel) return fail(plan.blocked ? 'Something is built here' : 'Water cannot be placed here');
    } else if (plan.corners.length === 0) {
      if (plan.blocked) return fail('Something is built here');
      if (tool === 'raise') return fail('The ground cannot rise any higher');
      if (tool === 'lower') return fail('The ground cannot go any lower');
      return fail('The ground is already level here');
    }
    const cost = charged(sculptCost(tool, plan.corners.length));
    if (!sim.treasury.canAfford(cost)) return fail(notEnoughFunds(cost));
    const s1 = size + 1;
    let x0 = x;
    let y0 = y;
    let x1 = x;
    let y1 = y;
    for (const c of plan.corners) {
      world.heights.set(c.k, c.to);
      const cx = c.k % s1;
      const cy = (c.k / s1) | 0;
      x0 = Math.min(x0, cx - 1);
      y0 = Math.min(y0, cy - 1);
      x1 = Math.max(x1, cx);
      y1 = Math.max(y1, cy);
    }
    if (tool === 'water') {
      world.water.set(i, WATER_FRESH);
      world.waterLevel.set(i, plan.waterLevel);
      world.trees.set(i, 0);
    }
    const wet = rederiveWater(world, x0 - 1, y0 - 1, x1 + 1, y1 + 1);
    if (wet) {
      x0 = Math.min(x0, wet.x0);
      y0 = Math.min(y0, wet.y0);
      x1 = Math.max(x1, wet.x1);
      y1 = Math.max(y1, wet.y1);
    }
    sim.events.emit(CoreEvents.TerrainChanged, {
      x0: Math.max(0, x0),
      y0: Math.max(0, y0),
      x1: Math.min(size - 1, x1),
      y1: Math.min(size - 1, y1),
    });
    if (cost > 0) sim.treasury.spend(cost, TERRAIN_BUDGET);
    return ok({ changed: Math.max(1, plan.corners.length) }, cost);
  };

  sim.commands.handle(TerrainCommands.Sculpt, ({ tool, x, y, level }) => {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !world.inBounds(x, y)) return fail('Outside the city limits');
    if (tool === 'trees' || tool === 'clearTrees') return treeTool(tool, world.idx(x, y));
    if (tool === 'raise' || tool === 'lower' || tool === 'level' || tool === 'water') return heightTool(tool, x, y, level);
    return fail('Unknown terrain tool');
  });

  sim.commands.handle(TerrainCommands.SetSeaLevel, ({ level }) => {
    if (sim.city.founded) return fail('The sea level can only be changed before the city is founded');
    const v = Math.round(Number(level));
    if (!Number.isFinite(v) || v < SEA_LEVEL_MIN || v > SEA_LEVEL_MAX) {
      return fail(`The sea level must be between ${SEA_LEVEL_MIN} and ${SEA_LEVEL_MAX}`);
    }
    if (v === world.seaLevel) return ok();
    const old = world.seaLevel;
    const n = world.tileCount;
    // Rivers and lakes above the old sea keep their own level unless the new sea covers them.
    const own = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const lv = world.waterLevel.data[i] ?? 0;
      if ((world.water.data[i] ?? 0) === WATER_FRESH && lv !== old && !(v >= lv && isWetAt(world, i, v))) own[i] = lv;
    }
    world.seaLevel = v;
    classifyWater(world, state.coastEdge, own);
    const trees = world.trees.data;
    for (let i = 0; i < n; i++) if (world.isWater(i)) trees[i] = 0;
    world.trees.touchAll();
    sim.events.emit(CoreEvents.TerrainChanged, { x0: 0, y0: 0, x1: world.size - 1, y1: world.size - 1 });
    return ok();
  });

  sim.persistence.register<TerrainState>({
    key: 'terrain',
    version: 1,
    save: () => ({ coastEdge: state.coastEdge }),
    load: (data) => {
      const e = Number(data?.coastEdge);
      state.coastEdge = Number.isInteger(e) && e >= 0 && e <= 3 ? e : -1;
    },
  });

  sim.inspect.add((i, rows) => {
    if (!(i >= 0 && i < world.tileCount)) return;
    const x = world.xOf(i);
    const y = world.yOf(i);
    const w = world.water.data[i] ?? WATER_NONE;
    const lo = world.tileMinH(i);
    if (w !== WATER_NONE) {
      const lv = world.waterLevel.data[i] ?? 0;
      rows.push({ group: 'Terrain', label: 'Water', value: w === WATER_SALT ? 'Sea' : lv > world.seaLevel ? 'River or lake' : 'Fresh water' });
      rows.push({ group: 'Terrain', label: 'Depth', value: `${Math.max(0, lv - lo) * 15} m` });
      let fall = 0;
      world.forNeighbors4(i, (nb) => {
        if (world.isWater(nb)) fall = Math.max(fall, lv - (world.waterLevel.data[nb] ?? lv));
      });
      if (fall > 0) rows.push({ group: 'Terrain', label: 'Waterfall', value: `${fall * 15} m drop` });
      return;
    }
    const slope = world.tileSlope(i);
    const above = lo - world.seaLevel;
    let ground = 'Meadow';
    if (slope >= 2) ground = 'Cliff';
    else if (above <= 0 || (above <= 1 && world.nearWater(x, y, 1, WATER_SALT))) ground = 'Beach';
    else if (above > 14) ground = 'Rocky upland';
    else if (slope === 1) ground = 'Hillside';
    rows.push({ group: 'Terrain', label: 'Ground', value: ground });
    const lock = makeCornerLock(world);
    const pinned = lock(x, y) || lock(x + 1, y) || lock(x, y + 1) || lock(x + 1, y + 1);
    if (pinned) rows.push({ group: 'Terrain', label: 'Landscaping', value: 'Pinned by construction' });
  }, 20);
}
