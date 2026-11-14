/**
 * Sessions: where a SimClient's commands go. Every game runs in one:
 *  - `LoopbackSession` (single player): a sequencer in the main thread paces the local simulation
 *    and frames go straight to it.
 *  - `ServerSession` (`serverSession.ts`, the city server): commands go to the server, which runs
 *    the only simulation; the page only draws it.
 *
 * The SimClient talks to its session through `SessionPort`; the session talks back through
 * `ClientPort`.
 */
import { fail, type CommandResult } from '../bus/commands';
import type { FrameMsg, SimState, ToSim } from '../worker/protocol';
import { Sequencer, type Intent } from './sequencer';

/** What a session may do with its client. */
export interface ClientPort {
  /** Posts a message to this player's own simulation. */
  post(msg: ToSim): void;
  /** Resolves a pending command promise (an intent refused before it was sequenced). */
  resolve(id: number, result: CommandResult<unknown>): void;
  /** The latest simulation state header. */
  state(): SimState;
}

/** What the client asks of its session. */
export interface SessionPort {
  /** This player's id in the roster (0 in single player). */
  readonly player: number;
  /** False when this player's game must not autosave (the city server's city is not the player's). */
  readonly autosave?: boolean;
  attach(client: ClientPort): void;
  /** A replicated command: sequence it; its result comes back from the simulation under `id`. */
  submit(id: number, name: string, payload: unknown): void;
  /** A host command (new game, load): run it between frames; its result comes back under `id`. */
  runHost(id: number, name: string, payload: unknown): void;
  /** Every state message of the simulation (pacing and hash checks). */
  onState(state: SimState): void;
  /** Every command result, before its promise resolves. */
  onResult(id: number, result: CommandResult<unknown>): void;
  /** Starts pacing (timers). */
  start(): void;
  close(): void;
}

/** Calls `fn` about every 16 ms until stopped. */
function every16ms(fn: () => void): () => void {
  const timer = setInterval(fn, 16);
  return () => clearInterval(timer);
}

/** Single player: a sequencer in the main thread and direct delivery of frames. */
export class LoopbackSession implements SessionPort {
  readonly player = 0;
  readonly sequencer: Sequencer;
  protected client: ClientPort | null = null;
  private hostCommand: number | null = null;
  private stopTimer: (() => void) | null = null;
  private pumping = false;

  /** @param sequencer an existing sequencer to take back (a host that stops hosting keeps its city). */
  constructor(now: () => number = () => performance.now()) {
    const emit = (frame: FrameMsg): void => this.client?.post(frame);
    const reject = (intent: Intent, error: string): void => this.client?.resolve(intent.seq, fail(error));
    this.sequencer = new Sequencer({ emit, now, reject });
  }

  attach(client: ClientPort): void {
    this.client = client;
  }

  submit(id: number, name: string, payload: unknown): void {
    this.sequencer.submit({ player: this.player, seq: id, name, payload });
  }

  runHost(id: number, name: string, payload: unknown): void {
    if (!this.client) return;
    if (this.hostCommand !== null) {
      this.client.resolve(id, fail('The city is already being replaced'));
      return;
    }
    // Frames already sent run first (the simulation reads messages in order); new intents wait.
    this.sequencer.hold();
    this.hostCommand = id;
    this.client.post({ t: 'cmd', id, name, payload });
  }

  onState(state: SimState): void {
    this.sequencer.report(state);
    // At Warp the frame limit is topped up as soon as the simulation reports progress. (An
    // in-process simulation answers a frame synchronously: never pump from inside a pump.)
    if (this.sequencer.running) this.pump();
  }

  protected pump(): void {
    if (this.pumping) return;
    this.pumping = true;
    try {
      this.sequencer.pump();
    } finally {
      this.pumping = false;
    }
  }

  onResult(id: number): void {
    if (id !== this.hostCommand || !this.client) return;
    this.hostCommand = null;
    // The simulation flushes its snapshot before the result, so the state is the new city's.
    this.sequencer.reset(this.client.state());
  }

  start(): void {
    if (!this.stopTimer) this.stopTimer = every16ms(() => this.pump());
  }

  close(): void {
    this.stopTimer?.();
    this.stopTimer = null;
  }
}
