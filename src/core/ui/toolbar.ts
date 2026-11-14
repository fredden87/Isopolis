/**
 * The vertical toolbar. Tools are grouped; a group with several tools opens a flyout
 * and remembers the tool used last. Slices register groups and tools; the layout
 * follows the `order` values in SPEC.md section 4.
 */
import type { StructureDef } from '../grid/structures';
import { clear, h, icon, keyLabel, money } from './dom';
import { esc, type Tooltip } from './tooltip';

export interface GroupDef {
  id: string;
  label: string;
  /** Inner SVG markup for a 24x24 line icon. */
  icon: string;
  order: number;
}

export interface ToolDef {
  /** Unique tool id; a Tool with the same id highlights this button while active. */
  id: string;
  group: string;
  label: string;
  /** Inner SVG markup; defaults to the group icon. */
  icon?: string;
  order?: number;
  /** Cost text shown in the flyout and tooltip, e.g. `¤10 / tile`. */
  cost?: string;
  /** KeyboardEvent.code of the hotkey, e.g. `KeyB`. */
  hotkey?: string;
  /** Structure def key: fills in cost, description and the lock state automatically. */
  structure?: string;
  blurb?: string;
  /** `action` buttons run `select` without becoming the active tool (toggles, window openers). */
  kind?: 'tool' | 'action';
  /** For `action` buttons that are toggles: marks the flyout row while it returns true. */
  isActive?: () => boolean;
  /** Activates the tool (usually `client.ui.tools.set(...)`). */
  select(): void;
}

export interface ToolbarHost {
  defOf(key: string): StructureDef | undefined;
  lockOf(key: string): string | null;
  bindHotkey(code: string, fn: () => void, description: string): void;
  tooltip: Tooltip;
}

interface GroupState {
  def: GroupDef;
  tools: ToolDef[];
  current: ToolDef | null;
  button: HTMLButtonElement;
  /** Tools computed at open time (overlay list). */
  dynamic?: () => ToolDef[];
}

export class Toolbar {
  readonly element = h('div', { class: 'iso-toolbar' });
  private groups = new Map<string, GroupState>();
  private flyout: HTMLElement | null = null;
  private flyoutGroup: string | null = null;
  private activeTool: string | null = null;

  constructor(
    private readonly host: ToolbarHost,
    private readonly parent: HTMLElement,
  ) {
    parent.append(this.element);
    document.addEventListener('pointerdown', (ev) => {
      if (!this.flyout) return;
      const t = ev.target as Node;
      if (!this.flyout.contains(t) && !this.element.contains(t)) this.closeFlyout();
    });
  }

  addGroup(def: GroupDef, dynamic?: () => ToolDef[]): void {
    if (this.groups.has(def.id)) return;
    const button = h('button', { class: 'iso-tool-btn', 'aria-label': def.label, dataset: { group: def.id } }) as HTMLButtonElement;
    const state: GroupState = { def, tools: [], current: null, button, dynamic };
    this.groups.set(def.id, state);
    button.addEventListener('click', () => this.clickGroup(state));
    this.host.tooltip.attach(button, () => this.tooltipHtml(state));
    this.layout();
    this.refreshButton(state);
  }

  addTool(def: ToolDef): void {
    const g = this.groups.get(def.group);
    if (!g) throw new Error(`Toolbar group ${def.group} does not exist (tool ${def.id})`);
    if (g.tools.some((t) => t.id === def.id)) return;
    g.tools.push(def);
    g.tools.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    if (!g.current || (g.current.order ?? 100) > (def.order ?? 100)) g.current = g.tools[0] ?? def;
    if (def.hotkey) this.host.bindHotkey(def.hotkey, () => this.select(def), def.label);
    this.refreshButton(g);
  }

  /** Programmatically selects a tool by id (hotkeys, tests). Returns false when it is locked or unknown. */
  selectTool(id: string): boolean {
    for (const g of this.groups.values()) {
      const t = g.tools.find((x) => x.id === id);
      if (t) return this.select(t);
    }
    return false;
  }

  /** Highlights the button of the active tool; called by the tool manager. */
  setActive(toolId: string | null): void {
    this.activeTool = toolId;
    for (const g of this.groups.values()) {
      const match = toolId ? g.tools.find((t) => t.id === toolId) : undefined;
      if (match) g.current = match;
      this.refreshButton(g);
    }
  }

  /** Re-evaluates lock states (called when the lock read model changes). */
  refresh(): void {
    for (const g of this.groups.values()) this.refreshButton(g);
    if (this.flyoutGroup) {
      const g = this.groups.get(this.flyoutGroup);
      if (g) this.fillFlyout(g);
    }
  }

  /** The label of a registered tool (other players' cursors show the tool they hold). */
  labelOf(id: string): string | null {
    for (const g of this.groups.values()) {
      const t = g.tools.find((x) => x.id === id);
      if (t) return t.label;
    }
    return null;
  }

  toolIds(): string[] {
    const out: string[] = [];
    for (const g of this.groups.values()) for (const t of g.tools) out.push(t.id);
    return out;
  }

  private lock(tool: ToolDef): string | null {
    return tool.structure ? this.host.lockOf(tool.structure) : null;
  }

  private select(tool: ToolDef): boolean {
    this.closeFlyout();
    if (this.lock(tool)) return false;
    tool.select();
    return true;
  }

  private toolsOf(g: GroupState): ToolDef[] {
    return g.dynamic ? g.dynamic() : g.tools;
  }

