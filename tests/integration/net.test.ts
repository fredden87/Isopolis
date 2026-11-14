/**
 * Lockstep building blocks (docs/MULTIPLAYER_PLAN.md): a player joining a running game loads
 * the host's snapshot and then applies the same commands; their state must stay identical.
 */
import { describe, expect, it } from 'vitest';
import type { LoggedCommand } from '@core/bus';
import { SimClient } from '@core/client';
import { Sequencer } from '@core/net';
import { saveFromJson, saveToJson } from '@core/persistence';
import { CoreCommands, type SimCore } from '@core/sim';
import { createSim, localConnection } from '@core/worker';
import { Mayor, planFor } from '@features/demo-city/sim/mayor';
import { SIM_SLICES } from '../../src/app/simSlices';

describe('load continuity under play (step 0.7)', () => {
  it('a client that loads the save at tick 300 and applies the later commands matches every month to tick 600', () => {
    const a = createSim(SIM_SLICES);
    a.newGame({ size: 64, seed: 31, terrain: { flat: true }, difficulty: 0, startYear: 1990 });
    a.found();
    const log: LoggedCommand[] = [];
    let mayorActing = false;
    const original = a.commands.executeByName.bind(a.commands);
    a.commands.executeByName = (name, payload, source) => {
      if (mayorActing && source === 'player') log.push({ tick: a.clock.tick, name, payload: structuredClone(payload) });
      return original(name, payload, source);
    };
    const mayor = new Mayor(a, planFor(64));
    mayorActing = true;
    mayor.start();
    mayorActing = false;
    let save = '';
    const monthly = new Map<number, string>();
    for (let t = 1; t <= 600; t++) {
      a.tick();
      if (t === 300) save = saveToJson(a.save());
      if (t % 24 === 0) {
        mayorActing = true;
        mayor.month();
        mayorActing = false;
        if (t > 300) monthly.set(t, a.hash());
      }
    }
    const later = log.filter((c) => c.tick > 300);
    expect(later.length).toBeGreaterThan(5);

    const b = createSim(SIM_SLICES);
    b.newGame({ size: 128, seed: 99 });
    b.load(saveFromJson(save));
    expect(b.clock.tick).toBe(300);
    let k = 0;
    for (let t = 301; t <= 600; t++) {
      b.tick();
      while (k < later.length && later[k]!.tick === t) {
        b.commands.executeByName(later[k]!.name, later[k]!.payload, 'player');
        k++;
      }
      if (t % 24 === 0) expect(b.hash(), `tick ${t}`).toBe(monthly.get(t));
    }
    expect(k).toBe(later.length);
    expect(b.hash()).toBe(a.hash());
  }, 60000);
});

// ---------------------------------------------------------------- phase 1: sequencer and followers

/** Two followers fed by one sequencer, with a hand-driven wall clock. */
function lockstep(extra: (sim: SimCore) => void = () => undefined) {
  let time = 0;
  const a = localConnection([...SIM_SLICES, extra]);
  const b = localConnection([...SIM_SLICES, extra]);
  a.onMessage = () => undefined;
  b.onMessage = () => undefined;
  const seq = new Sequencer({
    now: () => time,
    emit: (frame) => {
      a.host.receive(structuredClone(frame));
      b.host.receive(structuredClone(frame));
    },
  });
  let n = 0;
  const send = (name: string, payload?: unknown, player = 0): void => void seq.submit({ player, seq: ++n, name, payload });
  /** Advances wall time in 16 ms pumps, reporting follower A to the sequencer each time. */
  const play = (ms: number): void => {
    for (let t = 0; t < ms; t += 16) {
      time += 16;
      seq.report(a.host.state());
      seq.pump();
    }
    seq.report(a.host.state());
  };
  for (const c of [a, b]) c.sim.newGame({ size: 64, seed: 5, terrain: { flat: true }, difficulty: 0 });
  seq.report(a.host.state());
  return { a, b, seq, send, play };
}

