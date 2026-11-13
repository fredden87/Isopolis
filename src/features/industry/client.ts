import type { ClientCore } from '@core/client';
import { h, int, pct } from '@core/ui';
import { ADJUST_MAX, ADJUST_MIN, SECTORS } from './config';
import { IndustryCommands, IndustryModels, type IndustryRow } from './contracts';
import { demandModifierOf, pollutionFactorOf, taxMultiplierOf } from './sim/mix';

const CSS = `
.ind-table td { vertical-align: middle; }
.ind-bar { position: relative; width: 110px; height: 10px; background: #10151d; border: 1px solid var(--iso-line); border-radius: 2px; }
.ind-bar > div { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, #c9a43a, #e8c04a); border-radius: 1px; }
.ind-step { display: inline-flex; align-items: center; gap: 4px; }
.ind-step button { width: 20px; height: 20px; padding: 0; line-height: 1; }
.ind-step span { min-width: 26px; text-align: center; font-family: var(--iso-mono); }
.ind-trend { font-size: 12px; }
.ind-summary { display: flex; gap: 16px; margin-top: 8px; color: var(--iso-dim); font-size: 12px; }
.ind-summary b { color: var(--iso-text); font-family: var(--iso-mono); font-weight: normal; }
`;

/** Registers the client part of the industry slice: the Industry window (SPEC 19). */
export function registerClient(client: ClientCore): void {
  const { ui, sim } = client;
  ui.addStyles('industry', CSS);

  ui.windows.register({
    id: 'industry',
    title: 'Industry',
    width: 520,
    order: 40,
    render: (body) => {
      const tbody = h('tbody');
      const summary = h('div', { class: 'ind-summary' });
      body.append(
        h('p', { class: 'iso-muted', style: 'margin:0 0 6px' }, 'Industrial jobs by sector. An educated workforce attracts clean high-tech firms; tax adjustments steer the mix.'),
        h(
          'table',
          { class: 'iso-table ind-table' },
          h('thead', null, h('tr', null, h('th', null, 'Sector'), h('th', null, 'Share'), h('th', { class: 'num' }, 'Jobs'), h('th', null, ''), h('th', null, 'Tax adj.'))),
          tbody,
        ),
        summary,
      );
      const set = (key: string, adjust: number): void => {
        void client.run(IndustryCommands.SetTax, { industry: key, adjust }, { sound: 'click' });
      };
      const draw = (rows: IndustryRow[]): void => {
        tbody.replaceChildren();
        for (const r of rows) {
          const def = SECTORS.find((s) => s.key === r.key);
          const arrow = r.trend > 0 ? h('span', { class: 'ind-trend iso-good', title: 'Growing' }, '▲') : r.trend < 0 ? h('span', { class: 'ind-trend iso-bad', title: 'Shrinking' }, '▼') : h('span', { class: 'ind-trend iso-muted', title: 'Steady' }, '■');
          const adj = r.adjust;
          tbody.append(
            h(
              'tr',
              { dataset: { industry: r.key } },
              h('td', { title: def?.blurb ?? '' }, r.name),
              h('td', null, h('div', { style: 'display:flex;align-items:center;gap:6px' }, h('div', { class: 'ind-bar' }, h('div', { style: `width:${Math.round(r.share * 100)}%` })), h('span', { class: 'iso-num', style: 'font-size:11px' }, pct(r.share, 1)))),
              h('td', { class: 'num' }, int(r.jobs)),
              h('td', null, arrow),
              h(
                'td',
                null,
                h(
                  'span',
                  { class: 'ind-step' },
                  h('button', { class: 'iso-btn small', disabled: adj <= ADJUST_MIN, title: 'Lower the tax for this sector', onclick: () => set(r.key, adj - 1) }, '−'),
                  h('span', { class: adj > 0 ? 'iso-bad' : adj < 0 ? 'iso-good' : '' }, adj > 0 ? `+${adj}` : String(adj)),
                  h('button', { class: 'iso-btn small', disabled: adj >= ADJUST_MAX, title: 'Raise the tax for this sector', onclick: () => set(r.key, adj + 1) }, '+'),
                ),
              ),
            ),
          );
        }
        const shares = rows.map((r) => r.share);
        const adjust = rows.map((r) => r.adjust);
        const dm = demandModifierOf(shares, adjust);
        summary.replaceChildren(
          h('span', null, 'Pollution factor ', h('b', null, pollutionFactorOf(shares).toFixed(2))),
          h('span', null, 'Tax yield ', h('b', null, `×${taxMultiplierOf(shares, adjust).toFixed(2)}`)),
          h('span', null, 'Demand effect ', h('b', null, `${dm >= 0 ? '+' : ''}${dm.toFixed(1)}`)),
        );
      };
      return sim.models.on(IndustryModels.Rows, draw);
    },
  });
}