  private clickGroup(g: GroupState): void {
    const tools = this.toolsOf(g);
    if (tools.length === 0) return;
    if (tools.length === 1 && !g.dynamic) {
      this.select(tools[0]!);
      return;
    }
    if (this.flyoutGroup === g.def.id) {
      this.closeFlyout();
      return;
    }
    this.openFlyout(g);
  }

  private openFlyout(g: GroupState): void {
    this.closeFlyout();
    const fly = h('div', { class: 'iso-flyout' });
    this.flyout = fly;
    this.flyoutGroup = g.def.id;
    this.parent.append(fly);
    this.fillFlyout(g);
    const br = g.button.getBoundingClientRect();
    const pr = this.parent.getBoundingClientRect();
    const tb = this.element.getBoundingClientRect();
    fly.style.left = `${tb.right - pr.left + 6}px`;
    const top = Math.min(br.top - pr.top, pr.height - fly.offsetHeight - 8);
    fly.style.top = `${Math.max(6, top)}px`;
  }

  private fillFlyout(g: GroupState): void {
    const fly = this.flyout;
    if (!fly) return;
    clear(fly);
    fly.append(h('div', { class: 'iso-flyout-title' }, g.def.label));
    for (const t of this.toolsOf(g)) {
      const lock = this.lock(t);
      const def = t.structure ? this.host.defOf(t.structure) : undefined;
      const cost = t.cost ?? (def ? money(def.cost) : '');
      const row = h(
        'div',
        {
          class: 'iso-flyout-item' + (t.id === this.activeTool || t.isActive?.() ? ' active' : '') + (lock ? ' locked' : ''),
          dataset: { tool: t.id },
          onclick: () => {
            if (lock) return;
            if (t.kind !== 'action') g.current = t;
            this.select(t);
          },
        },
        icon(t.icon ?? g.def.icon, 20),
        h('span', { class: 'iso-flyout-name' }, t.label, lock ? h('div', { class: 'iso-flyout-note' }, lock) : null),
        cost ? h('span', { class: 'iso-flyout-cost' }, cost) : null,
        t.hotkey ? h('span', { class: 'iso-flyout-key' }, keyLabel(t.hotkey)) : null,
      );
      const blurb = t.blurb ?? def?.blurb;
      if (blurb) this.host.tooltip.attach(row, `<b>${esc(t.label)}</b><span class="note">${esc(blurb)}</span>`);
      fly.append(row);
    }
  }

  private closeFlyout(): void {
    this.flyout?.remove();
    this.flyout = null;
    this.flyoutGroup = null;
    this.host.tooltip.hide();
  }

  private tooltipHtml(g: GroupState): string {
    const tools = this.toolsOf(g);
    if (tools.length !== 1 || g.dynamic) {
      const cur = g.current && tools.length > 1 ? `<span class="note">Selected: ${esc(g.current.label)}</span>` : '';
      return `<b>${esc(g.def.label)}</b>${cur}`;
    }
    const t = tools[0]!;
    const def = t.structure ? this.host.defOf(t.structure) : undefined;
    const cost = t.cost ?? (def ? money(def.cost) : '');
    const lock = this.lock(t);
    const blurb = t.blurb ?? def?.blurb;
    return (
      `<b>${esc(t.label)}</b>` +
      (cost ? ` <span class="cost">${esc(cost)}</span>` : '') +
      (t.hotkey ? ` <span class="key">[${esc(keyLabel(t.hotkey))}]</span>` : '') +
      (blurb ? `<span class="note">${esc(blurb)}</span>` : '') +
      (lock ? `<span class="lock">${esc(lock)}</span>` : '')
    );
  }

  private refreshButton(g: GroupState): void {
    const b = g.button;
    clear(b);
    const tools = g.tools;
    const cur = g.current ?? tools[0] ?? null;
    const showTool = cur && cur.kind !== 'action' && tools.length > 1 && tools.some((t) => t.id === this.activeTool) ? cur : null;
    b.append(icon(showTool?.icon ?? (tools.length === 1 ? tools[0]!.icon : undefined) ?? g.def.icon));
    const active = this.activeTool !== null && tools.some((t) => t.id === this.activeTool);
    b.className = 'iso-tool-btn' + (active ? ' active' : '') + (tools.length > 1 || g.dynamic ? ' multi' : '');
    if (tools.length > 0 && tools.every((t) => this.lock(t))) b.classList.add('locked');
  }

  private layout(): void {
    clear(this.element);
    const sorted = [...this.groups.values()].sort((a, b) => a.def.order - b.def.order);
    let lastBand = -1;
    for (const g of sorted) {
      const band = Math.floor(g.def.order / 100);
      if (lastBand >= 0 && band !== lastBand) {
        // Keep the two-column grid aligned before a separator.
        if (this.element.querySelectorAll('.iso-tool-btn').length % 2 === 1 && this.countSinceSep() % 2 === 1) {
          this.element.append(h('div', { style: 'width:40px;height:0' }));
        }
        this.element.append(h('div', { class: 'iso-toolbar-sep' }));
      }
      lastBand = band;
      this.element.append(g.button);
    }
  }

  private countSinceSep(): number {
    let n = 0;
    for (let el = this.element.lastElementChild; el && !el.classList.contains('iso-toolbar-sep'); el = el.previousElementSibling) {
      if (el.classList.contains('iso-tool-btn')) n++;
    }
    return n;
  }
}
