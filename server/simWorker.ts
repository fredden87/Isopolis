/**
 * The city's simulation, in a worker_thread (docs/MULTIPLAYER_SERVER_PLAN.md step 1.1). The same
 * registrars as the browser's worker (`src/app/simSlices.ts`), the same `SimHost`, and a pacer: a
 * `Sequencer` on the wall clock, as `LoopbackSession` paces single player. Every player's commands
 * go through the one sequencer, so they run in arrival order, each with its player as the actor.
 *
 * Bundled for Node by `server/build.mjs` into `dist-server/simWorker.mjs`. Nothing here may reach
 * the DOM, Three.js or `window` (scripts/check-architecture.mjs).
 */
import { parentPort } from 'node:worker_threads';
import { fail, type CommandResult } from '../src/core/bus/commands';
import { Sequencer } from '../src/core/net/sequencer';
import { saveFromJson, saveToJson } from '../src/core/persistence/codec';
import { createSim } from '../src/core/worker/bootstrap';
import { SimHost } from '../src/core/worker/host';
import type { FrameMsg, SimState, ToClient } from '../src/core/worker/protocol';
import { SIM_SLICES } from '../src/app/simSlices';
import type { FromCityWorker, ToCityWorker } from './cityProtocol';

const port = parentPort;
if (!port) throw new Error('server/simWorker.ts must run as a worker_thread');

const sim = createSim(SIM_SLICES);
const out = (msg: FromCityWorker, transfer: ArrayBuffer[] = []): void => port.postMessage(msg, transfer);

/** The host command (new game, load) being run: the sequencer holds until its result. */
let hostCommand: { player: number; seq: number } | null = null;
/** False while the city has no players: the clock stops, the speed setting stays. */
let running = true;
let pumping = false;

const sequencer = new Sequencer({
  emit: (frame: FrameMsg) => host.receive(frame),
  now: () => performance.now(),
  reject: (intent, error) => result(intent.player, intent.seq, fail(error)),
});

const host: SimHost = new SimHost(sim, (msg: ToClient, transfer) => {
  if (msg.t === 'snapshot' || msg.t === 'diff') onState(msg.state);
  out({ t: 'sim', msg }, transfer as ArrayBuffer[]);
  if (msg.t === 'result' && hostCommand && msg.player === hostCommand.player && msg.id === hostCommand.seq) {
    hostCommand = null;
    // The host flushed the new city's snapshot before this result: restart pacing from its state.
    sequencer.reset(host.state());
  }
});
host.reportAll = true;
host.player = -2;

function result(player: number, seq: number, r: CommandResult<unknown>): void {
  out({ t: 'sim', msg: { t: 'result', id: seq, player, result: r } });
}

function onState(state: SimState): void {
  sequencer.report(state);
  if (sequencer.running && running) pump();
}

function pump(): void {
  if (pumping || !running) return;
  pumping = true;
  try {
    sequencer.pump();
  } finally {
    pumping = false;
  }
}

function receive(msg: ToCityWorker): void {
  switch (msg.t) {
    case 'init': {
      try {
        if (msg.save !== null) sim.load(saveFromJson(msg.save));
        else sim.newGame({ seed: (Date.now() & 0x7fffffff) | 1, size: 128, ...msg.newGame });
      } catch (err) {
        out({ t: 'failed', error: err instanceof Error ? err.message : String(err) });
        return;
      }
      host.receive({ t: 'hello' });
      sequencer.reset(host.state());
      out({ t: 'ready', tick: sim.clock.tick });
      setInterval(() => pump(), 16);
      return;
    }
    case 'cmd': {
      if (msg.net === 'replicated') {
        sequencer.submit({ player: msg.player, seq: msg.seq, name: msg.name, payload: msg.payload });
        return;
      }
      if (msg.net === 'host') {
        if (hostCommand) {
          result(msg.player, msg.seq, fail('The city is already being replaced'));
          return;
        }
        // Frames already sent run first (the host reads messages in order); new commands wait.
        sequencer.hold();
        hostCommand = { player: msg.player, seq: msg.seq };
      }
      host.receive({ t: 'cmd', id: msg.seq, name: msg.name, payload: msg.payload, player: msg.player });
      return;
    }
    case 'run':
      running = msg.on;
      if (running) pump();
      return;
    case 'save': {
      let text: string | null = null;
      let error: string | undefined;
      try {
        text = saveToJson(sim.save());
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      out({ t: 'saved', id: msg.id, text, tick: sim.clock.tick, ...(error ? { error } : {}) });
      return;
    }
  }
}

port.on('message', (msg: ToCityWorker) => receive(msg));
