/**
 * SimCore: the object every slice receives in registerSim(sim). It composes the
 * grid, clock, RNG, buses, scheduler, structures, treasury, read models, inspection
 * and persistence. It contains no feature logic.
 */
import { CommandBus, fail, NO_ACTOR, ok, type CommandDef, type CommandResult, type LoggedCommand } from '../bus/commands';
import { EventBus } from '../bus/events';
import { QueryRegistry } from '../bus/queries';
import { Grid, MAP_SIZES, WATER_FRESH, WATER_NONE, WATER_SALT } from '../grid/grid';
import type { Layer } from '../grid/layers';
import {
  S_ABANDONED,
  S_BURNING,
  S_CONSTRUCTING,
  S_DISABLED,
  S_NO_ACCESS,
  S_NO_POWER,
  S_NO_WATER,
} from '../grid/structures';
import { SURFACE_RUBBLE } from '../grid/surface';
import { deserialize, migrateSave, PersistenceRegistry, serialize, validateSave, type SaveData } from '../persistence/save';
import { Clock, MONTH_NAMES } from '../tick/clock';
import { Rng } from '../tick/rng';
import { Scheduler } from '../tick/scheduler';
import {
  CoreCommands,
  CoreEvents,
  CoreModels,
  DIFFICULTIES,
  type InspectResult,
  type NewGameOptions,
  type Notice,
} from './contracts';
import { Hasher } from './hash';
import { InspectRegistry } from './inspect';
import { ReadModels } from './readModels';
import { StructureStore } from './structureStore';
import { formatInt } from './detMath';
import { Treasury } from './treasury';

export interface City {
  name: string;
  founded: boolean;
  difficulty: number;
  seed: number;
}

interface UndoRecord {
  /** Player who ran the command (session roster id). */
  actor: number;
  month: number;
  cells: Array<{ layer: Layer; i: number; old: number; final: number }>;
  structures: number[];
  refund: number;
}

/** See SimCore.saveVolatile. Plain data. */
export interface VolatileState {
  undo: Array<{ actor: number; month: number; refund: number; structures: number[]; cells: Array<[string, number, number, number]> }>;
  notices: Array<[string, number]>;
}

export const DEFAULT_NEW_GAME: NewGameOptions = {
  size: 128,
  seed: 1,
  name: 'Isopolis',
  startYear: 2000,
  difficulty: 1,
  terrain: {},
};

export class SimCore {
  readonly world = new Grid();
  readonly clock = new Clock();
  readonly rng = new Rng(1);
  readonly events = new EventBus();
  readonly commands = new CommandBus();
  readonly queries = new QueryRegistry();
  readonly systems = new Scheduler();
  readonly treasury = new Treasury();
  readonly models = new ReadModels();
  readonly inspect = new InspectRegistry();
  readonly persistence = new PersistenceRegistry();
  readonly structures: StructureStore;
  city: City = { name: 'Isopolis', founded: false, difficulty: 1, seed: 1 };
  /** Player commands since the last new game / load, when `recordCommands` is on. */
  commandLog: LoggedCommand[] = [];
  recordCommands = false;
  /**
   * Names of the players of a multiplayer session, by player id (`core.setPlayer`). Part of the
   * state, so a notice that names a player reads the same in every simulation. Empty in single
   * player, where notices never name anyone.
   */
  readonly players = new Map<number, string>();
  /** Returns the current population for save metadata; the population slice sets it. */
  populationProbe: () => number = () => 0;

  /** The last undoable command of each player (docs/MULTIPLAYER_PLAN.md step 1.8). */
  private undoRecords = new Map<number, UndoRecord>();
  private fundsBefore = 0;
  /** Funds when the current player command started, and what each player spent this month. */
  private spendStart = 0;
  private spentThisMonth = new Map<number, number>();
  private spendingMonth = -1;
  private noticeLast = new Map<string, number>();
  private locksVersionSeen = -1;

  constructor() {
    this.structures = new StructureStore(this.world, this.events, () => this.clock.tick);
    this.installCommandHooks();
    this.installCoreCommands();
    this.installCoreInspector();
  }