describe('sequencer and followers (step 1.9)', () => {
  it('replaying a recorded command stream through the sequencer gives the hash of executing it directly', async () => {
    const direct = createSim(SIM_SLICES);
    direct.newGame({ size: 64, seed: 31, terrain: { flat: true }, difficulty: 0, startYear: 1990 });
    direct.found();
    const log: LoggedCommand[] = [];
    let acting = false;
    const original = direct.commands.executeByName.bind(direct.commands);
    direct.commands.executeByName = (name, payload, source, actor) => {
      if (acting) log.push({ tick: direct.clock.tick, name, payload: structuredClone(payload) });
      return original(name, payload, source, actor);
    };
    const mayor = new Mayor(direct, planFor(64));
    acting = true;
    mayor.start();
    acting = false;
    for (let m = 0; m < 36; m++) {
      direct.run(24);
      acting = true;
      mayor.month();
      acting = false;
    }

    const conn = localConnection(SIM_SLICES);
    const client = new SimClient(conn);
    await client.ready;
    await client.exec(CoreCommands.NewGame, { size: 64, seed: 31, terrain: { flat: true }, difficulty: 0, startYear: 1990 });
    await client.exec(CoreCommands.Found, undefined);
    await client.exec(CoreCommands.SetSpeed, { speed: 0 });
    let now = 0;
    for (const c of log) {
      if (c.tick > now) {
        const r = await client.exec(CoreCommands.Step, { ticks: c.tick - now });
        if (!r.ok) throw new Error(r.error);
        now = r.data.tick;
      }
      await client.exec({ name: c.name, undoable: false, when: 'any' }, c.payload);
    }
    const end = await client.exec(CoreCommands.Step, { ticks: 36 * 24 - now });
    expect(end.ok && end.data.tick).toBe(36 * 24);
    expect(client.state.late).toBe(0);
    const hash = await client.exec(CoreCommands.Hash, undefined);
    expect(hash.ok && hash.data).toBe(direct.hash());
  }, 60000);

  it('rapid commands while paused apply at once and keep their order', () => {
    const { a, b, send } = lockstep();
    send('core.found');
    send('core.setSpeed', { speed: 0 });
    const t0 = a.sim.clock.tick;
    for (const name of ['One', 'Two', 'Three', 'Four']) send('core.rename', { name });
    expect(a.sim.city.name).toBe('Four');
    expect(a.sim.clock.tick).toBe(t0);
    for (let k = 0; k < 20; k++) send('transport.build', { kind: 'road', tiles: [a.sim.world.idx(10 + k, 10)] });
    expect(a.sim.world.surface.data[a.sim.world.idx(29, 10)]).not.toBe(0);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(a.host.state().late + b.host.state().late).toBe(0);
  });

  it('a pause from inside a tick stops every follower and the sequencer on the same tick', () => {
    const PAUSE_AT = 100;
    const { a, b, seq, send, play } = lockstep((sim) => {
      sim.systems.add({
        id: 'test.pause',
        phase: 11,
        every: 1,
        run: () => {
          if (sim.clock.tick === PAUSE_AT) sim.commands.execute(CoreCommands.SetSpeed, { speed: 0 });
        },
      });
    });
    send('core.found');
    send('core.setSpeed', { speed: 3 }); // Sprint, 24 ticks per second
    play(3000);
    expect(a.sim.clock.tick).toBeGreaterThanOrEqual(50);
    play(4000);
    expect(a.sim.clock.tick).toBe(PAUSE_AT);
    expect(b.sim.clock.tick).toBe(PAUSE_AT);
    expect(seq.running).toBe(false);
    const limit = seq.limit;
    play(2000);
    expect(seq.limit).toBe(limit);
    // Built while paused: applies at once on both, at the pause tick.
    send('transport.build', { kind: 'road', tiles: [a.sim.world.idx(5, 5), a.sim.world.idx(6, 5)] });
    expect(a.sim.clock.tick).toBe(PAUSE_AT);
    expect(b.sim.hash()).toBe(a.sim.hash());
    send('core.setSpeed', { speed: 3 });
    play(2000);
    expect(a.sim.clock.tick).toBeGreaterThan(PAUSE_AT + 20);
    play(1000);
    expect(b.sim.clock.tick).toBe(a.sim.clock.tick);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(a.host.state().late + b.host.state().late).toBe(0);
  });

  it('commands at speed land on the same tick in every follower, and Step moves the limit past itself', () => {
    const { a, b, seq, send, play } = lockstep();
    send('core.found');
    send('core.setSpeed', { speed: 2 });
    for (let k = 0; k < 30; k++) {
      play(100 + (k % 3) * 37);
      send('transport.build', { kind: 'road', tiles: [a.sim.world.idx(3 + k, 20)] });
    }
    send('core.step', { ticks: 240 });
    expect(seq.limit).toBeGreaterThanOrEqual(a.sim.clock.tick);
    send('core.rename', { name: 'After the step' });
    play(500);
    expect(a.sim.city.name).toBe('After the step');
    expect(b.sim.clock.tick).toBe(a.sim.clock.tick);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(a.host.state().late + b.host.state().late).toBe(0);
  });

  it('undo is per player: only the record of the player who built can be undone', () => {
    const { a, send } = lockstep();
    send('core.found');
    send('core.setSpeed', { speed: 0 });
    const funds = a.sim.treasury.funds;
    send('transport.build', { kind: 'road', tiles: [a.sim.world.idx(8, 8), a.sim.world.idx(9, 8)] }, 1);
    expect(a.sim.treasury.funds).toBeLessThan(funds);
    const mine = a.sim.commands.executeByName('core.undo', undefined, 'player', 2);
    expect(mine).toEqual({ ok: false, error: 'Nothing of yours to undo' });
    const theirs = a.sim.commands.executeByName('core.undo', undefined, 'player', 1);
    expect(theirs.ok).toBe(true);
    expect(a.sim.treasury.funds).toBe(funds);
    expect(a.sim.commands.executeByName('core.undo', undefined, 'player', 1)).toEqual({ ok: false, error: 'Nothing to undo' });
  });
});

