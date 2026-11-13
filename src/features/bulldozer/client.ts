/**
 * Client part of the bulldozer slice (SPEC 7): the rectangle bulldozer with a red preview and
 * live cost (pipes and subway tubes in the underground view) and the demolition charge with
 * its explosion.
 */
import type { ClientCore } from '@core/client';
import type { HighlightCell } from '@core/render';
import { money, type PointerInfo, type Tool } from '@core/ui';
import { TRANSPORT_LAYERS, TransportCommands } from '@features/transport/contracts';
import { WATER_LAYERS, WaterCommands } from '@features/water/contracts';
import { ZONING_LAYERS } from '@features/zoning/contracts';
import { BLAST_COST, BLAST_RADIUS, ICONS, MAX_RECT } from './config';
import { BulldozerCommands } from './contracts';
import { planClear, planSize, type ClearView } from './plan';

function rectTiles(size: number, x0: number, y0: number, x1: number, y1: number): number[] {
  const out: number[] = [];
  const cx1 = Math.abs(x1 - x0) > MAX_RECT - 1 ? x0 + Math.sign(x1 - x0) * (MAX_RECT - 1) : x1;
  const cy1 = Math.abs(y1 - y0) > MAX_RECT - 1 ? y0 + Math.sign(y1 - y0) * (MAX_RECT - 1) : y1;
  for (let y = Math.min(y0, cy1); y <= Math.max(y0, cy1); y++) {
    for (let x = Math.min(x0, cx1); x <= Math.max(x0, cx1); x++) out.push(y * size + x);
  }
  return out;
}

