/** Landscape toolbar group (SPEC 4.1 order 110, SPEC 6.3): press-and-hold brushes with live costs. */
import type { ClientCore } from '@core/client';
import { money, type PointerInfo, type Tool } from '@core/ui';
import { MAX_TREES, SCULPT_COST, TERRAIN_GROUP_ICON, TERRAIN_TOOLS } from '../config';
import { TerrainCommands, type SculptTool } from '../contracts';
import { levelTarget, makeCornerLock, planHeights, sculptCost } from '../sim/sculpt';

const COST_TEXT: Record<SculptTool, string> = {
  raise: `${money(SCULPT_COST.corner)} / corner`,
  lower: `${money(SCULPT_COST.corner)} / corner`,
  level: `${money(SCULPT_COST.corner)} / corner`,
  water: money(SCULPT_COST.water),
  trees: money(SCULPT_COST.trees),
  clearTrees: money(SCULPT_COST.clearTrees),
};

/** Live preview text for a tool on a tile: the exact cost, or why nothing would happen. */
export function previewLabel(client: ClientCore, tool: SculptTool, x: number, y: number, level: number): string {
  const world = client.world;
  const i = world.idx(x, y);
  const founded = client.sim.state.founded;
  const price = (cost: number): string => (founded ? money(cost) : 'Free');
  if (tool === 'trees') {
    if (world.isWater(i)) return 'Trees do not grow in water';
    if ((world.surface.data[i] ?? 0) !== 0) return 'Something is built here';
    if ((world.trees.data[i] ?? 0) >= MAX_TREES) return 'Already a dense forest';
    return price(sculptCost(tool, 0));
  }
  if (tool === 'clearTrees') return (world.trees.data[i] ?? 0) === 0 ? 'No trees here' : price(sculptCost(tool, 0));
  if (tool === 'water') {
    if (world.isWater(i)) return 'Already water';
    if ((world.surface.data[i] ?? 0) !== 0) return 'Something is built here';
    return price(sculptCost(tool, 0));
  }
  const plan = planHeights(world.heights.data, world.size, tool, x, y, level, makeCornerLock(world));
  if (plan.corners.length === 0) return plan.blocked ? 'Something is built here' : tool === 'level' ? 'Already level' : 'Cannot go further';
  const n = plan.corners.length;
  return `${price(sculptCost(tool, n))} · ${n} corner${n === 1 ? '' : 's'}${plan.blocked ? ' (partly pinned)' : ''}`;
}

/** Registers the Landscape group and its tools. */
export function installTerrainTools(client: ClientCore): void {
  const { ui } = client;
  ui.toolbar.addGroup({ id: 'terrain', label: 'Landscape', icon: TERRAIN_GROUP_ICON, order: 110 });
  let lastToast = 0;
  const apply = (tool: SculptTool, p: PointerInfo, level: number): void => {
    if (!p.tile) return;
    void client.run(TerrainCommands.Sculpt, { tool, x: p.tile.x, y: p.tile.y, level }, { silent: true }).then((r) => {
      if (r.ok) {
        client.audio.play(tool === 'trees' ? 'zone' : 'click');
        return;
      }
      const now = performance.now();
      if (now - lastToast > 1500) {
        lastToast = now;
        ui.toast(r.error, 'warn');
        client.audio.play('error');
      }
    });
  };
  TERRAIN_TOOLS.forEach((def, k) => {
    let level = 0;
    let dragging = false;
    const brush = client.brushTool({
      id: `terrain.${def.tool}`,
      repeatMs: def.tool === 'trees' || def.tool === 'clearTrees' || def.tool === 'water' ? 220 : 150,
      apply: (p) => apply(def.tool, p, level),
      label: (p) => (p.tile ? previewLabel(client, def.tool, p.tile.x, p.tile.y, dragging ? level : levelTarget(client.world, p.tile.i)) : null),
    });
    const tool: Tool = {
      ...brush,
      onDown: (p) => {
        if (p.tile) level = levelTarget(client.world, p.tile.i);
        dragging = true;
        brush.onDown?.(p);
      },
      onUp: (p) => {
        dragging = false;
        brush.onUp?.(p);
      },
      onCancel: () => {
        dragging = false;
        brush.onCancel?.();
      },
    };
    ui.toolbar.addTool({
      id: tool.id,
      group: 'terrain',
      label: def.label,
      icon: def.icon,
      order: k,
      cost: COST_TEXT[def.tool],
      blurb: `${def.blurb} Free until the city is founded.`,
      select: () => ui.tools.set(tool),
    });
  });
}