  // ---------------------------------------------------------------- lifecycle

  /** Starts a fresh, unfounded city: resets everything and asks the terrain slice for a map. */
  newGame(partial: Partial<NewGameOptions> = {}): void {
    const opts: NewGameOptions = { ...DEFAULT_NEW_GAME, ...partial, terrain: { ...(partial.terrain ?? {}) } };
    if (!(MAP_SIZES as readonly number[]).includes(opts.size)) opts.size = DEFAULT_NEW_GAME.size;
    const diff = DIFFICULTIES[opts.difficulty] ?? DIFFICULTIES[1];
    this.world.reset(opts.size, 0);
    this.structures.clear();
    this.clock.tick = 0;
    this.clock.startYear = opts.startYear;
    this.rng.seed(opts.seed);
    this.treasury.reset(diff.funds);
    this.treasury.free = true;
    this.city = { name: opts.name, founded: false, difficulty: diff.id, seed: opts.seed };
    this.undoRecords.clear();
    this.spentThisMonth.clear();
    this.commandLog = [];
    this.noticeLast.clear();
    this.structures.clearLocks();
    this.events.emit(CoreEvents.Reset, undefined);
    this.events.emit(CoreEvents.NewGame, opts);
    this.events.emit(CoreEvents.Rebuild, { reason: 'new' });
    this.publishLocks(true);
  }

  /** Founds the city: money starts to matter and the clock can run. */
  found(): void {
    if (this.city.founded) return;
    this.city.founded = true;
    this.treasury.free = false;
    this.events.emit(CoreEvents.Founded, { year: this.clock.year });
    this.publishLocks(true);
  }

  /** Advances the simulation by one fixed tick. No-op until the city is founded. */
  tick(): void {
    if (!this.city.founded) return;
    const clock = this.clock;
    clock.tick++;
    if (clock.isMonthStart) {
      if (this.players.size > 0) this.recordSpending(NO_ACTOR, 0);
      this.events.emit(CoreEvents.MonthStarted, { year: clock.year, month: clock.month, index: clock.monthIndex });
      if (clock.isYearStart) {
        this.events.emit(CoreEvents.YearStarted, { year: clock.year });
        this.publishLocks(true);
      }
    }
    this.systems.run(clock.tick);
    if (this.structures.locksVersion !== this.locksVersionSeen) this.publishLocks(false);
  }

  /** Runs n ticks (tests, soak). */
  run(ticks: number): void {
    for (let k = 0; k < ticks; k++) this.tick();
  }

  // ---------------------------------------------------------------- messages

  /**
   * Publishes a message for the ticker and the newspaper. Notices that share a tag
   * are suppressed while the tag's cooldown (default 12 months) is running.
   */
  notify(notice: Notice): boolean {
    // Multiplayer: name the player whose command caused it (deterministic: it travels with the command).
    if (notice.by === undefined) {
      const by = this.actorName();
      if (by) notice = { ...notice, by };
    }
    if (notice.tag) {
      const last = this.noticeLast.get(notice.tag);
      const now = this.clock.monthIndex;
      if (last !== undefined && now - last < (notice.cooldown ?? 12)) return false;
      this.noticeLast.set(notice.tag, now);
    }
    this.events.emit(CoreEvents.Notice, notice);
    return true;
  }

  // ---------------------------------------------------------------- structures / locks

  /** Why a def cannot be built now (unlock year or a slice lock), or null. */
  lockReason(key: string): string | null {
    const def = this.structures.defs.get(key);
    if (!def) return 'Unknown structure';
    if (def.unlockYear !== undefined && this.clock.year < def.unlockYear) return `Available in ${def.unlockYear}`;
    return this.structures.lockOf(key);
  }

  private publishLocks(force: boolean): void {
    if (!force && this.structures.locksVersion === this.locksVersionSeen) return;
    this.locksVersionSeen = this.structures.locksVersion;
    const locks: Record<string, string> = {};
    for (const def of this.structures.defs.all()) {
      const r = this.lockReason(def.key);
      if (r) locks[def.key] = r;
    }
    this.models.set(CoreModels.Locks, locks);
  }

