/**
 * UiCore: the application shell (menu bar, toolbar, canvas, windows, status bar) and
 * the pointer / keyboard input that drives the camera and the active tool.
 */
import type { RenderCore } from '../render/renderer';
import { Dialogs } from './dialogs';
import { clear, h } from './dom';
import { Hotkeys } from './hotkeys';
import { MenuBar } from './menubar';
import { StatusBar } from './statusbar';
import './styles.css';
import { Toolbar, type ToolbarHost } from './toolbar';
import { ToolManager, type PointerInfo } from './tools';
import { Tooltip } from './tooltip';
import { WindowManager } from './windows';

export type ToastKind = 'info' | 'good' | 'warn' | 'alert';

export interface ShellDeps {
  render: RenderCore;
  toolbarHost: Omit<ToolbarHost, 'tooltip' | 'bindHotkey'>;
  smoothZoom(): boolean;
  edgeScroll(): boolean;
}

export class UiCore {
  readonly root: HTMLElement;
  readonly main: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly menu: MenuBar;
  readonly toolbar: Toolbar;
  readonly windows: WindowManager;
  readonly status: StatusBar;
  readonly dialogs = new Dialogs();
  readonly tooltip = new Tooltip();
  readonly tools = new ToolManager();
  readonly hotkeys = new Hotkeys();
  private toasts: HTMLElement;
  private legend: HTMLElement | null = null;
  private pointer: PointerInfo = { tile: null, shift: false, ctrl: false, alt: false, clientX: 0, clientY: 0 };
  private pointerInside = false;
  private leftDown = false;
  private panning: { id: number; x: number; y: number; moved: number; button: number } | null = null;
  private wheelAcc = 0;

