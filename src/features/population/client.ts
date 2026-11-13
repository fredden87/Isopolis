import type { ClientCore } from '@core/client';
import { barChart, h, icon, int, lineChart, pct } from '@core/ui';
import { AGE_LABELS } from './config';
import { PopulationDetailModels, PopulationModels, type PopulationDetail, type PopulationModel } from './contracts';

const POP_ICON = '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.3c3 .2 5.5 2.6 5.5 5.7"/>';

const CSS = `
.pop-slot { cursor: pointer; }
.pop-slot:hover { background: var(--iso-panel-2); }
.pop-slot .trend { font: 11px var(--iso-mono); }
.pop-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; }
.pop-grid .k { color: var(--iso-dim); }
.pop-grid .v { font-family: var(--iso-mono); text-align: right; }
.pop-legend { display: flex; gap: 12px; font-size: 11px; color: var(--iso-dim); margin-top: 4px; }
.pop-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
`;

const CHILD = '#5fb3e8';
const ADULT = '#4fd1c5';
const SENIOR = '#c39bd3';
const ageColor = (k: number): string => (k < 4 ? CHILD : k < 13 ? ADULT : SENIOR);

function signed(n: number): string {
  const v = Math.round(n);
  return v > 0 ? `+${int(v)}` : int(v);
}

function lifeClass(le: number): string {
  return le >= 75 ? 'iso-good' : le >= 64 ? '' : 'iso-bad';
}
function eduClass(eq: number): string {
  return eq >= 100 ? 'iso-good' : eq >= 70 ? '' : 'iso-bad';
}

/** Registers the client part of the population slice: the `pop` status slot and the Population window (SPEC 18). */
export function registerClient(client: ClientCore): void {
  const { ui, sim } = client;
  ui.addStyles('population', CSS);

  // Status slot `pop` (SPEC 4.2).
  const value = h('span', { class: 'iso-num' }, '0');
  const trend = h('span', { class: 'trend iso-muted' });
  const slot = h('div', { class: 'pop-slot', title: 'Population — click for details', onclick: () => ui.windows.toggle('population') }, icon(POP_ICON, 16), value, trend);
  ui.status.addSlot('pop', 40, slot);
  sim.models.on(PopulationModels.State, (m) => {
    value.textContent = int(m.total);
    const ch = m.yearlyChange;
    trend.textContent = ch > 0 ? `▲${int(ch)}` : ch < 0 ? `▼${int(-ch)}` : '';
    trend.className = `trend ${ch > 0 ? 'iso-good' : ch < 0 ? 'iso-bad' : 'iso-muted'}`;
  });

  ui.windows.register({
    id: 'population',
    title: 'Population',
    width: 420,
    order: 30,
    render: (body) => {
      const stats = h('div', { class: 'pop-grid' });
      const ages = h('canvas') as HTMLCanvasElement;
      const growth = h('canvas') as HTMLCanvasElement;
      const growthNote = h('div', { class: 'iso-muted', style: 'font-size:11px' });
      body.append(
        h('div', { class: 'iso-h' }, 'City'),
        stats,
        h('div', { class: 'iso-h' }, 'Age groups'),
        ages,
        h(
          'div',
          { class: 'pop-legend' },
          h('span', null, h('i', { style: `background:${CHILD}` }), 'Under 20'),
          h('span', null, h('i', { style: `background:${ADULT}` }), 'Working age 20–64'),
          h('span', null, h('i', { style: `background:${SENIOR}` }), '65 and over'),
        ),
        h('div', { class: 'iso-h' }, 'Last 12 months'),
        growth,
        growthNote,
      );
      let model: PopulationModel | null = null;
      let detail: PopulationDetail | null = null;
      const draw = (): void => {
        if (!model) return;
        const m = model;
        const d = detail;
        stats.replaceChildren();
        const add = (k: string, v: string, cls = ''): void => {
          stats.append(h('div', { class: 'k' }, k), h('div', { class: `v ${cls}` }, v));
        };
        add('Residents', int(m.total));
        add('Change this year', signed(m.yearlyChange), m.yearlyChange > 0 ? 'iso-good' : m.yearlyChange < 0 ? 'iso-bad' : '');
        add('Workforce', int(m.workforce));
        add('Jobs', int(m.jobs));
        add('Unemployment', pct(m.unemployment, 1), m.unemployment > 0.15 ? 'iso-bad' : m.unemployment > 0.07 ? 'iso-warn' : 'iso-good');
        add('Life expectancy', `${m.lifeExpectancy.toFixed(1)} yrs`, lifeClass(m.lifeExpectancy));
        add('Education (EQ)', m.education.toFixed(0), eduClass(m.education));
        if (d) {
          add('Commercial jobs', int(d.jobsCommercial));
          add('Industrial jobs', int(d.jobsIndustrial));
          add('Public jobs', int(d.jobsPublic));
          add('Births last year', int(d.births));
          add('Deaths last year', int(d.deaths));
          add('LE heading to', `${d.lifeTarget.toFixed(1)} yrs`);
          add('EQ heading to', d.educationTarget.toFixed(0));
        }
        barChart(ages, 396, 120, m.ages, { color: ageColor, labels: AGE_LABELS.map((l, k) => (k % 3 === 0 ? l.split('-')[0]! : '')) });
        const hist = d?.history ?? [];
        lineChart(growth, 396, 80, [{ label: 'Residents', color: '#4fd1c5', values: hist }], { min: 0 });
        growthNote.textContent = hist.length < 2 ? 'The chart fills in as the months go by.' : `From ${int(hist[0] ?? 0)} to ${int(hist[hist.length - 1] ?? 0)} residents.`;
      };
      const off1 = sim.models.on(PopulationModels.State, (m) => {
        model = m;
        draw();
      });
      const off2 = sim.models.on(PopulationDetailModels.Detail, (d) => {
        detail = d;
        draw();
      });
      if (!model) body.prepend(h('p', { class: 'iso-muted' }, 'Found the city to start counting residents.'));
      return () => {
        off1();
        off2();
      };
    },
  });
}
