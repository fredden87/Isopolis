/**
 * ClientCore: the object every slice receives in registerClient(client). It composes
 * the simulation connection, the world mirror, the renderer, the UI shell, audio,
 * settings and save slots, and installs the features core/ owns itself: file menu,
 * options, speed menu, camera keys, the overlay picker, the ticker and autosave.
 */
import { AudioCore } from '../audio/audio';
import type { CommandDef, CommandResult } from '../bus/commands';
import { saveFromJson, saveToJson } from '../persistence/codec';
import type { SaveData } from '../persistence/save';
import { AUTOSAVE_SLOT, SaveSlots } from '../persistence/slots';
import { RenderCore } from '../render/renderer';
import { CoreCommands, CoreEvents, CoreModels } from '../sim/contracts';
import { MONTH_NAMES, SPEEDS, TICKS_PER_MONTH } from '../tick/clock';
import { h, int, money } from '../ui/dom';
import { UiCore } from '../ui/shell';
import { brushTool, dragTool, pointTool, structureTool, type BrushToolOptions, type DragToolOptions, type StructureToolOptions, type ToolHost } from '../ui/toolKit';
import type { PointerInfo, Tool } from '../ui/tools';
import type { SessionPort } from '../net/session';
import type { SimConnection } from '../worker/protocol';
import type { ClientWorld } from './clientWorld';
import { Settings, type Models, type Quality } from './settings';
import { SimClient } from './simClient';

export interface RunOptions {
  /** Sound played on success (default none). */
  sound?: string;
  /** Do not toast the error message on failure. */
  silent?: boolean;
}

export interface ClientBootOptions {
  /** Skip the New City dialog on start (tests, `?autostart`). */
  skipIntro?: boolean;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** The session to play in; default a loopback session (single player) that is not paced. */
  session?: SessionPort;
}

const ICONS = {
  views: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  none: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  layer: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
  under: '<path d="M3 8h18"/><path d="M6 13h12v6H6z"/><path d="M12 8v5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  rotL: '<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v5h5"/>',
  rotR: '<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M20 4v5h-5"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M8 11h6"/>',
  center: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
};

export class ClientCore {
  readonly sim: SimClient;
  readonly world: ClientWorld;
  readonly render: RenderCore;
  readonly ui: UiCore;
  readonly audio = new AudioCore();
  readonly settings: Settings;
  readonly saves = new SaveSlots();
  readonly boot: { skipIntro: boolean };
  /** Slot the city was last saved to or loaded from (File > Save reuses it). */
  currentSlot: string | null = null;
  private lastSpeed = 2;
  private readonly toolHost: ToolHost;

  constructor(conn: SimConnection, root: HTMLElement, opts: ClientBootOptions = {}) {
    this.boot = { skipIntro: opts.skipIntro ?? false };
    this.settings = new Settings(opts.storage === undefined ? safeStorage() : opts.storage);
    this.sim = new SimClient(conn, { session: opts.session });
    this.world = this.sim.world;
    this.render = new RenderCore(this.world);
    this.ui = new UiCore(root, {
      render: this.render,
      toolbarHost: { defOf: (key) => this.world.defs.get(key), lockOf: (key) => this.lockOf(key) },
      smoothZoom: () => this.settings.get('smoothZoom'),
      edgeScroll: () => this.settings.get('edgeScroll'),
    });
    this.toolHost = {
      world: this.world,
      funds: () => (this.sim.state.founded ? this.sim.state.funds : Infinity),
      lockOf: (key) => this.lockOf(key),
      highlight: this.render.highlight,
      setLabel: (text, ok, x, y) => this.ui.tools.setLabel(text, ok, x, y),
      run: (def, payload, o) => this.run(def, payload, o),
      placeStructure: (key, x, y) => void this.run(CoreCommands.PlaceStructure, { key, x, y }, { sound: 'place' }),
    };
    this.installCore();
  }

  // ------------------------------------------------------------------ commands

  /** Executes a command with feedback: an error toast and sound on failure, an optional sound on success. */
  async run<P, R>(def: CommandDef<P, R>, payload: P, opts: RunOptions = {}): Promise<CommandResult<R>> {
    const result = await this.sim.exec(def, payload);
    if (!result.ok) {
      if (!opts.silent) {
        this.ui.toast(result.error, 'warn');
        this.audio.play('error');
      }
    } else if (opts.sound) this.audio.play(opts.sound);
    return result;
  }

