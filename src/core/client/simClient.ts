/** Client-side connection to the simulation: commands out; world mirror, read models and events in. */
import type { CommandDef, CommandResult } from '../bus/commands';
import { EventBus } from '../bus/events';
import type { ModelDef } from '../bus/queries';
import type { DiffMsg, SimConnection, SimState, SnapshotMsg, ToClient } from '../worker/protocol';
import { ClientWorld } from './clientWorld';

const EMPTY_STATE: SimState = {
  tick: 0,
  year: 2000,
  month: 0,
  speed: 0,
  founded: false,
  name: 'Isopolis',
  funds: 0,
  size: 0,
  seaLevel: 0,
  difficulty: 1,
  seed: 1,
};

export class ClientModels {
  private values = new Map<string, unknown>();
  private listeners = new Map<string, Array<(v: unknown) => void>>();

  get<T>(def: ModelDef<T>): T | undefined {
    return this.values.get(def.key) as T | undefined;
  }
  /** Subscribes to a read model; the callback also fires immediately when a value exists. */
  on<T>(def: ModelDef<T>, fn: (value: T) => void): () => void {
    let list = this.listeners.get(def.key);
    if (!list) this.listeners.set(def.key, (list = []));
    list.push(fn as (v: unknown) => void);
    const cur = this.values.get(def.key);
    if (cur !== undefined) fn(cur as T);
    return () => {
      const l = this.listeners.get(def.key);
      if (!l) return;
      const k = l.indexOf(fn as (v: unknown) => void);
      if (k >= 0) l.splice(k, 1);
    };
  }
  apply(entries: Array<[string, unknown]>): void {
    for (const [key, value] of entries) {
      this.values.set(key, value);
      const list = this.listeners.get(key);
      if (list) for (const fn of [...list]) fn(value);
    }
  }
}

export class SimClient {
  readonly world = new ClientWorld();
  /** Client bus: forwarded simulation events plus client-only events. */
  readonly events = new EventBus();
  readonly models = new ClientModels();
  state: SimState = EMPTY_STATE;
  /** Resolves when the first snapshot has arrived. */
  readonly ready: Promise<void>;

  private nextId = 1;
  private pending = new Map<number, (r: CommandResult<unknown>) => void>();
  private stateListeners: Array<(s: SimState, prev: SimState) => void> = [];
  private snapshotListeners: Array<(reason: SnapshotMsg['reason']) => void> = [];
  private resolveReady: () => void = () => undefined;

  constructor(private readonly conn: SimConnection) {
    this.ready = new Promise((resolve) => (this.resolveReady = resolve));
    conn.onMessage = (msg) => this.receive(msg);
    conn.post({ t: 'hello' });
  }

  /** Sends a command to the simulation and resolves with its result. */
  exec<P, R>(def: CommandDef<P, R>, payload: P): Promise<CommandResult<R>> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve as (r: CommandResult<unknown>) => void);
      this.conn.post({ t: 'cmd', id, name: def.name, payload });
    });
  }

  /** Fires whenever the simulation state header (date, funds, speed, ...) changes. */
  onState(fn: (s: SimState, prev: SimState) => void): void {
    this.stateListeners.push(fn);
  }
  /** Fires after a snapshot has been applied to the world mirror. */
  onSnapshot(fn: (reason: SnapshotMsg['reason']) => void): void {
    this.snapshotListeners.push(fn);
  }

  private receive(msg: ToClient): void {
    switch (msg.t) {
      case 'result': {
        const fn = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        fn?.(msg.result);
        break;
      }
      case 'snapshot':
        this.applySnapshot(msg);
        break;
      case 'diff':
        this.applyDiff(msg);
        break;
    }
  }

  private setState(next: SimState): void {
    const prev = this.state;
    this.state = next;
    if (
      prev.tick !== next.tick ||
      prev.funds !== next.funds ||
      prev.speed !== next.speed ||
      prev.founded !== next.founded ||
      prev.name !== next.name ||
      prev.size !== next.size
    ) {
      for (const fn of this.stateListeners) fn(next, prev);
    }
  }

  private applySnapshot(msg: SnapshotMsg): void {
    this.world.applySnapshot(msg);
    this.models.apply(msg.models);
    this.setState(msg.state);
    for (const fn of this.snapshotListeners) fn(msg.reason);
    this.resolveReady();
  }

  private applyDiff(msg: DiffMsg): void {
    this.world.applyDiff(msg);
    if (msg.models.length) this.models.apply(msg.models);
    this.setState(msg.state);
    for (const [name, payload] of msg.events) this.events.emitByName(name, payload);
  }
}
