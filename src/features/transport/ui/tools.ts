/** Transport tools: network drag tools with bridge / tunnel pricing, station stamps (SPEC 4.1). */
import type { ClientCore } from '@core/client';
import type { Tool } from '@core/ui';
import { money } from '@core/ui';
import { NETWORKS } from '../config';
import { TRANSPORT_DEFS, TransportCommands, type BuildKind } from '../contracts';
import { planBuild, stationSiteError } from '../rules';

const ICONS = {
  roads: '<path d="M8 3L5 21"/><path d="M16 3l3 18"/><path d="M12 4v3M12 10v4M12 17v3"/>',
  road: '<path d="M7 3L4 21"/><path d="M17 3l3 18"/><path d="M12 5v3M12 11v3M12 17v2"/>',
  highway: '<path d="M5 3L2 21"/><path d="M19 3l3 18"/><path d="M12 3v18"/><path d="M8.5 6v3M15.5 6v3M8 15v3M16 15v3"/>',
  ramp: '<path d="M4 20c6 0 8-4 9-8s3-8 7-8"/><path d="M4 14c4 0 6-2 7-5"/><path d="M16 4h4v4"/>',
  bus: '<rect x="4" y="4" width="16" height="13" rx="2"/><path d="M4 11h16"/><circle cx="8" cy="19" r="1.5"/><circle cx="16" cy="19" r="1.5"/>',
  rail: '<path d="M8 3v18M16 3v18"/><path d="M5 6h14M5 10h14M5 14h14M5 18h14"/>',
  station: '<path d="M3 10l9-6 9 6"/><path d="M5 10v10h14V10"/><path d="M9 20v-5h6v5"/>',
  subway: '<path d="M3 9h18"/><circle cx="12" cy="15" r="5"/><path d="M10 13v4M14 13v4M10 13l2 2 2-2"/>',
  subwayStation: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M8 7h8M8 12h8"/><path d="M8 21l2-4M16 21l-2-4"/>',
  junction: '<path d="M6 3v8l6 6v4"/><path d="M18 3v8l-6 6"/><path d="M4 21h16"/>',
};

/** Tiles of an L-shaped drag (dominant axis first), at most `max` along each leg. */
function pathTiles(size: number, x0: number, y0: number, x1: number, y1: number, max = 64): number[] {
  const clamp = (a: number, b: number): number => (Math.abs(b - a) > max - 1 ? a + Math.sign(b - a) * (max - 1) : b);
  x1 = clamp(x0, x1);
  y1 = clamp(y0, y1);
  const out: number[] = [];
  const walk = (ax: number, ay: number, bx: number, by: number, skipFirst: boolean): void => {
    const dx = Math.sign(bx - ax);
    const dy = Math.sign(by - ay);
    let x = ax;
    let y = ay;
    let first = true;
    for (;;) {
      if (!(first && skipFirst)) out.push(y * size + x);
      first = false;
      if (x === bx && y === by) break;
      x += dx;
      y += dy;
    }
  };
  if (Math.abs(x1 - x0) >= Math.abs(y1 - y0)) {
    walk(x0, y0, x1, y0, false);
    if (y1 !== y0) walk(x1, y0, x1, y1, true);
  } else {
    walk(x0, y0, x0, y1, false);
    if (x1 !== x0) walk(x0, y1, x1, y1, true);
  }
  return out;
}

/** Wraps a tool so the underground view is on while it is active. */
function underground(client: ClientCore, tool: Tool): Tool {
  let before = false;
  return {
    ...tool,
    onEnter: () => {
      before = client.render.underground;
      client.render.setUnderground(true);
      tool.onEnter?.();
    },
    onExit: () => {
      tool.onExit?.();
      client.render.setUnderground(before);
    },
  };
}