  /** Why a structure cannot be built right now (unlock year, missing prerequisite), or null. */
  lockOf(defKey: string): string | null {
    return this.sim.models.get(CoreModels.Locks)?.[defKey] ?? null;
  }

  // ------------------------------------------------------------------ tool kit

  /** Tool that stamps a structure by def key (ghost, cost, validity preview). */
  structureTool(defKey: string, opts?: StructureToolOptions): Tool {
    return structureTool(this.toolHost, defKey, opts);
  }
  /** Click-drag tool (line, L-shaped path or rectangle) with a live cost preview. */
  dragTool(opts: DragToolOptions): Tool {
    return dragTool(this.toolHost, opts);
  }
  /** Press-and-hold brush tool. */
  brushTool(opts: BrushToolOptions): Tool {
    return brushTool(this.toolHost, opts);
  }
  /** Single-click tool. */
  pointTool(opts: { id: string; commit(p: PointerInfo): void; cursor?: string; label?: string }): Tool {
    return pointTool(this.toolHost, opts);
  }

  /**
   * Registers a toolbar button that stamps a structure. Cost, description and lock
   * state come from the def. This is all a slice needs for a simple building.
   */
  addStructureTool(group: string, defKey: string, opts: { icon?: string; hotkey?: string; order?: number; label?: string } = {}): void {
    const def = this.world.defs.need(defKey);
    const tool = this.structureTool(defKey);
    this.ui.toolbar.addTool({
      id: defKey,
      group,
      label: opts.label ?? def.name,
      icon: opts.icon,
      hotkey: opts.hotkey,
      order: opts.order,
      structure: defKey,
      select: () => this.ui.tools.set(tool),
    });
  }

  // ------------------------------------------------------------------ time

  setSpeed(speed: number): void {
    if (speed > 0) this.lastSpeed = speed;
    // In multiplayer the room may not let this player change the speed: the refusal is shown.
    void this.run(CoreCommands.SetSpeed, { speed });
  }
  togglePause(): void {
    this.setSpeed(this.sim.state.speed === 0 ? this.lastSpeed : 0);
  }
  /** `Mar 2004` */
  dateLabel(): string {
    return `${MONTH_NAMES[this.sim.state.month]} ${this.sim.state.year}`;
  }

  // ------------------------------------------------------------------ saves

  async saveTo(slot: string, quiet = false): Promise<boolean> {
    const result = await this.sim.exec(CoreCommands.Save, undefined);
    if (!result.ok) {
      this.ui.toast(result.error, 'alert');
      return false;
    }
    try {
      await this.saves.write(slot, result.data);
      if (slot !== AUTOSAVE_SLOT) this.currentSlot = slot;
      if (!quiet) this.ui.toast(`Saved "${slot}"`, 'good');
      return true;
    } catch (err) {
      this.ui.toast(`Could not save: ${err instanceof Error ? err.message : 'storage error'}`, 'alert');
      return false;
    }
  }

  async loadSave(save: unknown, slot: string | null): Promise<boolean> {
    const result = await this.sim.exec(CoreCommands.Load, save as SaveData);
    if (!result.ok) {
      this.ui.toast(`Could not load: ${result.error}`, 'alert');
      this.audio.play('error');
      return false;
    }
    this.currentSlot = slot === AUTOSAVE_SLOT ? null : slot;
    this.ui.status.clearLog();
    this.ui.toast('City loaded', 'good');
    return true;
  }

  async loadFrom(slot: string): Promise<boolean> {
    try {
      const save = await this.saves.read(slot);
      if (!save) {
        this.ui.toast(`No save named "${slot}"`, 'warn');
        return false;
      }
      return await this.loadSave(save, slot);
    } catch (err) {
      this.ui.toast(`Could not load: ${err instanceof Error ? err.message : 'storage error'}`, 'alert');
      return false;
    }
  }

  /** Current city as JSON text (File > Export, tests). */
  async exportJson(): Promise<string | null> {
    const result = await this.sim.exec(CoreCommands.Save, undefined);
    if (!result.ok) return null;
    result.data.meta.savedAt = Date.now();
    return saveToJson(result.data);
  }

