/** Client-side connection to the simulation: commands out; world mirror, read models and events in. */
import { commandNet, fail, type CommandDef, type CommandResult } from '../bus/commands';
import { EventBus } from '../bus/events';
import type { ModelDef } from '../bus/queries';
import { LoopbackSession, type SessionPort } from '../net/session';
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
  frame: 0,
  doneFrame: 0,
  upTo: 0,
  late: 0,
  speedCmds: 0,
  tickMs: 0.5,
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

/** A command sent to the simulation (or the city server) and not answered yet. */
export interface PendingCommand {
  id: number;
  name: string;
  payload: unknown;
}

export class SimClient {
  readonly world = new ClientWorld();
  /** Client bus: forwarded simulation events plus client-only events. */
  readonly events = new EventBus();
  readonly models = new ClientModels();
  state: SimState = EMPTY_STATE;
  /** Resolves when the first snapshot has arrived. */
  readonly ready: Promise<void>;

  /** Command numbers start at a random point, so a reloaded page never reuses an earlier page's numbers. */
  private nextId = 1 + Math.floor(Math.random() * 1e9);
  private pending = new Map<number, (r: CommandResult<unknown>) => void>();
  /** Replicated and host commands waiting for their results (the optimistic ghost, step 2.8). */
  private waiting = new Map<number, PendingCommand>();
  private pendingListeners: Array<(pending: readonly PendingCommand[]) => void> = [];
  private stateListeners: Array<(s: SimState, prev: SimState) => void> = [];
  private snapshotListeners: Array<(reason: SnapshotMsg['reason']) => void> = [];
  private resolveReady: () => void = () => undefined;

  /** The session this client plays in (a loopback sequencer in single player). */
  session: SessionPort;

  private conn: SimConnection;

  constructor(conn: SimConnection, opts: { session?: SessionPort } = {}) {
    this.conn = conn;
    this.ready = new Promise((resolve) => (this.resolveReady = resolve));
    this.session = opts.session ?? new LoopbackSession();
    this.session.attach({
      post: (msg) => this.conn.post(msg),
      resolve: (id, result) => this.settle(id, result),
      state: () => this.state,
    });
    conn.onMessage = (msg) => this.receive(msg);
    conn.post({ t: 'hello', player: this.session.player });
  }

  /**
   * Sends a command and resolves with its result. Routing follows the command's declared
   * network mode (by name): `local` commands go straight to this player's simulation,
   * `replicated` ones through the session's sequencer, `host` ones between frames.
   */
  exec<P, R>(def: CommandDef<P, R>, payload: P): Promise<CommandResult<R>> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve as (r: CommandResult<unknown>) => void);
      const net = commandNet(def.name);
      if (net !== 'local' && this.pendingListeners.length > 0) {
        this.waiting.set(id, { id, name: def.name, payload });
        this.firePending();
      }
      if (net === 'local') this.conn.post({ t: 'cmd', id, name: def.name, payload });
      else if (net === 'host') this.session.runHost(id, def.name, payload);
      else this.session.submit(id, def.name, payload);
    });
  }

  /**
   * Replaces the simulation connection and the session (joining a city on the city server from a
   * single-player game, docs/MULTIPLAYER_SERVER_PLAN.md step 1.5): the local worker stops, and the
   * server's first snapshot replaces the world. Commands still waiting on the old simulation fail.
   */
  useConnection(conn: SimConnection, session: SessionPort): void {
    const old = this.conn;
    const oldSession = this.session;
    this.conn = conn;
    this.session = session;
    session.attach({
      post: (msg) => this.conn.post(msg),
      resolve: (id, result) => this.settle(id, result),
      state: () => this.state,
    });
    conn.onMessage = (msg) => this.receive(msg);
    old.onMessage = null;
    oldSession.close();
    old.close();
    for (const id of [...this.pending.keys()]) this.settle(id, fail('The city was replaced'));
  }

  /**
   * Fires with every replicated or host command that is waiting for its result, whenever that list
   * changes (the optimistic ghost of a placement on the city server, step 2.8).
   */
  onPending(fn: (pending: readonly PendingCommand[]) => void): () => void {
    this.pendingListeners.push(fn);
    return () => {
      const k = this.pendingListeners.indexOf(fn);
      if (k >= 0) this.pendingListeners.splice(k, 1);
    };
  }

  private firePending(): void {
    const list = [...this.waiting.values()];
    for (const fn of [...this.pendingListeners]) fn(list);
  }

  private settle(id: number, result: CommandResult<unknown>): void {
    if (this.waiting.delete(id)) this.firePending();
    this.session.onResult(id, result);
    const fn = this.pending.get(id);
    this.pending.delete(id);
    fn?.(result);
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
      case 'result':
        this.settle(msg.id, msg.result);
        break;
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
    this.session.onState(msg.state);
    for (const fn of this.snapshotListeners) fn(msg.reason);
    this.resolveReady();
  }

  private applyDiff(msg: DiffMsg): void {
    this.world.applyDiff(msg);
    if (msg.models.length) this.models.apply(msg.models);
    this.setState(msg.state);
    this.session.onState(msg.state);
    for (const [name, payload] of msg.events) this.events.emitByName(name, payload);
  }
}