  /** Clears a non-structure surface tile (bulldozer, fire, disasters) and tells the owning slice. */
  clearSurface(i: number, reason: 'bulldoze' | 'fire' | 'disaster' | 'decay', rubble = reason !== 'bulldoze'): void {
    const kind = this.world.surface.data[i] ?? 0;
    if (kind <= 1) return;
    this.world.surface.set(i, rubble && kind !== SURFACE_RUBBLE ? SURFACE_RUBBLE : 0);
    if (kind !== SURFACE_RUBBLE) this.events.emit(CoreEvents.TileCleared, { i, kind, reason });
  }

  // ---------------------------------------------------------------- persistence / hash

  save(): SaveData {
    return serialize(this, this.populationProbe());
  }

  /**
   * Replaces the whole simulation state with a save. Throws when the save is unusable, in
   * which case the running city is left exactly as it was: the file is validated before
   * anything is touched, and a failure while restoring rolls back to a backup.
   */
  load(input: unknown): void {
    const save = migrateSave(input);
    validateSave(this, save);
    const backup = this.save();
    try {
      this.applySave(save);
    } catch (err) {
      this.applySave(backup);
      throw err;
    }
  }

  private applySave(save: SaveData): void {
    this.world.reset(save.core.size, save.core.seaLevel);
    this.structures.clear();
    this.undoRecords.clear();
    this.spentThisMonth.clear();
    this.commandLog = [];
    this.noticeLast.clear();
    this.structures.clearLocks();
    this.events.emit(CoreEvents.Reset, undefined);
    deserialize(this, save);
    // An unfounded save is still in terrain-edit mode, where nothing costs money.
    this.treasury.free = !this.city.founded;
    this.events.emit(CoreEvents.Rebuild, { reason: 'load' });
    this.publishLocks(true);
  }

  /** Deterministic hash of the complete persistent state. */
  hash(): string {
    const h = new Hasher();
    h.num(this.world.size).num(this.world.seaLevel).num(this.clock.tick).num(this.clock.startYear);
    h.json(this.rng.state).json(this.city).json(this.treasury.save());
    for (const layer of [...this.world.layers.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (layer.spec.persist === false) continue;
      h.str(layer.id).bytes(layer.data);
    }
    h.json(this.structures.save());
    // Only multiplayer cities have players, so single-player hashes are unchanged.
    if (this.players.size > 0) h.str('players').json([...this.players.entries()].sort((a, b) => a[0] - b[0]));
    for (const s of [...this.persistence.all()].sort((a, b) => (a.key < b.key ? -1 : 1))) {
      h.str(s.key).json(s.save());
    }
    return h.digest();
  }

  /**
   * State that is not in save files but shapes the future: the undo record of each player and
   * the notice cooldowns. A player who joins a running game gets it with the snapshot, so their
   * simulation continues exactly like the host's (docs/MULTIPLAYER_PLAN.md step 3.3).
   */
  saveVolatile(): VolatileState {
    const undo: VolatileState['undo'] = [];
    for (const rec of [...this.undoRecords.values()].sort((a, b) => a.actor - b.actor)) {
      undo.push({
        actor: rec.actor,
        month: rec.month,
        refund: rec.refund,
        structures: [...rec.structures],
        cells: rec.cells.map((c) => [c.layer.id, c.i, c.old, c.final] as [string, number, number, number]),
      });
    }
    return { undo, notices: [...this.noticeLast.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)) };
  }

  /** Restores what saveVolatile returned (after a load of the matching save). */
  loadVolatile(v: VolatileState): void {
    this.undoRecords.clear();
    for (const rec of v.undo ?? []) {
      const cells: UndoRecord['cells'] = [];
      for (const [id, i, old, final] of rec.cells) {
        if (this.world.hasLayer(id)) cells.push({ layer: this.world.layer(id), i, old, final });
      }
      this.undoRecords.set(rec.actor, { actor: rec.actor, month: rec.month, refund: rec.refund, structures: [...rec.structures], cells });
    }
    this.noticeLast.clear();
    for (const [tag, month] of v.notices ?? []) this.noticeLast.set(tag, month);
  }