  async importJson(text: string): Promise<boolean> {
    let parsed: unknown;
    try {
      parsed = saveFromJson(text);
    } catch {
      this.ui.toast('That file is not a valid Isopolis save', 'alert');
      this.audio.play('error');
      return false;
    }
    return this.loadSave(parsed, null);
  }

  // ------------------------------------------------------------------ core features

  private installCore(): void {
    const { ui, render, settings, sim } = this;

    // Settings -> renderer / audio.
    const applyQuality = (): void => {
      render.setQuality(settings.get('quality'));
      render.setBloom(settings.get('bloom'));
      render.setAo(settings.get('ao'));
      render.setOutlines(settings.get('outlines'));
      render.setTiltShift(settings.get('tiltShift'));
      render.setLut(settings.get('lut'));
      render.setDetailTexture(settings.get('detailTexture'));
      render.setSmoothBevels(settings.get('smoothBevels'));
      render.setDayNight(settings.get('dayNight'));
      render.assets.setMode(settings.get('models') === 'classic' ? 'classic' : 'crafted');
      this.audio.enabled = settings.get('sound');
    };
    applyQuality();
    for (const key of ['quality', 'models', 'bloom', 'ao', 'outlines', 'tiltShift', 'lut', 'detailTexture', 'smoothBevels', 'dayNight', 'sound']) settings.on(key, applyQuality);

    // Simulation state -> renderer pacing.
    sim.onState((s) => {
      const tps = SPEEDS[s.speed]?.ticksPerSecond ?? 0;
      render.simRate = !s.founded ? 0 : tps === Infinity ? 4 : tps / TICKS_PER_MONTH;
    });
    sim.models.on(CoreModels.Locks, () => ui.toolbar.refresh());

    // Ticker.
    sim.events.on(CoreEvents.Notice, (notice) => {
      ui.status.push(notice, this.dateLabel());
      if (notice.kind === 'alert') this.audio.play('alarm');
      else if (notice.kind === 'good') this.audio.play('notify');
    });
    sim.onSnapshot((reason) => {
      // A resync (multiplayer) replaces the city with the same city: keep the log and the tool.
      if (reason !== 'init' && reason !== 'sync') {
        ui.status.clearLog();
        ui.tools.set(null);
      }
      // A new city has no save slot yet: saving it must ask for a name instead of
      // overwriting the slot of the city that was open before.
      if (reason === 'new') this.currentSlot = null;
    });

    // Autosave every in-game year.
    sim.events.on(CoreEvents.YearStarted, () => {
      // A guest's city is the host's: it must not replace the player's own autosave.
      if (settings.get('autosave') && sim.state.founded && sim.session.autosave !== false) void this.saveTo(AUTOSAVE_SLOT, true);
    });

    this.installFileMenu();
    this.installOptionsMenu();

    // Speed menu.
    SPEEDS.forEach((s) => {
      ui.menu.add('speed', {
        id: `speed-${s.id}`,
        label: s.name,
        order: s.id,
        hint: s.id === 0 ? 'Space' : String(s.id),
        checked: () => sim.state.speed === s.id,
        action: () => this.setSpeed(s.id),
      });
    });

    // Windows menu mirrors the registered windows.
    ui.windows.onChange(() => {
      for (const w of ui.windows.list()) {
        if (w.menu === false) continue;
        ui.menu.add('windows', {
          id: w.id,
          label: w.title,
          order: w.order,
          checked: () => ui.windows.isOpen(w.id),
          action: () => ui.windows.toggle(w.id),
        });
      }
    });

    // Hotkeys.
    const keys = ui.hotkeys;
    keys.bind('KeyQ', () => render.camera.rotate(-1), { description: 'Rotate left' });
    keys.bind('KeyE', () => render.camera.rotate(1), { description: 'Rotate right' });
    keys.bind('Equal', () => render.camera.zoomStep(1), { description: 'Zoom in' });
    keys.bind('NumpadAdd', () => render.camera.zoomStep(1), { description: 'Zoom in' });
    keys.bind('Minus', () => render.camera.zoomStep(-1), { description: 'Zoom out' });
    keys.bind('NumpadSubtract', () => render.camera.zoomStep(-1), { description: 'Zoom out' });
    keys.bind('Space', () => this.togglePause(), { description: 'Pause / resume' });
    for (let k = 1; k <= 4; k++) keys.bind(`Digit${k}`, () => this.setSpeed(k), { description: `Speed: ${SPEEDS[k]?.name}` });
    keys.bind('Escape', () => ui.cancel(), { description: 'Cancel' });
    keys.bind('KeyU', () => render.setUnderground(!render.underground), { description: 'Underground view' });
    keys.bind(
      'KeyZ',
      () => {
        void this.run(CoreCommands.Undo, undefined).then((r) => {
          if (r.ok) this.ui.toast(`Undone${r.data.refund > 0 ? ` (refunded ${money(r.data.refund)})` : ''}`, 'info');
        });
      },
      { ctrl: true, description: 'Undo the last placement' },
    );
    keys.bind('KeyS', () => this.quickSave(), { ctrl: true, description: 'Save' });

    // View controls in the toolbar.
    ui.toolbar.addGroup({ id: 'views', label: 'Data views', icon: ICONS.views, order: 900 }, () => [
      {
        id: 'view.none',
        group: 'views',
        label: 'Normal view',
        icon: ICONS.none,
        kind: 'action' as const,
        isActive: () => render.overlays.active === null && !render.underground,
        select: () => {
          render.overlays.set(null);
          render.setUnderground(false);
        },
      },
      {
        id: 'view.underground',
        group: 'views',
        label: 'Underground',
        icon: ICONS.under,
        hotkey: 'KeyU',
        kind: 'action' as const,
        isActive: () => render.underground,
        select: () => render.setUnderground(!render.underground),
      },
      ...render.overlays.list().map((o) => ({
        id: `view.${o.id}`,
        group: 'views',
        label: o.label,
        icon: ICONS.layer,
        kind: 'action' as const,
        isActive: () => render.overlays.active?.id === o.id,
        select: () => render.overlays.toggle(o.id),
      })),
    ]);
    ui.toolbar.addGroup({ id: 'camera', label: 'Camera', icon: ICONS.camera, order: 910 });
    const cam = render.camera;
    const camTools: Array<[string, string, string, () => void, string]> = [
      ['camera.rotl', 'Rotate left', ICONS.rotL, () => cam.rotate(-1), 'Q'],
      ['camera.rotr', 'Rotate right', ICONS.rotR, () => cam.rotate(1), 'E'],
      ['camera.zin', 'Zoom in', ICONS.zoomIn, () => cam.zoomStep(1), '+'],
      ['camera.zout', 'Zoom out', ICONS.zoomOut, () => cam.zoomStep(-1), '-'],
      ['camera.center', 'Centre on the city', ICONS.center, () => cam.focus(this.world.size / 2, this.world.size / 2), ''],
    ];
    camTools.forEach(([id, label, icon, fn, key], k) => {
      ui.toolbar.addTool({ id, group: 'camera', label, icon, order: k, kind: 'action', cost: key, select: fn });
    });

    // Overlay legend.
    render.overlays.onChange((def) => ui.setLegend(def ? def.label : null, def?.legend ?? []));
    render.onUnderground((on) => {
      if (on && !render.overlays.active) ui.setLegend('Underground', []);
      else if (!on && !render.overlays.active) ui.setLegend(null);
    });
  }

