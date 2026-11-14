import type { ClientCore } from '@core/client';
import { portraitUrl } from '@core/render';
import { CoreCommands, CoreEvents, type InspectResult } from '@core/sim';
import { clear, h } from '@core/ui';
import { QUERY_WINDOW } from './contracts';
import { createMarker } from './render/marker';
import { groupRows } from './rows';

const ICON = '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/><path d="M10.5 7.5v1M10.5 10.5v3"/>';

const CSS = `
.iso-query-title { font-size: 15px; font-weight: 600; margin: 0 0 2px; }
.iso-query-sub { margin: 0 0 8px; }
.iso-query-table td:first-child { color: var(--iso-dim); width: 42%; }
.iso-query-actions { display: flex; justify-content: flex-end; margin-top: 10px; }
.iso-query-portrait { float: right; width: 96px; height: 96px; margin: 0 0 6px 10px; border-radius: 6px; border: 1px solid var(--iso-line, rgba(255,255,255,0.14)); }
`;

/** Registers the client part (rendering, tools, windows) of the query slice. */
export function registerClient(client: ClientCore): void {
  const { render, ui } = client;
  ui.addStyles('query', CSS);
  const marker = createMarker(client);
  let tile = -1;
  let result: InspectResult | null = null;
  let body: HTMLElement | null = null;

  const paint = (): void => {
    if (!body) return;
    clear(body);
    if (!result) {
      body.append(h('p', { class: 'iso-muted' }, 'Pick the Inspect tool (I) and click any tile.'));
      return;
    }
    // Experiment 6.3 (off by default): the Blender portrait of the landmark on this tile.
    const structure = client.settings.get('portraits') && tile >= 0 ? client.world.structureAt(tile) : undefined;
    const portrait = structure ? portraitUrl(structure.key) : null;
    if (portrait) body.append(h('img', { class: 'iso-query-portrait', src: portrait, alt: '' }));
    body.append(h('div', { class: 'iso-query-title' }, result.title));
    if (result.subtitle) body.append(h('p', { class: 'iso-muted iso-query-sub' }, result.subtitle));
    for (const group of groupRows(result.rows)) {
      body.append(h('div', { class: 'iso-h' }, group.group));
      const table = h('table', { class: 'iso-table iso-query-table' });
      for (const r of group.rows) table.append(h('tr', null, h('td', null, r.label), h('td', null, r.value)));
      body.append(table);
    }
    const at = tile;
    body.append(
      h(
        'div',
        { class: 'iso-query-actions' },
        h('button', { class: 'iso-btn small', onclick: () => render.focusTile(at) }, 'Centre view'),
      ),
    );
  };

  const refresh = async (): Promise<void> => {
    if (tile < 0) return;
    const asked = tile;
    const r = await client.run(CoreCommands.Inspect, { i: asked }, { silent: true });
    if (!r.ok || asked !== tile) return;
    result = r.data;
    paint();
  };

  const inspect = (i: number): void => {
    tile = i;
    marker.show(i);
    if (!ui.windows.isOpen(QUERY_WINDOW)) ui.windows.open(QUERY_WINDOW);
    void refresh();
  };

  ui.windows.register({
    id: QUERY_WINDOW,
    title: 'Inspect',
    width: 330,
    height: 480,
    order: 90,
    render: (el) => {
      body = el;
      paint();
      if (tile >= 0) marker.show(tile);
      const offMonth = client.sim.events.on(CoreEvents.MonthStarted, () => void refresh());
      return () => {
        offMonth();
        body = null;
        marker.hide();
      };
    },
  });
  client.world.onReset(() => {
    tile = -1;
    result = null;
    paint();
  });

  ui.toolbar.addGroup({ id: 'query', label: 'Inspect', icon: ICON, order: 600 });
  const tool = client.pointTool({
    id: 'query.inspect',
    label: 'Click to inspect',
    cursor: 'help',
    commit: (p) => {
      if (p.tile) inspect(p.tile.i);
    },
  });
  ui.toolbar.addTool({
    id: 'query.inspect',
    group: 'query',
    label: 'Inspect',
    icon: ICON,
    hotkey: 'KeyI',
    order: 0,
    cost: 'free',
    blurb: 'Click a tile to see everything about it.',
    select: () => ui.tools.set(tool),
  });
}