/** Registers the client part (rendering, tools, windows) of the bulldozer slice. */
export function registerClient(client: ClientCore): void {
  const { ui, render, world } = client;
  const view: ClearView = {
    world,
    structureAt: (i) => world.structureAt(i),
    defOf: (key) => world.defs.get(key),
    zoneAt: (i) => (world.hasLayer(ZONING_LAYERS.zone) ? world.layer(ZONING_LAYERS.zone).get(i) : 0),
  };
  const layerAt = (id: string, i: number): number => (world.hasLayer(id) ? world.layer(id).get(i) : 0);
  const funds = (): number => (client.sim.state.founded ? client.sim.state.funds : Infinity);

  // ---------------------------------------------------------------- bulldozer
  let start: { x: number; y: number } | null = null;
  let tiles: number[] = [];
  const reset = (): void => {
    start = null;
    tiles = [];
    render.highlight.setCells([]);
    ui.tools.setLabel(null);
  };
  const preview = (p: PointerInfo): void => {
    if (!start || !p.tile) return;
    tiles = rectTiles(world.size, start.x, start.y, p.tile.x, p.tile.y);
    const cells: HighlightCell[] = [];
    if (render.underground) {
      let n = 0;
      for (const i of tiles) {
        const hit = layerAt(WATER_LAYERS.pipes, i) !== 0 || layerAt(TRANSPORT_LAYERS.subway, i) !== 0;
        if (hit) n++;
        cells.push({ i, ok: !hit });
      }
      render.highlight.setCells(cells);
      ui.tools.setLabel(n > 0 ? `Remove ${n} pipe / tube tile${n === 1 ? '' : 's'}` : 'No pipes or tubes here', n > 0, p.clientX, p.clientY);
      return;
    }
    const plan = planClear(view, tiles);
    const hit = new Set(plan.affected);
    for (const i of tiles) cells.push({ i, ok: !hit.has(i) });
    render.highlight.setCells(cells);
    const n = planSize(plan);
    const affordable = plan.cost <= funds();
    const text =
      n === 0
        ? plan.protectedHit
          ? 'This building cannot be demolished'
          : 'Nothing to clear'
        : `${money(plan.cost)}${affordable ? '' : ' (not enough funds)'} · ${n} item${n === 1 ? '' : 's'}`;
    ui.tools.setLabel(text, n > 0 && affordable, p.clientX, p.clientY);
  };
  const commit = (): void => {
    const list = tiles;
    reset();
    if (list.length === 0) return;
    if (render.underground) {
      const pipes = list.filter((i) => layerAt(WATER_LAYERS.pipes, i) !== 0);
      const tubes = list.filter((i) => layerAt(TRANSPORT_LAYERS.subway, i) !== 0);
      if (pipes.length === 0 && tubes.length === 0) {
        ui.toast('No pipes or subway tubes here', 'warn');
        client.audio.play('error');
        return;
      }
      if (pipes.length > 0) void client.run(WaterCommands.RemovePipes, { tiles: pipes }, { sound: 'bulldoze' });
      if (tubes.length > 0) void client.run(TransportCommands.RemoveSubway, { tiles: tubes }, { sound: 'bulldoze' });
      return;
    }
    void client.run(BulldozerCommands.Clear, { tiles: list }, { sound: 'bulldoze' }).then((r) => {
      if (r.ok) dust(list);
    });
  };
  /** A puff of dust over cleared ground. */
  const dust = (list: number[]): void => {
    const step = Math.max(1, Math.floor(list.length / 24));
    for (let k = 0; k < list.length; k += step) {
      const c = render.tileCenter(list[k]!);
      render.particles.burst('dust', c.x, c.y + 0.1, c.z, 3, 0.4);
    }
  };
  const bulldozer: Tool = {
    id: 'bulldozer.clear',
    cursor: 'crosshair',
    onHover: (p) => {
      render.highlight.setHover(p.tile ? p.tile.i : -1);
      if (!p.tile) {
        ui.tools.setLabel(null);
        return;
      }
      start = { x: p.tile.x, y: p.tile.y };
      preview(p);
      start = null;
      tiles = [];
    },
    onDown: (p) => {
      if (!p.tile) return;
      start = { x: p.tile.x, y: p.tile.y };
      preview(p);
    },
    onDrag: preview,
    onUp: () => {
      if (start) commit();
    },
    onCancel: reset,
    onExit: () => {
      reset();
      render.highlight.clear();
    },
  };

  // ---------------------------------------------------------------- demolition charge
  const blastArea = (i: number): HighlightCell[] => {
    const cells: HighlightCell[] = [];
    const x = world.xOf(i);
    const y = world.yOf(i);
    for (let yy = y - BLAST_RADIUS; yy <= y + BLAST_RADIUS; yy++) {
      for (let xx = x - BLAST_RADIUS; xx <= x + BLAST_RADIUS; xx++) if (world.inBounds(xx, yy)) cells.push({ i: world.idx(xx, yy), ok: false });
    }
    return cells;
  };
  const explode = (i: number): void => {
    const c = render.tileCenter(i);
    const p = render.particles;
    p.burst('fire', c.x, c.y + 0.2, c.z, 46, 0.7);
    p.burst('spark', c.x, c.y + 0.3, c.z, 40, 0.4);
    p.burst('darkSmoke', c.x, c.y + 0.4, c.z, 30, 1.0);
    p.burst('dust', c.x, c.y + 0.1, c.z, 24, 1.4);
    render.camera.shake(0.14, 0.6);
    client.audio.play('explosion');
  };
  const charge: Tool = {
    id: 'bulldozer.charge',
    cursor: 'crosshair',
    onHover: (p) => {
      if (!p.tile) {
        render.highlight.setCells([]);
        ui.tools.setLabel(null);
        return;
      }
      render.highlight.setCells(blastArea(p.tile.i));
      const affordable = BLAST_COST <= funds();
      ui.tools.setLabel(`${money(BLAST_COST)} · demolition charge${affordable ? '' : ' (not enough funds)'}`, affordable, p.clientX, p.clientY);
    },
    onDown: (p) => {
      if (!p.tile) return;
      const i = p.tile.i;
      void client.run(BulldozerCommands.Blast, { i }).then((r) => {
        if (r.ok) explode(i);
      });
    },
    onExit: () => {
      render.highlight.clear();
      ui.tools.setLabel(null);
    },
  };

  ui.toolbar.addGroup({ id: 'bulldozer', label: 'Demolition', icon: ICONS.group, order: 100 });
  ui.toolbar.addTool({
    id: bulldozer.id,
    group: 'bulldozer',
    label: 'Bulldozer',
    icon: ICONS.bulldozer,
    hotkey: 'KeyB',
    order: 0,
    cost: '¤1–3 / tile',
    blurb: 'Drag a rectangle to clear buildings, roads, rubble and trees, and to de-zone empty land. In the underground view it removes pipes and subway tubes.',
    select: () => ui.tools.set(bulldozer),
  });
  ui.toolbar.addTool({
    id: charge.id,
    group: 'bulldozer',
    label: 'Demolition charge',
    icon: ICONS.charge,
    order: 1,
    cost: money(BLAST_COST),
    blurb: 'Levels everything around the tile to rubble in one blast. It may start a fire.',
    select: () => ui.tools.set(charge),
  });
}
