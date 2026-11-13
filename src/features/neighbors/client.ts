import type { ClientCore } from '@core/client';
import type { ChunkContext, GeoBuilder } from '@core/render';
import { h, int } from '@core/ui';
import { SURFACE_CROSSING, SURFACE_HIGHWAY, SURFACE_RAIL, SURFACE_RAMP, SURFACE_ROAD } from '@features/transport/contracts';
import { EDGE_NAMES } from './config';
import { NeighborsBonusModel, NeighborsModels, type NeighborInfo } from './contracts';

const ICON = '<circle cx="12" cy="12" r="3"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><path d="M5 5l2.5 2.5M16.5 16.5L19 19M19 5l-2.5 2.5M7.5 16.5L5 19"/>';

const CSS = `
.iso-neighbors .nb-card { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; padding: 8px 10px; border-radius: 6px; background: rgba(255,255,255,0.04); margin-bottom: 6px; }
.iso-neighbors .nb-name { font-weight: 600; }
.iso-neighbors .nb-dir { font-size: 11px; opacity: 0.7; text-transform: uppercase; letter-spacing: 0.06em; }
.iso-neighbors .nb-links { grid-column: 1 / span 2; display: flex; gap: 10px; font-size: 12px; opacity: 0.9; }
.iso-neighbors .nb-links span b { font-variant-numeric: tabular-nums; }
.iso-neighbors .nb-bonus { display: flex; gap: 12px; margin-top: 8px; font-size: 13px; }
`;

function signColor(surface: number): number {
  return surface === SURFACE_HIGHWAY ? 0x2f5fa8 : surface === SURFACE_RAIL ? 0x7a4a2a : 0x2e7d4f;
}

/** Signposts beside every network tile that leaves the map (links to the neighbours). */
function buildSigns(ctx: ChunkContext): ReturnType<GeoBuilder['build']> | null {
  const world = ctx.world;
  const size = world.size;
  const g = ctx.geo();
  const onEdge = (x: number, y: number): boolean => x === 0 || y === 0 || x === size - 1 || y === size - 1;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      if (!onEdge(x, y)) continue;
      const s = world.surface.data[world.idx(x, y)] ?? 0;
      if (s !== SURFACE_ROAD && s !== SURFACE_HIGHWAY && s !== SURFACE_RAIL && s !== SURFACE_CROSSING && s !== SURFACE_RAMP) continue;
      // Stand the post on the verge, the board facing traffic leaving the city.
      const alongX = !(y === 0 || y === size - 1);
      const u = alongX ? 0.5 : 0.04;
      const v = alongX ? 0.04 : 0.5;
      const base = ctx.tileY(x, y) + 0.01;
      const px = x + u;
      const pz = y + v;
      g.box(px - 0.015, base, pz - 0.015, 0.03, 0.42, 0.03, 0x7d8085);
      const color = signColor(s);
      if (!alongX) {
        g.box(px - 0.17, base + 0.3, pz - 0.012, 0.34, 0.16, 0.024, color);
        g.box(px - 0.13, base + 0.37, pz - 0.016, 0.26, 0.02, 0.032, 0xf2f2ea, { glow: 0x9ad2b4 });
        g.box(px - 0.13, base + 0.33, pz - 0.016, 0.18, 0.015, 0.032, 0xf2f2ea);
      } else {
        g.box(px - 0.012, base + 0.3, pz - 0.17, 0.024, 0.16, 0.34, color);
        g.box(px - 0.016, base + 0.37, pz - 0.13, 0.032, 0.02, 0.26, 0xf2f2ea, { glow: 0x9ad2b4 });
        g.box(px - 0.016, base + 0.33, pz - 0.13, 0.032, 0.015, 0.18, 0xf2f2ea);
      }
    }
  }
  return g.isEmpty ? null : g.build();
}

function card(n: NeighborInfo): HTMLElement {
  return h(
    'div',
    { class: 'nb-card', dataset: { edge: String(n.edge) } },
    h('div', null, h('div', { class: 'nb-name' }, n.name), h('div', { class: 'nb-dir' }, `${EDGE_NAMES[n.edge] ?? ''}${n.overseas ? ' · overseas' : ''}`)),
    h('div', { class: 'iso-num' }, `${int(n.population)} residents`),
    h(
      'div',
      { class: 'nb-links' },
      n.overseas
        ? h('span', { class: n.road + n.highway + n.rail > 0 ? '' : 'iso-muted' }, 'Trades by sea through a seaport')
        : h('span', { class: n.road + n.highway + n.rail > 0 ? 'iso-good' : 'iso-muted' }, n.road + n.highway + n.rail > 0 ? 'Connected' : 'No links yet'),
      h('span', null, 'Roads ', h('b', null, String(n.road))),
      h('span', null, 'Highways ', h('b', null, String(n.highway))),
      h('span', null, 'Rail ', h('b', null, String(n.rail))),
    ),
  );
}

/** Registers the client part (rendering, tools, windows) of the neighbors slice. */
export function registerClient(client: ClientCore): void {
  const { ui, render, sim } = client;
  ui.addStyles('neighbors', CSS);

  ui.windows.register({
    id: 'neighbors',
    title: 'Neighbours',
    width: 360,
    order: 40,
    render: (body) => {
      body.classList.add('iso-neighbors');
      const list = h('div', null);
      const bonus = h('div', { class: 'nb-bonus' });
      const hint = h('p', { class: 'iso-muted' }, 'Roads, highways and rail lines that reach the map edge link the city to its neighbours and boost demand.');
      body.append(list, h('div', { class: 'iso-h' }, 'Trade bonus to demand'), bonus, hint);
      const offList = sim.models.on(NeighborsModels.List, (items) => {
        list.replaceChildren(...items.map(card));
      });
      const offBonus = sim.models.on(NeighborsBonusModel, (b) => {
        bonus.replaceChildren(
          h('span', null, 'Residential ', h('b', { class: b.r > 0 ? 'iso-good' : '' }, `+${b.r}`)),
          h('span', null, 'Commercial ', h('b', { class: b.c > 0 ? 'iso-good' : '' }, `+${b.c}`)),
          h('span', null, 'Industrial ', h('b', { class: b.i > 0 ? 'iso-good' : '' }, `+${b.i}`)),
        );
      });
      return () => {
        offList();
        offBonus();
      };
    },
  });

  // City info toolbar group (created by the budget slice; addGroup is idempotent).
  ui.toolbar.addGroup({ id: 'info', label: 'City info', icon: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>', order: 700 });
  ui.toolbar.addTool({
    id: 'info.neighbors',
    group: 'info',
    label: 'Neighbours',
    icon: ICON,
    order: 40,
    kind: 'action',
    isActive: () => ui.windows.isOpen('neighbors'),
    select: () => ui.windows.toggle('neighbors'),
  });

  render.chunks.register({ id: 'neighbors.signs', pass: 'surface', deps: ['surface', 'heights'], castShadow: true, build: buildSigns });
}