/** Drag tool for one network kind: live cost including bridges and tunnels, red refused tiles. */
export function networkTool(client: ClientCore, kind: BuildKind, id: string): Tool {
  const { world, render, ui } = client;
  let start: { x: number; y: number } | null = null;
  let tiles: number[] = [];
  const funds = (): number => (client.sim.state.founded ? client.sim.state.funds : Infinity);
  const show = (list: number[], cx: number, cy: number): void => {
    const plan = planBuild(world, kind, list, { year: client.sim.state.year });
    const built = new Set(plan.steps.map((s) => s.i));
    render.highlight.setCells(list.map((i) => ({ i, ok: built.has(i) || plan.existing.includes(i) })));
    if (plan.steps.length === 0) {
      ui.tools.setLabel(plan.error ?? (plan.existing.length ? 'Already built' : NETWORKS[kind].name), plan.error === null && plan.existing.length > 0, cx, cy);
      return;
    }
    const extras: string[] = [];
    if (plan.bridges) extras.push(plan.bridges === 1 ? 'bridge' : `${plan.bridges} bridges`);
    if (plan.tunnels) extras.push(plan.tunnels === 1 ? 'tunnel' : `${plan.tunnels} tunnels`);
    const affordable = plan.cost <= funds();
    const text = `${money(plan.cost)}${extras.length ? ` · ${extras.join(', ')}` : ''}${affordable ? '' : ' (not enough funds)'}`;
    ui.tools.setLabel(text, affordable, cx, cy);
  };
  const reset = (): void => {
    start = null;
    tiles = [];
    render.highlight.setCells([]);
    ui.tools.setLabel(null);
  };
  return {
    id,
    onHover: (p) => {
      if (!p.tile) {
        render.highlight.setHover(-1);
        ui.tools.setLabel(null);
        return;
      }
      render.highlight.setHover(p.tile.i);
      show([p.tile.i], p.clientX, p.clientY);
    },
    onDown: (p) => {
      if (!p.tile) return;
      start = { x: p.tile.x, y: p.tile.y };
      tiles = [p.tile.i];
      show(tiles, p.clientX, p.clientY);
    },
    onDrag: (p) => {
      if (!start || !p.tile) return;
      tiles = pathTiles(world.size, start.x, start.y, p.tile.x, p.tile.y);
      show(tiles, p.clientX, p.clientY);
    },
    onUp: () => {
      if (start && tiles.length > 0) void client.run(TransportCommands.Build, { kind, tiles }, { sound: 'place' });
      reset();
    },
    onCancel: reset,
    onExit: () => {
      reset();
      render.highlight.clear();
    },
  };
}

export function registerTransportTools(client: ClientCore): void {
  const { ui } = client;
  ui.toolbar.addGroup({ id: 'roads', label: 'Roads', icon: ICONS.roads, order: 200 });
  ui.toolbar.addGroup({ id: 'rail', label: 'Rail & subway', icon: ICONS.rail, order: 210 });

  const addNet = (kind: BuildKind, group: string, label: string, icon: string, order: number, hotkey?: string, sub = false): void => {
    const id = `transport.${kind}`;
    const base = networkTool(client, kind, id);
    const tool = sub ? underground(client, base) : base;
    const spec = NETWORKS[kind];
    const extra = kind === 'rail' ? ' · bridges ¤80' : kind === 'subway' ? '' : ' · bridges and tunnels extra';
    ui.toolbar.addTool({
      id,
      group,
      label,
      icon,
      order,
      hotkey,
      cost: `${money(spec.cost)} / tile${extra}`,
      blurb: blurbs[kind],
      select: () => ui.tools.set(tool),
    });
  };
  const blurbs: Record<BuildKind, string> = {
    road: 'Drag to build. Crossing water builds a bridge; a hillside gets a tunnel.',
    highway: 'Fast and wide. Joins roads only through on-ramps.',
    ramp: 'Links a highway to a road: place it touching both.',
    rail: 'Commuters ride trains between rail stations. May cross roads at a right angle.',
    subway: 'Underground tubes for subway stations.',
  };
  const addStation = (key: string, group: string, icon: string, order: number, sub = false): void => {
    const def = client.world.defs.need(key);
    const stamp = client.structureTool(key, { check: (x, y, w) => stationSiteError(w, key, x, y, def.w, def.h) });
    const tool = sub ? underground(client, stamp) : stamp;
    ui.toolbar.addTool({ id: key, group, label: def.name, icon, order, structure: key, select: () => ui.tools.set(tool) });
  };

  addNet('road', 'roads', 'Road', ICONS.road, 0, 'KeyR');
  addNet('highway', 'roads', 'Highway', ICONS.highway, 10, 'KeyH');
  addNet('ramp', 'roads', 'On-ramp', ICONS.ramp, 20);
  addStation(TRANSPORT_DEFS.busDepot, 'roads', ICONS.bus, 30);
  addNet('rail', 'rail', 'Rail', ICONS.rail, 0, 'KeyT');
  addStation(TRANSPORT_DEFS.railStation, 'rail', ICONS.station, 10);
  addNet('subway', 'rail', 'Subway', ICONS.subway, 20, undefined, true);
  addStation(TRANSPORT_DEFS.subwayStation, 'rail', ICONS.subwayStation, 30, true);
  addStation(TRANSPORT_DEFS.junction, 'rail', ICONS.junction, 40);
}
