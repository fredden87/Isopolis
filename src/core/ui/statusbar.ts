/** The bottom status bar: slots contributed by slices plus the message ticker and its log. */
import type { Notice } from '../sim/contracts';
import { clear, h } from './dom';

export interface StatusSlot {
  id: string;
  order: number;
  element: HTMLElement;
}

interface LoggedNotice extends Notice {
  date: string;
}

export class StatusBar {
  readonly element = h('div', { class: 'iso-statusbar' });
  private slots: StatusSlot[] = [];
  private slotHost = h('div', { style: 'display:flex' });
  private tickerDot = h('span', { class: 'iso-dot' });
  private tickerText = h('span', { class: 'iso-ticker-text' }, 'Welcome to Isopolis.');
  private ticker = h('div', { class: 'iso-ticker', title: 'Click to jump to the location; right-click for the message log' }, this.tickerDot, this.tickerText);
  private log: LoggedNotice[] = [];
  private logEl: HTMLElement | null = null;
  private current: LoggedNotice | null = null;

  constructor(
    parent: HTMLElement,
    private readonly overlayHost: HTMLElement,
    private readonly jumpTo: (tile: number) => void,
  ) {
    this.element.append(this.slotHost, this.ticker);
    parent.append(this.element);
    this.ticker.addEventListener('click', () => {
      if (this.current?.tile !== undefined) this.jumpTo(this.current.tile);
      else this.toggleLog();
    });
    this.ticker.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      this.toggleLog();
    });
  }

  /** Adds a slot; slots are laid out left to right by `order` (SPEC.md section 4). */
  addSlot(id: string, order: number, element: HTMLElement): void {
    if (this.slots.some((s) => s.id === id)) return;
    element.classList.add('iso-status-slot');
    element.dataset['slot'] = id;
    this.slots.push({ id, order, element });
    this.slots.sort((a, b) => a.order - b.order);
    clear(this.slotHost);
    for (const s of this.slots) this.slotHost.append(s.element);
  }

  /** Shows a message in the ticker and records it in the log. */
  push(notice: Notice, date: string): void {
    const entry: LoggedNotice = { ...notice, date };
    this.log.push(entry);
    if (this.log.length > 60) this.log.shift();
    this.current = entry;
    this.tickerDot.className = `iso-dot ${notice.kind}`;
    this.tickerText.textContent = notice.by && !notice.text.includes(notice.by) ? `${notice.text} — ${notice.by}` : notice.text;
    this.tickerText.classList.remove('flash');
    void this.tickerText.offsetWidth;
    this.tickerText.classList.add('flash');
    if (this.logEl) this.renderLog();
  }

  /** Messages received so far, oldest first. */
  messages(): ReadonlyArray<Notice & { date: string }> {
    return this.log;
  }

  clearLog(): void {
    this.log = [];
    this.current = null;
    this.tickerText.textContent = '';
    this.tickerDot.className = 'iso-dot';
    if (this.logEl) this.renderLog();
  }

  toggleLog(): void {
    if (this.logEl) {
      this.logEl.remove();
      this.logEl = null;
      return;
    }
    this.logEl = h('div', { class: 'iso-log' });
    this.overlayHost.append(this.logEl);
    this.renderLog();
  }

  private renderLog(): void {
    const el = this.logEl;
    if (!el) return;
    clear(el);
    if (this.log.length === 0) el.append(h('div', { class: 'iso-log-item iso-muted' }, 'No messages yet.'));
    for (let k = this.log.length - 1; k >= 0; k--) {
      const n = this.log[k]!;
      el.append(
        h(
          'div',
          {
            class: 'iso-log-item',
            onclick: () => {
              if (n.tile !== undefined) this.jumpTo(n.tile);
            },
          },
          h('span', { class: `iso-dot ${n.kind}` }),
          h('span', { class: 'iso-log-date' }, n.date),
          h('span', null, n.text),
        ),
      );
    }
  }
}
