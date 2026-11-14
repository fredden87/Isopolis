/** The Budget window (SPEC 22.5): live, non-blocking, readable at 1366×768. */
import type { ClientCore } from '@core/client';
import { CoreModels, type SpendingModel } from '@core/sim';
import { MONTH_NAMES } from '@core/tick';
import { h, money, slider, tabs, type SliderHandle } from '@core/ui';
import { categoryLabel, FUNDED_DEPTS, ORDINANCES, TAX_MAX, TAX_MIN } from '../config';
import { BudgetCommands, BudgetDetailModels, BudgetModels, type BudgetDetail, type BudgetModel, type Dept } from '../contracts';

export const BUDGET_CSS = `
.bud-head { display: flex; gap: 6px; margin-bottom: 10px; }
.bud-stat { flex: 1; padding: 6px 8px; background: var(--iso-panel-2); border: 1px solid var(--iso-line); border-radius: 4px; }
.bud-stat .k { font: 600 10px var(--iso-mono); letter-spacing: 1px; text-transform: uppercase; color: var(--iso-dim); }
.bud-stat .v { font: 15px var(--iso-mono); margin-top: 2px; }
.bud-grid { display: grid; grid-template-columns: 290px 1fr; gap: 14px; align-items: start; }
.bud-grid .iso-row > label { flex: 0 0 92px; }
.bud-bond { display: flex; align-items: center; gap: 8px; padding: 3px 0; border-bottom: 1px solid #2a3342; font-size: 12px; }
.bud-bond .grow { flex: 1; }
.bud-ord-group { font: 600 10px var(--iso-mono); letter-spacing: 1px; text-transform: uppercase; color: var(--iso-dim); margin: 8px 0 2px; }
.bud-ord { display: grid; grid-template-columns: 18px 1fr auto; gap: 2px 6px; align-items: center; padding: 2px 0; cursor: pointer; }
.bud-ord .eff { grid-column: 2 / 4; font-size: 11px; color: var(--iso-dim); margin-top: -2px; }
.bud-ord .amt { font: 12px var(--iso-mono); }
.bud-adv { display: flex; gap: 8px; align-items: baseline; padding: 5px 0; border-bottom: 1px solid #2a3342; }
.bud-adv .who { flex: 0 0 82px; font: 600 10px var(--iso-mono); letter-spacing: 1px; text-transform: uppercase; color: var(--iso-dim); }
.bud-adv .iso-dot { flex: none; transform: translateY(1px); }
.bud-acc td.num, .bud-acc th.num { width: 84px; }
.bud-acc tr.total td { font-weight: 600; border-top: 1px solid var(--iso-line); }
.bud-acc tr.section td { font: 600 10px var(--iso-mono); letter-spacing: 1px; text-transform: uppercase; color: var(--iso-dim); padding-top: 8px; }
.bud-tabhost { min-height: 300px; }
`;

const DEPT_LABEL: Record<Dept, string> = { police: 'Police', fire: 'Fire', health: 'Health', education: 'Education', transit: 'Transit' };
const ZONE_LABEL = { r: 'Residential', c: 'Commercial', i: 'Industrial' } as const;
const ADVISOR_LABEL: Record<string, string> = {
  finance: 'Finance',
  safety: 'Safety',
  health: 'Health',
  education: 'Education',
  transport: 'Transport',
  utilities: 'Utilities',
  environment: 'Environment',
};
const MOOD_DOT = { good: 'good', ok: 'warn', bad: 'alert' } as const;

const signedMoney = (n: number): string => (n > 0 ? `+${money(n)}` : money(n));
const tone = (n: number): string => (n > 0 ? 'iso-good' : n < 0 ? 'iso-bad' : 'iso-muted');
const sumOf = (r: Record<string, number>): number => Object.values(r).reduce((a, b) => a + b, 0);

