/**
 * Typed command dispatcher. A command is the only way the player (or another
 * slice) changes simulation state. Commands are declared in contracts.ts with
 * defineCommand and handled by exactly one slice.
 */
export interface CommandDef<P, R> {
  readonly name: string;
  /** The last successful undoable player command can be reverted within the same month. */
  readonly undoable: boolean;
  /** `founded` (default): rejected until the city is founded. `any`: always allowed. */
  readonly when: 'founded' | 'any';
  readonly _payload?: P;
  readonly _result?: R;
}

export type CommandResult<R = unknown> = { ok: true; data: R; cost: number } | { ok: false; error: string };

export function defineCommand<P = void, R = void>(
  name: string,
  opts: { undoable?: boolean; when?: 'founded' | 'any' } = {},
): CommandDef<P, R> {
  return { name, undoable: opts.undoable ?? false, when: opts.when ?? 'founded' };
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
export interface LoggedCommand {
  tick: number;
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
  guard?(def: CommandDef<unknown, unknown>, source: CommandSource): string | null;
  before?(def: CommandDef<unknown, unknown>, source: CommandSource): void;
  after?(def: CommandDef<unknown, unknown>, source: CommandSource, result: CommandResult<unknown>): void;
}

export class CommandBus {
  private handlers = new Map<string, Registered>();
  hooks: CommandHooks = {};
  private depth = 0;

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

  executeByName(name: string, payload: unknown, source: CommandSource): CommandResult<unknown> {
    const reg = this.handlers.get(name);
    if (!reg) return fail(`Unknown command: ${name}`);
    const top = this.depth === 0;
    if (top) {
      const rejected = this.hooks.guard?.(reg.def, source) ?? null;
      if (rejected) return fail(rejected);
      this.hooks.before?.(reg.def, source);
    }
    this.depth++;
    let result: CommandResult<unknown>;
    try {
      result = reg.fn(payload);
    } catch (err) {
      result = fail(err instanceof Error ? err.message : String(err));
      console.error(`Command ${name} threw`, err);
    } finally {
      this.depth--;
    }
    if (top) this.hooks.after?.(reg.def, source, result);
    return result;
  }
}