describe('sequencer edge cases (phase 1 review)', () => {
  const report = (tick: number, extra: Partial<{ speed: number; founded: boolean; frame: number; upTo: number; speedCmds: number }> = {}) => ({
    tick,
    speed: 0,
    founded: true,
    frame: 0,
    upTo: tick,
    speedCmds: 0,
    ...extra,
  });
  const make = () => {
    let time = 0;
    const frames: Array<{ upTo: number; cmds: Array<{ tick: number; name: string }> }> = [];
    const rejected: string[] = [];
    const seq = new Sequencer({ now: () => (time += 16), emit: (f) => frames.push(f), reject: (_i, e) => rejected.push(e) });
    return { seq, frames, rejected };
  };

  it('a reset after a failed host command never lowers the frame limit', () => {
    const { seq, frames } = make();
    seq.reset(report(100, { upTo: 112 }));
    seq.submit({ player: 0, seq: 1, name: 'core.rename', payload: { name: 'x' } });
    expect(frames.at(-1)!.cmds[0]!.tick).toBeGreaterThanOrEqual(112);
  });

  it('a report from before a speed change is not taken for the new speed', () => {
    const { seq } = make();
    seq.reset(report(0, { speed: 4, speedCmds: 3 }));
    expect(seq.running).toBe(true);
    seq.submit({ player: 0, seq: 1, name: 'core.setSpeed', payload: { speed: 0 } });
    expect(seq.running).toBe(false);
    // The follower has received the frame but not applied the pause yet: still says Warp.
    seq.report(report(40, { speed: 4, speedCmds: 3, frame: 1 }));
    expect(seq.running).toBe(false);
    const limit = seq.limit;
    seq.pump();
    seq.pump();
    expect(seq.limit).toBe(limit);
    // Once applied, the report is the truth again (including pauses from inside a tick).
    seq.report(report(limit, { speed: 0, speedCmds: 4, frame: 1 }));
    expect(seq.running).toBe(false);
    seq.report(report(limit, { speed: 2, speedCmds: 4, frame: 1 }));
    expect(seq.running).toBe(true);
  });

  it('a Step before the city is founded is refused without moving the limit; after a Found it is sequenced', () => {
    const { seq, frames, rejected } = make();
    seq.reset(report(0, { founded: false }));
    expect(seq.submit({ player: 0, seq: 1, name: 'core.step', payload: { ticks: 5000 } })).toBeNull();
    expect(rejected).toEqual(['Found the city first']);
    expect(seq.limit).toBe(0);
    seq.submit({ player: 0, seq: 2, name: 'core.found', payload: undefined });
    expect(seq.submit({ player: 0, seq: 3, name: 'core.step', payload: { ticks: 50 } })).not.toBeNull();
    expect(seq.limit).toBe(50);
    expect(frames.length).toBe(2);
  });
});
