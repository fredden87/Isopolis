/** Typed event bus. Events are declared in a slice's contracts.ts with defineEvent. */
export interface EventDef<T> {
  readonly name: string;
  /** Forward this simulation event to the client bus (payload must be structured-cloneable). */
  readonly client: boolean;
  /** Phantom field carrying the payload type. */
  readonly _payload?: T;
}

export function defineEvent<T = void>(name: string, opts: { client?: boolean } = {}): EventDef<T> {
  return { name, client: opts.client ?? false };
}

type Handler = (payload: unknown) => void;

export class EventBus {
  private handlers = new Map<string, Handler[]>();
  private taps: Array<(def: EventDef<unknown>, payload: unknown) => void> = [];

  /** Subscribes; handlers run synchronously in subscription order. Returns an unsubscribe function. */
  on<T>(def: EventDef<T>, fn: (payload: T) => void): () => void {
    let list = this.handlers.get(def.name);
    if (!list) {
      list = [];
      this.handlers.set(def.name, list);
    }
    list.push(fn as Handler);
    return () => {
      const l = this.handlers.get(def.name);
      if (!l) return;
      const k = l.indexOf(fn as Handler);
      if (k >= 0) l.splice(k, 1);
    };
  }

  emit<T>(def: EventDef<T>, payload: T): void {
    const list = this.handlers.get(def.name);
    if (list) for (const fn of [...list]) fn(payload);
    for (const tap of this.taps) tap(def as EventDef<unknown>, payload);
  }

  /** Emits by name (used when replaying forwarded events on the client). */
  emitByName(name: string, payload: unknown): void {
    const list = this.handlers.get(name);
    if (list) for (const fn of [...list]) fn(payload);
  }

  /** Observes every emitted event (the worker host uses this to forward client events). */
  tap(fn: (def: EventDef<unknown>, payload: unknown) => void): void {
    this.taps.push(fn);
  }
}