  private quickSave(): void {
    if (this.currentSlot) void this.saveTo(this.currentSlot);
    else void this.saveAs();
  }

  private async saveAs(): Promise<void> {
    const name = await this.ui.dialogs.prompt('Save city as', 'Save name', this.currentSlot ?? this.sim.state.name);
    if (name) await this.saveTo(name);
  }

  private async openLoadDialog(): Promise<void> {
    let slots: Awaited<ReturnType<SaveSlots['list']>> = [];
    try {
      slots = await this.saves.list();
    } catch (err) {
      this.ui.toast(err instanceof Error ? err.message : 'Saves are unavailable', 'alert');
      return;
    }
    const list = h('div', { dataset: { role: 'save-list' } });
    const dialog = this.ui.dialogs.modal({ title: 'Load city', body: list, width: 460, buttons: [{ label: 'Close' }] });
    const fill = (): void => {
      list.replaceChildren();
      if (slots.length === 0) list.append(h('p', { class: 'iso-muted' }, 'No saved cities yet. Use File > Save to create one.'));
      for (const s of slots) {
        list.append(
          h(
            'div',
            { class: 'iso-row', dataset: { slot: s.slot } },
            h(
              'div',
              { class: 'grow' },
              h('b', null, s.slot),
              h(
                'div',
                { class: 'iso-muted' },
                `${s.meta.name} · ${MONTH_NAMES[s.meta.month]} ${s.meta.year} · pop ${int(s.meta.population)} · ${money(s.meta.funds)} · ${s.meta.size}×${s.meta.size}`,
              ),
            ),
            h(
              'button',
              {
                class: 'iso-btn primary small',
                onclick: () => {
                  dialog.close();
                  void this.loadFrom(s.slot);
                },
              },
              'Load',
            ),
            h(
              'button',
              {
                class: 'iso-btn danger small',
                onclick: () => {
                  void this.saves.remove(s.slot).then(() => {
                    slots = slots.filter((x) => x.slot !== s.slot);
                    fill();
                  });
                },
              },
              'Delete',
            ),
          ),
        );
      }
    };
    fill();
  }