  constructor(
    root: HTMLElement,
    private readonly deps: ShellDeps,
  ) {
    this.root = root;
    clear(root);
    this.menu = new MenuBar(root);
    this.main = h('div', { class: 'iso-main' });
    this.canvas = h('canvas', { class: 'iso-canvas', tabindex: '0' }) as HTMLCanvasElement;
    this.main.append(this.canvas);
    root.append(this.main);
    this.toasts = h('div', { class: 'iso-toasts' });
    this.main.append(this.toasts);
    this.toolbar = new Toolbar(
      {
        ...deps.toolbarHost,
        tooltip: this.tooltip,
        bindHotkey: (code, fn, description) => this.hotkeys.bind(code, fn, { description }),
      },
      this.main,
    );
    this.windows = new WindowManager(this.main);
    this.status = new StatusBar(root, this.main, (tile) => deps.render.focusTile(tile));
    for (const [id, label, order] of [
      ['file', 'File', 10],
      ['options', 'Options', 20],
      ['disasters', 'Disasters', 30],
      ['windows', 'Windows', 40],
      ['speed', 'Speed', 50],
    ] as const) {
      this.menu.addMenu(id, label, order);
    }
    this.tools.attachLabelHost(document.body);
    this.tools.onChange((tool) => {
      this.toolbar.setActive(tool?.id ?? null);
      this.canvas.style.cursor = tool ? (tool.cursor ?? 'crosshair') : 'default';
      deps.render.highlight.clear();
    });
    this.hotkeys.attach(window);
    this.installPointer();
    deps.render.onFrame((dt) => this.frame(dt));
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.main);
    this.resize();
  }

  /** Injects slice-specific CSS once. */
  addStyles(id: string, css: string): void {
    if (document.getElementById(`iso-style-${id}`)) return;
    const el = document.createElement('style');
    el.id = `iso-style-${id}`;
    el.textContent = css;
    document.head.append(el);
  }

  /** Short message at the top of the map. */
  toast(text: string, kind: ToastKind = 'info', ms = 2600): void {
    const el = h('div', { class: `iso-toast ${kind}` }, text);
    this.toasts.append(el);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild?.remove();
    setTimeout(() => el.remove(), ms);
  }

  /** Shows (or hides with null) the overlay legend. */
  setLegend(title: string | null, entries: Array<{ label: string; color: string }> = []): void {
    this.legend?.remove();
    this.legend = null;
    if (title === null) return;
    const box = h('div', { class: 'iso-legend' }, h('div', { class: 'iso-legend-title' }, title));
    for (const e of entries) {
      box.append(h('div', { class: 'iso-legend-row' }, h('span', { class: 'iso-legend-swatch', style: `background:${e.color}` }), e.label));
    }
    this.main.append(box);
    this.legend = box;
  }

  /** True while a modal dialog is open. */
  get blocked(): boolean {
    return this.dialogs.count > 0;
  }

  private resize(): void {
    const w = this.main.clientWidth;
    const hgt = this.main.clientHeight;
    this.deps.render.resize(w, hgt, window.devicePixelRatio || 1);
  }

  /** The tile under the mouse, or null when the pointer is off the map (multiplayer cursors). */
  get hoverTile(): number | null {
    return this.pointerInside ? (this.pointer.tile?.i ?? null) : null;
  }

  private info(ev: PointerEvent | MouseEvent): PointerInfo {
    const r = this.canvas.getBoundingClientRect();
    const tile = this.deps.render.pick(ev.clientX - r.left, ev.clientY - r.top);
    this.pointer = { tile, shift: ev.shiftKey, ctrl: ev.ctrlKey || ev.metaKey, alt: ev.altKey, clientX: ev.clientX, clientY: ev.clientY };
    return this.pointer;
  }

  private installPointer(): void {
    const canvas = this.canvas;
    const camera = this.deps.render.camera;
    canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    canvas.addEventListener('pointerdown', (ev) => {
      canvas.focus();
      const tool = this.tools.active;
      if (ev.button === 0 && tool) {
        this.leftDown = true;
        canvas.setPointerCapture(ev.pointerId);
        tool.onDown?.(this.info(ev));
        return;
      }
      if (ev.button === 0 || ev.button === 1 || ev.button === 2) {
        this.panning = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, moved: 0, button: ev.button };
        canvas.setPointerCapture(ev.pointerId);
      }
    });
    canvas.addEventListener('pointermove', (ev) => {
      this.pointerInside = true;
      const pan = this.panning;
      if (pan && pan.id === ev.pointerId) {
        const dx = ev.clientX - pan.x;
        const dy = ev.clientY - pan.y;
        pan.moved += Math.abs(dx) + Math.abs(dy);
        pan.x = ev.clientX;
        pan.y = ev.clientY;
        if (pan.moved > 3) {
          camera.pan(dx, dy);
          canvas.style.cursor = 'grabbing';
        }
        return;
      }
      const tool = this.tools.active;
      const p = this.info(ev);
      if (!tool) {
        this.deps.render.highlight.setHover(p.tile ? p.tile.i : -1);
        return;
      }
      if (this.leftDown) tool.onDrag?.(p);
      else tool.onHover?.(p);
    });
    const release = (ev: PointerEvent): void => {
      const pan = this.panning;
      if (pan && pan.id === ev.pointerId) {
        this.panning = null;
        canvas.style.cursor = this.tools.active ? (this.tools.active.cursor ?? 'crosshair') : 'default';
        if (pan.button === 2 && pan.moved <= 3) this.cancel();
        return;
      }
      if (ev.button === 0 && this.leftDown) {
        this.leftDown = false;
        this.tools.active?.onUp?.(this.info(ev));
      }
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', (ev) => {
      this.panning = null;
      if (this.leftDown) {
        this.leftDown = false;
        this.tools.active?.onCancel?.();
      }
      void ev;
    });
    canvas.addEventListener('pointerleave', () => {
      this.pointerInside = false;
      if (!this.leftDown) {
        this.deps.render.highlight.setHover(-1);
        this.tools.setLabel(null);
      }
    });
    canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        if (this.deps.smoothZoom()) {
          camera.zoomBy(Math.exp(-ev.deltaY * 0.0015));
          return;
        }
        this.wheelAcc += ev.deltaY;
        if (Math.abs(this.wheelAcc) >= 50) {
          camera.zoomStep(this.wheelAcc < 0 ? 1 : -1);
          this.wheelAcc = 0;
        }
      },
      { passive: false },
    );
  }

  /** Esc / right click: abort the drag in progress, otherwise put the tool away. */
  cancel(): void {
    if (this.leftDown) {
      this.leftDown = false;
      this.tools.cancel();
      return;
    }
    if (this.tools.active) this.tools.set(null);
  }

  private frame(dt: number): void {
    if (this.blocked) return;
    const camera = this.deps.render.camera;
    const held = this.hotkeys.held;
    let dx = 0;
    let dy = 0;
    if (held.has('KeyA') || held.has('ArrowLeft')) dx += 1;
    if (held.has('KeyD') || held.has('ArrowRight')) dx -= 1;
    if (held.has('KeyW') || held.has('ArrowUp')) dy += 1;
    if (held.has('KeyS') || held.has('ArrowDown')) dy -= 1;
    if (this.deps.edgeScroll() && this.pointerInside && !this.panning) {
      const r = this.canvas.getBoundingClientRect();
      const m = 14;
      if (this.pointer.clientX - r.left < m) dx += 1;
      if (r.right - this.pointer.clientX < m) dx -= 1;
      if (this.pointer.clientY - r.top < m) dy += 1;
      if (r.bottom - this.pointer.clientY < m) dy -= 1;
    }
    if (dx !== 0 || dy !== 0) camera.pan(dx * 700 * dt, dy * 700 * dt);
    if (this.leftDown && this.tools.active?.onHold) {
      const r = this.canvas.getBoundingClientRect();
      const tile = this.deps.render.pick(this.pointer.clientX - r.left, this.pointer.clientY - r.top);
      this.pointer = { ...this.pointer, tile };
      this.tools.active.onHold(this.pointer, dt);
    }
  }
}