  /**
   * The parts of `hash()` one by one (core header, each persisted layer, structures, each slice
   * serializer), to find which part differs when two simulations diverge.
   */
  hashBySlice(): Record<string, string> {
    const out: Record<string, string> = {};
    out['core'] = new Hasher()
      .num(this.world.size)
      .num(this.world.seaLevel)
      .num(this.clock.tick)
      .num(this.clock.startYear)
      .json(this.rng.state)
      .json(this.city)
      .json(this.treasury.save())
      .digest();
    for (const layer of this.world.layers.values()) {
      if (layer.spec.persist === false) continue;
      out[`layer:${layer.id}`] = new Hasher().bytes(layer.data).digest();
    }
    out['structures'] = new Hasher().json(this.structures.save()).digest();
    if (this.players.size > 0) out['players'] = new Hasher().json([...this.players.entries()].sort((a, b) => a[0] - b[0])).digest();
    for (const s of this.persistence.all()) out[`slice:${s.key}`] = new Hasher().json(s.save()).digest();
    return out;
  }

  // ---------------------------------------------------------------- internals

  private installCommandHooks(): void {
    this.commands.hooks = {
      guard: (def) => (def.when === 'founded' && !this.city.founded ? 'Found the city first' : null),
      before: (def, source) => {
        if (source === 'player') this.spendStart = this.treasury.funds;
        if (source !== 'player' || !def.undoable) return;
        this.world.journal = [];
        this.structures.journal = [];
        this.fundsBefore = this.treasury.funds;
      },
      after: (def, source, result, actor) => {
        // Lock changes made by a command reach the toolbar even while the clock is paused.
        if (this.structures.locksVersion !== this.locksVersionSeen) this.publishLocks(false);
        if (source !== 'player') return;
        if (result.ok && this.players.size > 0) this.recordSpending(actor, this.spendStart - this.treasury.funds);
        if (def.undoable) this.closeJournal(result.ok, actor);
        else if (result.ok && def.net !== 'local' && def.name !== CoreCommands.SetSpeed.name && def.name !== CoreCommands.SetPlayer.name) {
          // Another change by the same player ends their chance to undo; other players keep theirs.
          this.undoRecords.delete(actor);
        }
      },
    };
  }

  /** Adds to a player's spending this month and publishes the read model (multiplayer only). */
  private recordSpending(actor: number, amount: number): void {
    const month = this.clock.monthIndex;
    if (month !== this.spendingMonth) {
      this.spendingMonth = month;
      this.spentThisMonth.clear();
    }
    if (amount !== 0 && actor >= 0) this.spentThisMonth.set(actor, (this.spentThisMonth.get(actor) ?? 0) + amount);
    const players = [...this.players.entries()]
      .map(([id, name]) => ({ id, name, spent: this.spentThisMonth.get(id) ?? 0 }))
      .sort((a, b) => a.id - b.id);
    this.models.set(CoreModels.Spending, { year: this.clock.year, month: this.clock.month, players });
  }

  /** Name of the player behind the command being executed, or null (single player, simulation). */
  actorName(): string | null {
    const a = this.commands.actor;
    return a >= 0 ? (this.players.get(a) ?? null) : null;
  }

  /** Called by the worker host for player commands, so they can be logged for replays. */
  logCommand(name: string, payload: unknown, actor = 0): void {
    if (this.recordCommands) this.commandLog.push({ tick: this.clock.tick, actor, name, payload });
  }

  private closeJournal(success: boolean, actor: number): void {
    const cells = this.world.journal ?? [];
    const structures = this.structures.journal ?? [];
    this.world.journal = null;
    this.structures.journal = null;
    if (!success || (cells.length === 0 && structures.length === 0)) return;
    // Keep the earliest old value per cell and remember the value the command left behind.
    const seen = new Map<Layer, Set<number>>();
    const out: UndoRecord['cells'] = [];
    for (const c of cells) {
      let s = seen.get(c.layer);
      if (!s) seen.set(c.layer, (s = new Set()));
      if (s.has(c.i)) continue;
      s.add(c.i);
      out.push({ layer: c.layer, i: c.i, old: c.old, final: c.layer.data[c.i] ?? 0 });
    }
    this.undoRecords.set(actor, {
      actor,
      month: this.clock.monthIndex,
      cells: out,
      structures,
      refund: this.fundsBefore - this.treasury.funds,
    });
  }