/** Registers the `budget` window. */
export function registerBudgetWindow(client: ClientCore): void {
  const { ui, sim } = client;
  /** Redraws the header of the open window when funds change between read-model updates. */
  let headHook: (() => void) | null = null;
  sim.onState((s, prev) => {
    if (s.funds !== prev.funds) headHook?.();
  });
  ui.windows.register({
    id: 'budget',
    title: 'Budget',
    width: 740,
    height: 560,
    order: 10,
    render: (body) => {
      let model: BudgetModel | null = null;
      let detail: BudgetDetail | null = null;

      // Header.
      const fundsV = h('div', { class: 'v' });
      const netV = h('div', { class: 'v' });
      const ratingV = h('div', { class: 'v' });
      const debtV = h('div', { class: 'v' });
      const stat = (k: string, v: HTMLElement, title: string): HTMLElement => h('div', { class: 'bud-stat', title }, h('div', { class: 'k' }, k), v);
      body.append(
        h(
          'div',
          { class: 'bud-head' },
          stat('Treasury', fundsV, 'Cash in hand'),
          stat('Per month', netV, 'Estimated net cash flow per month at the current settings'),
          stat('Credit', ratingV, 'Credit rating: sets the interest of new bonds'),
          stat('Debt', debtV, 'Outstanding bond principal'),
        ),
      );

      // Left column: taxes, funding, bonds.
      const left = h('div');
      const taxSliders: Record<'r' | 'c' | 'i', SliderHandle> = {
        r: slider({ min: TAX_MIN, max: TAX_MAX, value: 7, format: (v) => `${v}%`, onChange: (v) => void client.run(BudgetCommands.SetTax, { zone: 'r', rate: v }) }),
        c: slider({ min: TAX_MIN, max: TAX_MAX, value: 7, format: (v) => `${v}%`, onChange: (v) => void client.run(BudgetCommands.SetTax, { zone: 'c', rate: v }) }),
        i: slider({ min: TAX_MIN, max: TAX_MAX, value: 7, format: (v) => `${v}%`, onChange: (v) => void client.run(BudgetCommands.SetTax, { zone: 'i', rate: v }) }),
      };
      left.append(h('div', { class: 'iso-h' }, 'Property tax'));
      for (const z of ['r', 'c', 'i'] as const) left.append(h('div', { class: 'iso-row', dataset: { tax: z } }, h('label', null, ZONE_LABEL[z]), taxSliders[z].element));
      left.append(h('div', { class: 'iso-h' }, 'Department funding'));
      const fundSliders = {} as Record<Dept, SliderHandle>;
      for (const d of FUNDED_DEPTS) {
        fundSliders[d] = slider({ min: 0, max: 120, step: 5, value: 100, format: (v) => `${v}%`, onChange: (v) => void client.run(BudgetCommands.SetFunding, { dept: d, level: v / 100 }) });
        left.append(h('div', { class: 'iso-row', dataset: { funding: d } }, h('label', null, DEPT_LABEL[d]), fundSliders[d].element));
      }
      left.append(h('div', { class: 'iso-h' }, 'Bonds'));
      const bondList = h('div');
      const issueBtn = h('button', { class: 'iso-btn small', style: 'margin-top:6px', onclick: () => void client.run(BudgetCommands.IssueBond, undefined, { sound: 'coin' }) }, 'Issue a bond') as HTMLButtonElement;
      left.append(bondList, issueBtn);
      // Multiplayer: one shared treasury; who spent what this month (step 5.1).
      const spending = h('div', { class: 'bud-spending', dataset: { budget: 'spending' } });
      left.append(spending);
      const drawSpending = (m: SpendingModel): void => {
        spending.replaceChildren();
        if (m.players.length === 0) return;
        spending.append(h('div', { class: 'iso-h' }, `Spent by players in ${MONTH_NAMES[m.month]}`));
        for (const p of m.players) spending.append(h('div', { class: 'iso-row', dataset: { player: String(p.id) } }, h('label', null, p.name), h('span', { class: 'iso-num' }, money(p.spent))));
      };

      const fillOrdinances = (host: HTMLElement, m: BudgetModel): void => {
        let group = '';
        for (const o of m.ordinances) {
          if (o.group !== group) {
            group = o.group;
            host.append(h('div', { class: 'bud-ord-group' }, group));
          }
          const def = ORDINANCES.find((d) => d.key === o.key);
          const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
          box.checked = o.on;
          const toggle = (): void => void client.run(BudgetCommands.SetOrdinance, { key: o.key, on: !o.on }, { sound: 'click' });
          box.addEventListener('change', toggle);
          host.append(
            h(
              'label',
              { class: 'bud-ord', title: o.blurb, dataset: { ordinance: o.key } },
              box,
              h('span', null, o.name),
              h('span', { class: `amt ${o.on ? tone(o.monthly) : 'iso-muted'}` }, o.monthly === 0 ? '¤0' : `${signedMoney(o.monthly)}/mo`),
              h('span', { class: 'eff' }, def?.effect ?? ''),
            ),
          );
        }
      };

      const fillAccounts = (host: HTMLElement, m: BudgetModel, d: BudgetDetail | null): void => {
        const tbody = h('tbody');
        const section = (label: string): void => {
          tbody.append(h('tr', { class: 'section' }, h('td', { colspan: '3' }, label)));
        };
        const rowsOf = (now: Record<string, number>, last: Record<string, number>): void => {
          const keys = [...new Set([...Object.keys(now), ...Object.keys(last)])].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));
          if (keys.length === 0) tbody.append(h('tr', null, h('td', { class: 'iso-muted', colspan: '3' }, 'Nothing yet')));
          for (const k of keys) tbody.append(h('tr', null, h('td', null, categoryLabel(k)), h('td', { class: 'num' }, money(now[k] ?? 0)), h('td', { class: 'num' }, money(last[k] ?? 0))));
        };
        section('Income');
        rowsOf(m.income, m.lastIncome);
        tbody.append(h('tr', { class: 'total' }, h('td', null, 'Total income'), h('td', { class: 'num' }, money(sumOf(m.income))), h('td', { class: 'num' }, money(sumOf(m.lastIncome)))));
        section('Expenses');
        rowsOf(m.expense, m.lastExpense);
        tbody.append(h('tr', { class: 'total' }, h('td', null, 'Total expenses'), h('td', { class: 'num' }, money(sumOf(m.expense))), h('td', { class: 'num' }, money(sumOf(m.lastExpense)))));
        const netNow = sumOf(m.income) - sumOf(m.expense);
        const netLast = sumOf(m.lastIncome) - sumOf(m.lastExpense);
        tbody.append(h('tr', { class: 'total' }, h('td', null, 'Net'), h('td', { class: `num ${tone(netNow)}` }, money(netNow)), h('td', { class: `num ${tone(netLast)}` }, money(netLast))));
        host.append(h('table', { class: 'iso-table bud-acc' }, h('thead', null, h('tr', null, h('th', null, ''), h('th', { class: 'num' }, 'This year'), h('th', { class: 'num' }, 'Last year'))), tbody));
        if (d) {
          const proj = h('tbody');
          for (const l of d.projected) proj.append(h('tr', null, h('td', null, l.label), h('td', { class: `num ${tone(l.amount)}` }, signedMoney(l.amount))));
          proj.append(h('tr', { class: 'total' }, h('td', null, 'Estimated net per month'), h('td', { class: `num ${tone(m.monthlyNet)}` }, signedMoney(m.monthlyNet))));
          host.append(h('div', { class: 'iso-h', style: 'margin-top:12px' }, 'Next month at current settings'), h('table', { class: 'iso-table bud-acc' }, proj));
        }
      };

      const fillAdvisors = (host: HTMLElement, m: BudgetModel): void => {
        for (const a of m.advisors) {
          host.append(h('div', { class: 'bud-adv', dataset: { advisor: a.dept } }, h('span', { class: `iso-dot ${MOOD_DOT[a.mood]}` }), h('span', { class: 'who' }, ADVISOR_LABEL[a.dept] ?? a.dept), h('span', null, a.text)));
        }
      };

      // Right column: tabs.
      let activeTab = 0;
      let tabHost: HTMLElement | null = null;
      const fillTab = (): void => {
        if (!tabHost) return;
        tabHost.replaceChildren();
        if (!model) return;
        if (activeTab === 0) fillOrdinances(tabHost, model);
        else if (activeTab === 1) fillAccounts(tabHost, model, detail);
        else fillAdvisors(tabHost, model);
      };
      const right = tabs(
        ['Ordinances', 'Accounts', 'Advisors'],
        (k, host) => {
          activeTab = k;
          host.classList.add('bud-tabhost');
          tabHost = host;
          fillTab();
        },
        0,
      );
      body.append(h('div', { class: 'bud-grid' }, left, right));

      const drawHead = (): void => {
        const funds = sim.state.funds;
        fundsV.textContent = money(funds);
        fundsV.className = `v ${funds < 0 ? 'iso-bad' : ''}`;
        if (!model) return;
        netV.textContent = signedMoney(model.monthlyNet);
        netV.className = `v ${tone(model.monthlyNet)}`;
        ratingV.textContent = model.creditRating;
        debtV.textContent = money(detail?.debt ?? model.bonds.reduce((a, b) => a + b.principal, 0));
        if (model.monthsInDebt > 0) debtV.textContent += ` · ${model.monthsInDebt} mo in red`;
      };

      const drawLeft = (): void => {
        if (!model) return;
        for (const z of ['r', 'c', 'i'] as const) taxSliders[z].set(model.taxes[z]);
        for (const d of FUNDED_DEPTS) fundSliders[d].set(Math.round(model.funding[d] * 100));
        bondList.replaceChildren();
        if (model.bonds.length === 0) bondList.append(h('div', { class: 'iso-muted', style: 'font-size:12px' }, 'No bonds outstanding.'));
        for (const b of model.bonds) {
          bondList.append(
            h(
              'div',
              { class: 'bud-bond', dataset: { bond: String(b.id) } },
              h('span', { class: 'grow' }, `${money(b.principal)} at ${b.rate}%`, h('span', { class: 'iso-muted' }, ` · ${b.issuedYear} · ${money((b.principal * b.rate) / 100 / 12)}/mo`)),
              h('button', { class: 'iso-btn small', onclick: () => void client.run(BudgetCommands.RepayBond, { id: b.id }, { sound: 'coin' }) }, 'Repay'),
            ),
          );
        }
        const can = detail ? detail.canIssue : model.bonds.length < 8;
        issueBtn.disabled = !can;
        issueBtn.textContent = can ? `Issue a ¤10,000 bond at ${detail?.nextBondRate ?? 6}%` : 'Bond limit reached (8)';
      };

      const offs = [
        sim.models.on(CoreModels.Spending, drawSpending),
        sim.models.on(BudgetModels.State, (m) => {
          model = m;
          drawHead();
          drawLeft();
          fillTab();
        }),
        sim.models.on(BudgetDetailModels.Detail, (d) => {
          detail = d;
          drawHead();
          drawLeft();
          if (activeTab === 1) fillTab();
        }),
      ];
      headHook = drawHead;
      return () => {
        headHook = null;
        for (const off of offs) off();
      };
    },
  });
}
