/** Draggable, closable, non-blocking windows. */
import { h } from './dom';

export interface WindowHandle {
  readonly id: string;
  readonly body: HTMLElement;
  setTitle(title: string): void;
  close(): void;
}

export interface WindowDef {
  id: string;
  title: string;
  width?: number;
  /** Maximum body height in pixels (the body scrolls beyond it). */
  height?: number;
  /** List the window in the Windows menu (default true). */
  menu?: boolean;
  order?: number;
  /**
   * Builds the content each time the window opens. Return a cleanup function to
   * unsubscribe from read models / frame callbacks when it closes.
   */
  render(body: HTMLElement, win: WindowHandle): void | (() => void);
}

interface OpenWindow {
  el: HTMLElement;
  cleanup: (() => void) | void;
  handle: WindowHandle;
}

export class WindowManager {
  private defs = new Map<string, WindowDef>();
  private open_ = new Map<string, OpenWindow>();
  private positions = new Map<string, { x: number; y: number }>();
  private z = 30;
  private listeners: Array<() => void> = [];

  constructor(private readonly parent: HTMLElement) {}

  register(def: WindowDef): void {
    this.defs.set(def.id, def);
    for (const fn of this.listeners) fn();
  }

  list(): WindowDef[] {
    return [...this.defs.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  isOpen(id: string): boolean {
    return this.open_.has(id);
  }

  /** Fires when windows are registered, opened or closed. */
  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  toggle(id: string): void {
    if (this.open_.has(id)) this.close(id);
    else this.open(id);
  }

  open(id: string): WindowHandle | null {
    const existing = this.open_.get(id);
    if (existing) {
      existing.el.style.zIndex = String(++this.z);
      return existing.handle;
    }
    const def = this.defs.get(id);
    if (!def) return null;
    const title = h('span', null, def.title);
    const body = h('div', { class: 'iso-window-body', style: def.height ? `max-height:${def.height}px` : '' });
    const closeBtn = h('button', { class: 'iso-window-close', 'aria-label': 'Close', onclick: () => this.close(id) }, '✕');
    const bar = h('div', { class: 'iso-window-title' }, title, closeBtn);
    const el = h('div', { class: 'iso-window', dataset: { window: id }, style: `width:${def.width ?? 360}px` }, bar, body);
    const n = this.open_.size;
    const pos = this.positions.get(id) ?? { x: 110 + n * 26, y: 14 + n * 26 };
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y}px`;
    el.style.zIndex = String(++this.z);
    el.addEventListener('pointerdown', () => (el.style.zIndex = String(++this.z)));
    this.makeDraggable(id, el, bar);
    this.parent.append(el);
    const handle: WindowHandle = {
      id,
      body,
      setTitle: (t) => (title.textContent = t),
      close: () => this.close(id),
    };
    const entry: OpenWindow = { el, cleanup: undefined, handle };
    this.open_.set(id, entry);
    entry.cleanup = def.render(body, handle);
    this.clamp(el);
    for (const fn of this.listeners) fn();
    return handle;
  }

  close(id: string): void {
    const w = this.open_.get(id);
    if (!w) return;
    this.open_.delete(id);
    if (typeof w.cleanup === 'function') w.cleanup();
    w.el.remove();
    for (const fn of this.listeners) fn();
  }

  closeAll(): void {
    for (const id of [...this.open_.keys()]) this.close(id);
  }

  private clamp(el: HTMLElement): void {
    const pw = this.parent.clientWidth;
    const ph = this.parent.clientHeight;
    const x = Math.max(0, Math.min(pw - Math.min(el.offsetWidth, pw), el.offsetLeft));
    const y = Math.max(0, Math.min(ph - 30, el.offsetTop));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  private makeDraggable(id: string, el: HTMLElement, bar: HTMLElement): void {
    bar.addEventListener('pointerdown', (ev) => {
      if ((ev.target as HTMLElement).tagName === 'BUTTON' || ev.button !== 0) return;
      const sx = ev.clientX - el.offsetLeft;
      const sy = ev.clientY - el.offsetTop;
      bar.setPointerCapture(ev.pointerId);
      const move = (e: PointerEvent): void => {
        el.style.left = `${e.clientX - sx}px`;
        el.style.top = `${e.clientY - sy}px`;
        this.clamp(el);
      };
      const up = (): void => {
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        this.positions.set(id, { x: el.offsetLeft, y: el.offsetTop });
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
    });
  }
}
