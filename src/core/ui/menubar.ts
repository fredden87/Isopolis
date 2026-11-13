/** The top menu bar: File, Options, Disasters, Windows, Speed. Slices add items. */
import { clear, h } from './dom';

export interface MenuItem {
  id: string;
  label: string;
  order?: number;
  /** Shown right-aligned, e.g. `Ctrl+S`. */
  hint?: string;
  action?: () => void;
  /** Renders a check mark when it returns true. */
  checked?: () => boolean;
  enabled?: () => boolean;
  /** Draws a separator line above this item. */
  separator?: boolean;
}

interface Menu {
  id: string;
  label: string;
  order: number;
  items: MenuItem[];
  button: HTMLButtonElement;
}

export class MenuBar {
  readonly element = h('div', { class: 'iso-menubar' });
  /** Right-hand side of the bar; slices may add compact widgets here. */
  readonly right = h('div', { class: 'iso-menubar-right' });
  private menus = new Map<string, Menu>();
  private pop: HTMLElement | null = null;
  private openId: string | null = null;
  private titles = h('div', { style: 'display:flex' });

  constructor(parent: HTMLElement) {
    this.element.append(h('div', { class: 'iso-brand' }, 'ISOPOLIS'), this.titles, this.right);
    parent.append(this.element);
    document.addEventListener('pointerdown', (ev) => {
      if (!this.pop) return;
      const t = ev.target as Node;
      if (!this.pop.contains(t) && !this.element.contains(t)) this.close();
    });
    window.addEventListener('keydown', (ev) => {
      if (ev.code === 'Escape' && this.pop) this.close();
    });
  }

  /** Creates a top-level menu (idempotent). The standard menus exist already. */
  addMenu(id: string, label: string, order: number): void {
    if (this.menus.has(id)) return;
    const button = h('button', { class: 'iso-menu-title', dataset: { menu: id } }, label) as HTMLButtonElement;
    const menu: Menu = { id, label, order, items: [], button };
    button.addEventListener('click', () => (this.openId === id ? this.close() : this.open(menu)));
    button.addEventListener('pointerenter', () => {
      if (this.openId && this.openId !== id) this.open(menu);
    });
    this.menus.set(id, menu);
    clear(this.titles);
    for (const m of [...this.menus.values()].sort((a, b) => a.order - b.order)) this.titles.append(m.button);
  }

  /** Adds an item to a menu: `file`, `options`, `disasters`, `windows`, `speed`. */
  add(menuId: string, item: MenuItem): void {
    const menu = this.menus.get(menuId);
    if (!menu) throw new Error(`Menu ${menuId} does not exist`);
    const k = menu.items.findIndex((i) => i.id === item.id);
    if (k >= 0) menu.items[k] = item;
    else menu.items.push(item);
    menu.items.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  remove(menuId: string, itemId: string): void {
    const menu = this.menus.get(menuId);
    if (!menu) return;
    menu.items = menu.items.filter((i) => i.id !== itemId);
  }

  /** Runs a menu item by id (tests and hotkeys). */
  trigger(menuId: string, itemId: string): boolean {
    const item = this.menus.get(menuId)?.items.find((i) => i.id === itemId);
    if (!item || (item.enabled && !item.enabled())) return false;
    item.action?.();
    return true;
  }

  private open(menu: Menu): void {
    this.close();
    this.openId = menu.id;
    menu.button.classList.add('open');
    const pop = h('div', { class: 'iso-menu-pop', dataset: { menu: menu.id } });
    for (const item of menu.items) {
      if (item.separator) pop.append(h('div', { class: 'iso-menu-sep' }));
      const enabled = item.enabled ? item.enabled() : true;
      pop.append(
        h(
          'div',
          {
            class: 'iso-menu-item' + (enabled ? '' : ' disabled'),
            dataset: { item: item.id },
            onclick: () => {
              this.close();
              item.action?.();
            },
          },
          h('span', { class: 'iso-menu-check' }, item.checked?.() ? '✓' : ''),
          h('span', null, item.label),
          item.hint ? h('span', { class: 'iso-menu-key' }, item.hint) : null,
        ),
      );
    }
    const r = menu.button.getBoundingClientRect();
    pop.style.left = `${r.left}px`;
    pop.style.top = `${r.bottom}px`;
    document.body.append(pop);
    this.pop = pop;
  }

  close(): void {
    this.pop?.remove();
    this.pop = null;
    if (this.openId) this.menus.get(this.openId)?.button.classList.remove('open');
    this.openId = null;
  }
}
