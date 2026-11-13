import type { ClientCore } from '@core/client';
import { CoreCommands } from '@core/sim';
import { h, money, type DialogHandle } from '@core/ui';
import { BAILOUT } from './config';
import { BudgetCommands, BudgetDetailModels, BudgetEvents, BudgetModels } from './contracts';
import { BUDGET_CSS, registerBudgetWindow } from './ui/window';

const ICONS = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  budget: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9v.01M18 15v.01"/>',
  graphs: '<path d="M4 20V4M4 20h16"/><path d="M7 15l4-5 3 3 5-7"/>',
  population: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.3c3 .2 5.5 2.6 5.5 5.7"/>',
  industry: '<path d="M3 20V10l5 3V10l5 3V10l5 3V5h3v15z"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>',
  newspaper: '<rect x="3" y="5" width="15" height="14" rx="1"/><path d="M18 9h3v8a2 2 0 0 1-2 2h-1M6 9h9M6 12h9M6 15h5"/>',
};

/** Window ids opened by the `info` toolbar group (SPEC 4.1 / 4.3). */
const INFO_WINDOWS: Array<{ id: string; label: string; icon: string; order: number }> = [
  { id: 'budget', label: 'Budget', icon: ICONS.budget, order: 0 },
  { id: 'graphs', label: 'Graphs', icon: ICONS.graphs, order: 10 },
  { id: 'population', label: 'Population', icon: ICONS.population, order: 20 },
  { id: 'industry', label: 'Industry', icon: ICONS.industry, order: 30 },
  { id: 'map', label: 'Map', icon: ICONS.map, order: 50 },
  { id: 'newspaper', label: 'Newspaper', icon: ICONS.newspaper, order: 60 },
];

/** Registers the client part of the budget slice: Budget window, January review, recall dialog and the `info` toolbar group (SPEC 22.5). */
export function registerClient(client: ClientCore): void {
  const { ui, sim, settings } = client;
  ui.addStyles('budget', BUDGET_CSS);
  registerBudgetWindow(client);

  // Toolbar group `info` (order 700): action buttons that open the city windows.
  ui.toolbar.addGroup({ id: 'info', label: 'City info', icon: ICONS.info, order: 700 });
  for (const w of INFO_WINDOWS) {
    ui.toolbar.addTool({
      id: `info.${w.id}`,
      group: 'info',
      label: w.label,
      icon: w.icon,
      order: w.order,
      kind: 'action',
      isActive: () => ui.windows.isOpen(w.id),
      select: () => ui.windows.toggle(w.id),
    });
  }

  // January review: the books are closed, show the year in the Budget window.
  sim.events.on(BudgetEvents.YearClosed, ({ year, income, expense }) => {
    const net = income - expense;
    ui.toast(`The books for ${year} are closed: ${money(income)} in, ${money(expense)} out (${net >= 0 ? '+' : ''}${money(net)}).`, net >= 0 ? 'good' : 'warn', 5000);
    if (settings.get('autoBudget')) return;
    const win = ui.windows.open('budget');
    win?.setTitle(`Budget · ${year} in review`);
  });

  // Recall from office.
  let recallDialog: DialogHandle | null = null;
  let recalled = false;
  let bailoutAvailable = true;

  const newCity = (): void => {
    for (const id of ['newCity', 'new', 'new-city']) if (ui.menu.trigger('file', id)) return;
    void client.run(CoreCommands.NewGame, { name: sim.state.name, size: sim.state.size || 128, seed: (sim.state.seed + 1) | 0, difficulty: sim.state.difficulty });
  };

  const openRecall = (): void => {
    if (recallDialog) return;
    client.setSpeed(0);
    const buttons = [
      { label: 'Load a city…', action: () => void ui.menu.trigger('file', 'load') },
      { label: 'New city…', action: newCity },
    ];
    if (bailoutAvailable) {
      buttons.push({
        label: `Accept a bailout (${money(BAILOUT)})`,
        action: () => {
          void client.run(BudgetCommands.AcceptBailout, undefined, { sound: 'coin' }).then((r) => {
            if (r.ok) client.setSpeed(2);
          });
        },
      });
    }
    recallDialog = ui.dialogs.modal({
      title: 'Recalled from office',
      width: 460,
      dismissable: false,
      body: [
        h('p', null, 'After twelve straight months with an empty treasury, the council has voted to recall the mayor. Your portrait has already been moved to the basement.'),
        h(
          'p',
          { class: 'iso-muted' },
          bailoutAvailable
            ? `The state offers a one-off bailout of ${money(BAILOUT)} to keep the city running. It will not be offered again.`
            : 'The state has already bailed this city out once and declines to do so again.',
        ),
      ],
      buttons: buttons.map((b, k) => ({ ...b, primary: k === buttons.length - 1 })),
      onClose: () => {
        recallDialog = null;
      },
    });
  };

  sim.models.on(BudgetDetailModels.Detail, (d) => {
    bailoutAvailable = d.bailoutAvailable;
  });
  sim.models.on(BudgetModels.State, (m) => {
    recalled = m.recalled;
    if (!m.recalled && recallDialog) recallDialog.close();
  });
  sim.events.on(BudgetEvents.Recalled, () => {
    recalled = true;
    openRecall();
  });
  // A recalled mayor cannot simply press play again.
  sim.onState((s, prev) => {
    if (recalled && s.speed > 0 && prev.speed === 0 && !recallDialog) openRecall();
  });
  sim.onSnapshot(() => {
    recallDialog?.close();
    if (sim.models.get(BudgetModels.State)?.recalled) openRecall();
  });
}