  private undo(): CommandResult<{ refund: number }> {
    const actor = this.commands.actor;
    const rec = this.undoRecords.get(actor);
    if (!rec) return fail(this.undoRecords.size > 0 ? 'Nothing of yours to undo' : 'Nothing to undo');
    this.undoRecords.delete(actor);
    if (rec.month !== this.clock.monthIndex) return fail('Too late to undo: the month has ended');
    for (const id of rec.structures) this.structures.remove(id, 'undo', false);
    for (let k = rec.cells.length - 1; k >= 0; k--) {
      const c = rec.cells[k]!;
      // The structure layer is maintained by the store; other cells are only reverted
      // when the simulation has not changed them since the command ran.
      if (c.layer.id === 'structure') continue;
      if ((c.layer.data[c.i] ?? 0) === c.final) c.layer.set(c.i, c.old);
    }
    if (rec.refund > 0) this.treasury.refund(rec.refund, 'build');
    this.events.emit(CoreEvents.Rebuild, { reason: 'undo' });
    return ok({ refund: rec.refund }, -rec.refund);
  }

  private installCoreCommands(): void {
    const c = this.commands;
    c.handle(CoreCommands.NewGame, (opts) => {
      this.newGame(opts);
      return ok();
    });
    c.handle(CoreCommands.Found, () => {
      this.found();
      return ok();
    });
    c.handle(CoreCommands.Rename, ({ name }) => {
      const n = String(name ?? '').trim().slice(0, 32);
      if (!n) return fail('The city needs a name');
      this.city.name = n;
      return ok();
    });
    c.handle(CoreCommands.PlaceStructure, ({ key, x, y }) => {
      const def = this.structures.defs.get(key);
      if (!def) return fail(`Unknown structure: ${key}`);
      const lock = this.lockReason(key);
      if (lock) return fail(lock);
      if (!this.treasury.canAfford(def.cost)) return fail(`Not enough funds (needs ¤${formatInt(def.cost)})`);
      const s = this.structures.place(key, x, y);
      if (typeof s === 'string') return fail(s);
      this.treasury.spend(def.cost, 'build');
      // Multiplayer: a landmark built by a friend makes the news ("Mira opened the Larkspur Metro").
      const by = this.actorName();
      if (by && def.category !== 'zone' && def.category !== 'utility' && def.cost >= 400) {
        this.notify({ text: `${by} opened the ${def.name}.`, kind: 'info', tile: this.world.idx(x, y) });
      }
      return ok({ id: s.id }, def.cost);
    });
    c.handle(CoreCommands.Undo, () => this.undo());
    c.handle(CoreCommands.DebugDesync, ({ funds }) => {
      const n = Math.floor(Number(funds));
      if (!Number.isFinite(n) || n === 0) return fail('Give a non-zero amount');
      this.treasury.earn(n, 'debug');
      return ok();
    });
    c.handle(CoreCommands.SetPlayer, ({ id, name }) => {
      if (!Number.isInteger(id) || id < 0 || id > 255) return fail('Bad player id');
      const n = String(name ?? '').trim().slice(0, 24);
      if (n) this.players.set(id, n);
      else this.players.delete(id);
      return ok();
    });
    c.handle(CoreCommands.Save, () => ok(this.save()));
    c.handle(CoreCommands.Load, (save) => {
      try {
        this.load(save);
        return ok();
      } catch (err) {
        return fail(err instanceof Error ? err.message : 'Could not load the save');
      }
    });
    c.handle(CoreCommands.Inspect, ({ i }) => ok(this.inspectTile(i)));
    c.handle(CoreCommands.Hash, () => ok(this.hash()));
    c.handle(CoreCommands.Step, ({ ticks }) => {
      this.run(Math.max(0, Math.min(100000, Math.floor(ticks))));
      return ok({ tick: this.clock.tick });
    });
  }

