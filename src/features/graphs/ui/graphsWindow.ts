/** The Graphs window (SPEC 27): 1 / 10 / 100 year ranges, a checkbox legend and one normalised line chart. */
import type { ClientCore } from '@core/client';
import { CoreEvents } from '@core/sim';
import { h, int, lineChart, money } from '@core/ui';
import { DEFAULT_ON, RANGES, SERIES_STYLE, type SeriesStyle } from '../config';
import { GRAPH_SERIES, GraphsCommands, type GraphSeries } from '../contracts';

export const GRAPHS_CSS = `
.gr-tabs { display: flex; gap: 4px; margin-bottom: 8px; }
.gr-legend { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 14px; margin-top: 8px; }
.gr-item { display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 12px; padding: 1px 0; }
.gr-item .sw { width: 12px; height: 4px; border-radius: 2px; flex: none; }
.gr-item .name { flex: 1; }
.gr-item .val { font-family: var(--iso-mono); color: var(--iso-dim); }
.gr-item.off .name, .gr-item.off .val { opacity: .45; }
.gr-axis { display: flex; justify-content: space-between; font: 10px var(--iso-mono); color: var(--iso-dim); margin-top: 2px; }
.gr-empty { color: var(--iso-dim); font-size: 12px; margin: 6px 0; }
`;

function format(v: number, style: SeriesStyle): string {
  switch (style.unit) {
    case 'money':
      return money(v);
    case 'level':
      return `${Math.round((v / 255) * 100)}%`;
    case 'years':
      return `${v.toFixed(1)} yrs`;
    case 'eq':
      return v.toFixed(0);
    default:
      return int(v);
  }
}

/** Each series scaled to its own range (0..1); a flat series sits in the middle. */
export function normalise(values: readonly number[]): number[] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo) || hi - lo < 1e-9) return values.map(() => 0.5);
  return values.map((v) => (v - lo) / (hi - lo));
}

export function registerGraphsWindow(client: ClientCore): void {
  const { ui, sim } = client;
  const enabled = new Set<GraphSeries>(DEFAULT_ON);
  let rangeIndex = 0;
  let refresh: (() => void) | null = null;
  sim.onSnapshot(() => refresh?.());

  ui.windows.register({
    id: 'graphs',
    title: 'Graphs',
    width: 560,
    order: 20,
    render: (body) => {
      const canvas = h('canvas') as HTMLCanvasElement;
      const legend = h('div', { class: 'gr-legend' });
      const axis = h('div', { class: 'gr-axis' });
      const note = h('div', { class: 'gr-empty' });
      const tabs = h('div', { class: 'gr-tabs' });
      let data: Record<GraphSeries, number[]> | null = null;

      const draw = (): void => {
        const d = data;
        const n = d ? d.population.length : 0;
        note.textContent = n < 2 ? 'The graphs fill in month by month once the city is founded.' : '';
        const series = d
          ? GRAPH_SERIES.filter((s) => enabled.has(s)).map((s) => ({ label: SERIES_STYLE[s].label, color: SERIES_STYLE[s].color, values: normalise(d[s]) }))
          : [];
        lineChart(canvas, 536, 220, series, { min: 0, max: 1, format: (v) => (v >= 0.99 ? 'max' : v <= 0.01 ? 'min' : '') });
        const months = n * RANGES[rangeIndex]!.group;
        const ago = months >= 12 ? `${(months / 12).toFixed(months < 120 ? 1 : 0)} years ago` : `${months} months ago`;
        axis.replaceChildren(h('span', null, n > 1 ? ago : ''), h('span', null, 'now'));
        legend.replaceChildren();
        for (const s of GRAPH_SERIES) {
          const style = SERIES_STYLE[s];
          const values = d?.[s] ?? [];
          const latest = values.length ? values[values.length - 1]! : 0;
          const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
          box.checked = enabled.has(s);
          box.addEventListener('change', () => {
            if (box.checked) enabled.add(s);
            else enabled.delete(s);
            draw();
          });
          legend.append(
            h(
              'label',
              { class: `gr-item${enabled.has(s) ? '' : ' off'}`, dataset: { series: s } },
              box,
              h('span', { class: 'sw', style: `background:${style.color}` }),
              h('span', { class: 'name' }, style.label),
              h('span', { class: 'val' }, values.length ? format(latest, style) : '—'),
            ),
          );
        }
      };

      const fetch = (): void => {
        const years = RANGES[rangeIndex]!.years;
        void sim.exec(GraphsCommands.History, { years }).then((r) => {
          if (!r.ok || years !== RANGES[rangeIndex]!.years) return;
          data = r.data;
          draw();
        });
      };

      const buttons = RANGES.map((r, k) =>
        h(
          'button',
          {
            class: `iso-btn small${k === rangeIndex ? ' primary' : ''}`,
            dataset: { range: String(r.years) },
            onclick: () => {
              rangeIndex = k;
              buttons.forEach((b, j) => b.classList.toggle('primary', j === k));
              fetch();
            },
          },
          r.label,
        ),
      );
      tabs.append(...buttons);
      body.append(tabs, canvas, axis, note, legend);
      draw();
      fetch();
      refresh = fetch;
      const off = sim.events.on(CoreEvents.MonthStarted, fetch);
      return () => {
        off();
        refresh = null;
      };
    },
  });
}