  private installFileMenu(): void {
    const menu = this.ui.menu;
    menu.add('file', { id: 'load', label: 'Load…', order: 20, action: () => void this.openLoadDialog() });
    menu.add('file', { id: 'save', label: 'Save', order: 30, hint: 'Ctrl+S', action: () => this.quickSave() });
    menu.add('file', { id: 'saveAs', label: 'Save As…', order: 40, action: () => void this.saveAs() });
    menu.add('file', {
      id: 'export',
      label: 'Export to file…',
      order: 50,
      separator: true,
      action: () => {
        void this.exportJson().then((text) => {
          if (!text) return;
          const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
          const a = h('a', { href: url, download: `${this.sim.state.name.replace(/[^\w-]+/g, '_') || 'city'}.isopolis.json` });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        });
      },
    });
    menu.add('file', {
      id: 'import',
      label: 'Import from file…',
      order: 60,
      action: () => {
        const input = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' }) as HTMLInputElement;
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          input.remove();
          if (file) void file.text().then((text) => this.importJson(text));
        });
        document.body.append(input);
        input.click();
      },
    });
  }

  private installOptionsMenu(): void {
    const { ui, settings } = this;
    const toggle = (id: string, label: string, order: number, separator = false): void => {
      ui.menu.add('options', { id, label, order, separator, checked: () => Boolean(settings.get<boolean>(id)), action: () => settings.toggle(id) });
    };
    toggle('autoBudget', 'Auto-budget (skip the January review)', 10);
    toggle('autosave', 'Autosave every year', 20);
    toggle('sound', 'Sound effects', 30);
    (['low', 'medium', 'high'] as Quality[]).forEach((q, k) => {
      ui.menu.add('options', {
        id: `quality-${q}`,
        label: `Graphics: ${q[0]!.toUpperCase()}${q.slice(1)}`,
        order: 40 + k,
        separator: k === 0,
        checked: () => settings.get('quality') === q,
        action: () => settings.set('quality', q),
      });
    });
    (['crafted', 'classic'] as Models[]).forEach((m, k) => {
      ui.menu.add('options', {
        id: `models-${m}`,
        label: m === 'crafted' ? 'Models: Crafted' : 'Models: Classic',
        order: 45 + k,
        separator: k === 0,
        checked: () => settings.get('models') === m,
        action: () => settings.set('models', m),
      });
    });
    toggle('dayNight', 'Day / night cycle', 50, true);
    toggle('bloom', 'Bloom on night lights', 51);
    toggle('ao', 'Ambient occlusion', 52);
    toggle('outlines', 'Building outlines', 53);
    toggle('tiltShift', 'Tilt-shift blur (experimental)', 54);
    toggle('lut', 'Film colour grade (experimental)', 55);
    toggle('detailTexture', 'Detail texture on crafted models (experimental)', 56);
    toggle('smoothBevels', 'Smooth bevelled edges (experimental)', 57);
    toggle('portraits', 'Building portraits (experimental)', 58);
    toggle('smoothZoom', 'Smooth zoom', 60, true);
    toggle('edgeScroll', 'Edge scrolling', 61);
  }
}

function safeStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