  private inspectTile(i: number): InspectResult {
    const world = this.world;
    if (!(i >= 0 && i < world.tileCount)) return { tile: i, title: 'Nowhere', subtitle: '', rows: [] };
    const s = this.structures.at(i);
    const def = s ? this.structures.defs.get(s.key) : undefined;
    const kind = world.surfaces.get(world.surface.data[i] ?? 0);
    const water = world.water.data[i] ?? WATER_NONE;
    let title = 'Open land';
    if (def) title = def.name;
    else if (kind && kind.id !== 0) title = kind.name;
    else if (water === WATER_SALT) title = 'Sea';
    else if (water === WATER_FRESH) title = 'Fresh water';
    else if ((world.trees.data[i] ?? 0) > 0) title = 'Woodland';
    const subtitle = def?.blurb ?? '';
    return { tile: i, title, subtitle, rows: this.inspect.collect(i) };
  }

  private installCoreInspector(): void {
    this.inspect.add((i, rows) => {
      const world = this.world;
      rows.push({ group: 'Site', label: 'Location', value: `${world.xOf(i)}, ${world.yOf(i)}` });
      const lo = world.tileMinH(i);
      const hi = world.tileMaxH(i);
      rows.push({
        group: 'Site',
        label: 'Elevation',
        value: lo === hi ? `${(lo - world.seaLevel) * 15} m` : `${(lo - world.seaLevel) * 15}–${(hi - world.seaLevel) * 15} m (slope)`,
      });
      const trees = world.trees.data[i] ?? 0;
      if (trees > 0) rows.push({ group: 'Site', label: 'Trees', value: ['', 'Sparse', 'Wooded', 'Dense forest'][trees] ?? '' });
      const s = this.structures.at(i);
      if (!s) return;
      const def = this.structures.defs.get(s.key);
      const built = this.clock.startYear + Math.floor(s.built / (24 * 12));
      rows.push({
        group: 'Building',
        label: 'Built',
        value: `${MONTH_NAMES[Math.floor(s.built / 24) % 12]} ${built}`,
      });
      rows.push({ group: 'Building', label: 'Footprint', value: `${s.w} × ${s.h}` });
      const flags: string[] = [];
      if (s.state & S_CONSTRUCTING) flags.push('under construction');
      if (s.state & S_ABANDONED) flags.push('abandoned');
      if (s.state & S_NO_POWER) flags.push('no power');
      if (s.state & S_NO_WATER) flags.push('no water');
      if (s.state & S_NO_ACCESS) flags.push('no transport access');
      if (s.state & S_BURNING) flags.push('on fire');
      if (s.state & S_DISABLED) flags.push('not operating');
      rows.push({ group: 'Building', label: 'Status', value: flags.length ? flags.join(', ') : 'operating' });
      if (s.pop > 0) rows.push({ group: 'Building', label: 'Residents', value: formatInt(s.pop) });
      if (s.jobs > 0) rows.push({ group: 'Building', label: 'Jobs', value: formatInt(s.jobs) });
      if (s.powerUse > 0) rows.push({ group: 'Building', label: 'Power draw', value: `${formatInt(s.powerUse)} kW` });
      if (s.waterUse > 0) rows.push({ group: 'Building', label: 'Water draw', value: `${formatInt(s.waterUse)} kL/mo` });
      if (def?.maintenance) rows.push({ group: 'Building', label: 'Upkeep', value: `¤${def.maintenance}/mo` });
    }, 0);
  }
}

/** Convenience for slices: wraps a handler so it only runs while the player can afford `cost`. */
export function charge<R>(sim: SimCore, cost: number, category: string, run: () => CommandResult<R>): CommandResult<R> {
  if (!sim.treasury.canAfford(cost)) return fail(`Not enough funds (needs ¤${formatInt(cost)})`);
  const result = run();
  if (result.ok) sim.treasury.spend(cost, category);
  return result;
}

export type { CommandDef };
