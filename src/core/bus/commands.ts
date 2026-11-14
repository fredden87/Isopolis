/**
 * Typed command dispatcher. A command is the only way the player (or another
 * slice) changes simulation state. Commands are declared in contracts.ts with
 * defineCommand and handled by exactly one slice.
 */
/**
 * How a command travels in a (multiplayer) session (docs/ARCHITECTURE.md, "Net layer"):
 *  - `replicated` (default): it changes the city. It goes to the session's sequencer, which
 *    stamps it with a tick, and every player's simulation runs it at that tick.
 *  - `local`: it only reads state (inspect, hash, save, graph history). It runs at once in this
 *    player's own simulation and nowhere else. It must not change anything that is hashed.
 *  - `host`: it replaces the whole city (new game, load). Only the host may send it; the host's
 *    simulation runs it between frames and the session then resyncs every guest from a snapshot.
 */
export type CommandNet = 'replicated' | 'local' | 'host';

/** What a payload validator may know about the city (the map size, for tile indices). */
export interface ValidateContext {
  /** Map size in tiles per side (tiles are 0 .. size * size - 1). */
  readonly size: number;
}

/**
 * Checks a payload a client sent to the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 2.4):
 * its shape, ranges and tile indices. Returns the reason it is refused, or null. A validator never
 * throws and never loosens what the command's handler accepts; single player does not use it.
 */
export type PayloadValidator = (payload: unknown, ctx: ValidateContext) => string | null;

export interface CommandDef<P, R> {
  readonly name: string;
  /** The last successful undoable player command can be reverted within the same month. */
  readonly undoable: boolean;
  /** `founded` (default): rejected until the city is founded. `any`: always allowed. */
  readonly when: 'founded' | 'any';
  /** Network mode; see CommandNet. Defaults to `replicated`. */
  readonly net?: CommandNet;
  readonly _payload?: P;
  readonly _result?: R;
}

export type CommandResult<R = unknown> = { ok: true; data: R; cost: number } | { ok: false; error: string };

const NET_MODES = new Map<string, CommandNet>();
const VALIDATORS = new Map<string, PayloadValidator>();

export function defineCommand<P = void, R = void>(
  name: string,
  opts: { undoable?: boolean; when?: 'founded' | 'any'; net?: CommandNet; validate?: PayloadValidator } = {},
): CommandDef<P, R> {
  const net = opts.net ?? 'replicated';
  NET_MODES.set(name, net);
  if (opts.validate) VALIDATORS.set(name, opts.validate);
  return { name, undoable: opts.undoable ?? false, when: opts.when ?? 'founded', net };
}

/** True when a command of this name has been defined (its contracts module was imported). */
export function isCommand(name: string): boolean {
  return NET_MODES.has(name);
}

/** Names of every defined command (the server's validator coverage test lists them). */
export function commandNames(): string[] {
  return [...NET_MODES.keys()].sort();
}

/** The payload validator declared next to a command's definition, or null when it has none. */
export function commandValidator(name: string): PayloadValidator | null {
  return VALIDATORS.get(name) ?? null;
}

/**
 * Network mode of a command by name. The client routes by the declared mode, not by the def
 * object it was handed, so a hand-made def (`{ name }` in tests and tools) cannot bypass the
 * sequencer. Unknown names are replicated.
 */
export function commandNet(name: string): CommandNet {
  return NET_MODES.get(name) ?? 'replicated';
}

export function ok(): CommandResult<void>;
export function ok<R>(data: R, cost?: number): CommandResult<R>;
export function ok<R>(data?: R, cost = 0): CommandResult<R> {
  return { ok: true, data: data as R, cost };
}
export function fail<R = never>(error: string): CommandResult<R> {
  return { ok: false, error };
}

export type CommandSource = 'player' | 'sim';

/** Player id of commands issued by simulation code (no player). */
export const NO_ACTOR = -1;

export interface LoggedCommand {
  tick: number;
  /** Player id in the session roster (0 in single player). Missing in logs written before multiplayer. */
  actor?: number;
  name: string;
  payload: unknown;
}

type AnyHandler = (payload: unknown) => CommandResult<unknown>;
interface Registered {
  def: CommandDef<unknown, unknown>;
  fn: AnyHandler;
}

export interface CommandHooks {
  /** Return an error string to reject the command before its handler runs. */
  guard?(def: CommandDef<unknown, unknown>, source: CommandSource, actor: number): string | null;
  before?(def: CommandDef<unknown, unknown>, source: CommandSource, actor: number): void;
  after?(def: CommandDef<unknown, unknown>, source: CommandSource, result: CommandResult<unknown>, actor: number): void;
}

export class CommandBus {
  private handlers = new Map<string, Registered>();
  hooks: CommandHooks = {};
  private depth = 0;
  private current = NO_ACTOR;

  /**
   * Player whose command is executing (also inside the commands it causes), or NO_ACTOR
   * while systems run. Slices use it to name the player in notices (deterministic: the
   * actor travels with the command).
   */
  get actor(): number {
    return this.current;
  }

  handle<P, R>(def: CommandDef<P, R>, fn: (payload: P) => CommandResult<R>): void {
    if (this.handlers.has(def.name)) throw new Error(`Command ${def.name} already has a handler`);
    this.handlers.set(def.name, { def: def as CommandDef<unknown, unknown>, fn: fn as AnyHandler });
  }

  has(name: string): boolean {
    return this.handlers.has(name);
  }

  /** Executes a command issued by simulation code (another slice or a test). */
  execute<P, R>(def: CommandDef<P, R>, payload: P, source: CommandSource = 'sim'): CommandResult<R> {
    return this.executeByName(def.name, payload, source) as CommandResult<R>;
  }

  /**
   * Executes a command by name. `actor` is the player id of a player command (default 0, the
   * single player); nested commands inherit the actor of the command that issued them.
   */
  executeByName(name: string, payload: unknown, source: CommandSource, actor?: number): CommandResult<unknown> {
    const reg = this.handlers.get(name);
    if (!reg) return fail(`Unknown command: ${name}`);
    const top = this.depth === 0;
    const who = top ? (source === 'player' ? (actor ?? 0) : NO_ACTOR) : this.current;
    if (top) {
      const rejected = this.hooks.guard?.(reg.def, source, who) ?? null;
      if (rejected) return fail(rejected);
      this.hooks.before?.(reg.def, source, who);
    }
    const outer = this.current;
    this.current = who;
    this.depth++;
    let result: CommandResult<unknown>;
    try {
      result = reg.fn(payload);
    } catch (err) {
      result = fail(err instanceof Error ? err.message : String(err));
      console.error(`Command ${name} threw`, err);
    } finally {
      this.depth--;
      this.current = outer;
    }
    if (top) this.hooks.after?.(reg.def, source, result, who);
    return result;
  }
}
