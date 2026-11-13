/** Client part of the time-controls slice: city name, date and funds in the status bar, speed buttons (SPEC 5). */
import type { ClientCore } from '@core/client';
import { CoreCommands } from '@core/sim';
import { SPEEDS } from '@core/tick';
import { h, icon, money } from '@core/ui';
import { TIME_CONTROLS_SLOTS } from './contracts';

const SPEED_ICONS: readonly string[] = [
  '<path d="M8 5v14M16 5v14"/>',
  '<path d="M8 5l10 7-10 7z"/>',
  '<path d="M4 6l7 6-7 6zM12 6l7 6-7 6z"/>',
  '<path d="M2 6l6 6-6 6zM9 6l6 6-6 6zM16 6l6 6-6 6z"/>',
  '<path d="M3 6l7 6-7 6zM11 6l7 6-7 6z"/><path d="M20 5v14"/>',
];
const SPEED_KEYS = ['Space', '1', '2', '3', '4'];

const CSS = `
.tc-city { cursor: pointer; font-weight: 600; color: #fff; }
.tc-city:hover { color: var(--iso-accent); }
.tc-city .iso-icon { color: var(--iso-accent); }
.tc-date { font-family: var(--iso-mono); min-width: 74px; }
.tc-funds { font-family: var(--iso-mono); min-width: 92px; color: var(--iso-accent-2); }
.tc-funds.negative { color: var(--iso-bad); }
.tc-funds.up { animation: tc-up .7s ease-out; }
.tc-funds.down { animation: tc-down .7s ease-out; }
@keyframes tc-up { from { background: rgba(104,211,145,.35); } to { background: transparent; } }
@keyframes tc-down { from { background: rgba(252,129,129,.35); } to { background: transparent; } }
.tc-speeds { display: flex; gap: 2px; padding: 2px; background: #10151d; border: 1px solid var(--iso-line); border-radius: 5px; }
.tc-speed { width: 28px; height: 22px; display: flex; align-items: center; justify-content: center; padding: 0; background: none; border: 0; border-radius: 3px; color: var(--iso-dim); cursor: pointer; }
.tc-speed:hover { color: #fff; background: var(--iso-panel-2); }
.tc-speed.active { color: #fff; background: #23787c; box-shadow: inset 0 0 0 1px var(--iso-accent); }
.tc-speeds.frozen .tc-speed.active { background: #3b4658; box-shadow: none; }
`;

/** Registers the client part of the time-controls slice. */
export function registerClient(client: ClientCore): void {
  const { ui, sim } = client;
  ui.addStyles('time-controls', CSS);

  // City name: click to rename.
  const cityName = h('span', null, sim.state.name);
  const city = h(
    'div',
    {
      class: 'tc-city',
      title: 'Click to rename the city',
      onclick: () => {
        void ui.dialogs.prompt('Rename city', 'City name', sim.state.name).then((name) => {
          if (name) void client.run(CoreCommands.Rename, { name }, { sound: 'click' });
        });
      },
    },
    icon('<path d="M3 21h18"/><path d="M5 21V9l4-3v15M9 21V4h6v17M15 21V10h4v11"/>', 16),
    cityName,
  );
  ui.status.addSlot(TIME_CONTROLS_SLOTS.city, 10, city);

  const date = h('div', { class: 'tc-date', title: 'Current date' }, client.dateLabel());
  ui.status.addSlot(TIME_CONTROLS_SLOTS.date, 20, date);

  const funds = h('div', { class: 'tc-funds', title: 'City funds' }, money(sim.state.funds));
  ui.status.addSlot(TIME_CONTROLS_SLOTS.funds, 30, funds);

  // Speed buttons on the right of the menu bar.
  const bar = h('div', { class: 'tc-speeds', dataset: { role: 'speeds' } });
  const buttons = SPEEDS.map((s, k) => {
    const b = h(
      'button',
      {
        class: 'tc-speed',
        title: `${s.name} (${SPEED_KEYS[k] ?? ''})`,
        'aria-label': s.name,
        dataset: { speed: String(s.id) },
        onclick: () => {
          client.setSpeed(s.id);
          client.audio.play('click');
        },
      },
      icon(SPEED_ICONS[k] ?? SPEED_ICONS[1]!, 16),
    ) as HTMLButtonElement;
    bar.append(b);
    return b;
  });
  ui.menu.right.append(bar);

  let lastFunds = sim.state.funds;
  let lastTick = -1;
  let lastFounded: boolean | null = null;
  const refresh = (): void => {
    const s = sim.state;
    cityName.textContent = s.name;
    if (s.tick !== lastTick || s.founded !== lastFounded) {
      lastTick = s.tick;
      lastFounded = s.founded;
      date.textContent = s.founded ? client.dateLabel() : `${client.dateLabel()} · not founded`;
    }
    funds.textContent = money(s.funds);
    funds.classList.toggle('negative', s.funds < 0);
    if (s.funds !== lastFunds) {
      const dir = s.funds > lastFunds ? 'up' : 'down';
      funds.classList.remove('up', 'down');
      void funds.offsetWidth;
      funds.classList.add(dir);
      lastFunds = s.funds;
    }
    buttons.forEach((b, k) => b.classList.toggle('active', s.speed === k));
    bar.classList.toggle('frozen', !s.founded);
    bar.title = s.founded ? '' : 'The clock starts when the city is founded';
  };
  sim.onState(refresh);
  sim.onSnapshot(() => {
    lastFunds = sim.state.funds;
    refresh();
  });
  refresh();
}
