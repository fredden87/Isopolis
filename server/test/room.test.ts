/** The relay room on its own (no sockets, no simulation): stamping, roles, the clock, persistence. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, type NetMessage, type NetSnapshot } from '../../src/core/net/protocol';
import type { FrameMsg } from '../../src/core/worker/protocol';
import { Room, type RoomConn, type RoomDeps } from '../src/room';
import { RoomStore } from '../src/store';

const ROOM = 'a'.repeat(32);
const KEY = 'b'.repeat(64);

class FakeConn implements RoomConn {
  static next = 0;
  readonly id = `c${FakeConn.next++}`;
  readonly got: NetMessage[] = [];
  closed: string | null = null;
  send(msg: NetMessage): void {
    this.got.push(structuredClone(msg));
  }
  close(_code: number, reason: string): void {
    this.closed = reason;
  }
  of<T extends NetMessage['t']>(t: T): Array<Extract<NetMessage, { t: T }>> {
    return this.got.filter((m): m is Extract<NetMessage, { t: T }> => m.t === t);
  }
  frames(): FrameMsg[] {
    return this.of('frame').map((m) => m.frame);
  }
}

function snapshot(tick: number, frame: number, opts: { speed?: number; founded?: boolean } = {}): NetSnapshot {
  return {
    tick,
    save: { core: { city: { founded: opts.founded ?? true, name: 'Test' } } },
    extra: { speed: opts.speed ?? 0, upTo: tick, frame, queue: [], volatile: null, recent: [], speedCmds: 0 },
  };
}

const hello = (name: string, playerId?: number, token?: string): NetMessage => ({ t: 'hello', name, protocol: PROTOCOL_VERSION, build: 'test', playerId, token, ping: 0 });

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function deps(): RoomDeps & { now: () => number; t: number } {
  const d = { t: 1000, now: () => d.t, changed: () => undefined };
  return d;
}

/** A room created by `host` from a city at tick 100, frame 5. */
function hosted(d = deps()): { room: Room; host: FakeConn } {
  const room = Room.create(ROOM, KEY, d);
  const host = new FakeConn();
  room.attach(host, true);
  room.receive(host, { t: 'snapshot', id: 0, snapshot: snapshot(100, 5) });
  room.receive(host, hello('Mira'));
  return { room, host };
}

/** A second player joins; the clock (the host) answers the snapshot request. */
function join(room: Room, clock: FakeConn, name: string, tick = 100): FakeConn {
  const g = new FakeConn();
  room.attach(g, false);
  room.receive(g, hello(name));
  const req = clock.of('snapshotReq').at(-1)!;
  room.receive(clock, { t: 'snapshot', id: req.id, snapshot: snapshot(tick, room.sequencer.frameSeq) });
  return g;
}

const intent = (seq: number, name: string, payload: unknown = {}): NetMessage => ({ t: 'intent', intent: { player: 99, seq, name, payload } });

describe('relay room', () => {
  it('welcomes the creator as the host and makes it the clock', () => {
    const { room, host } = hosted();
    const w = host.of('welcome')[0]!;
    expect(w.playerId).toBe(0);
    expect(w.frame).toBe(5);
    expect(w.roster).toEqual([expect.objectContaining({ id: 0, name: 'Mira', role: 'host', online: true })]);
    expect(host.of('clock')).toEqual([{ t: 'clock', on: true }]);
    expect(room.clockPlayer).toBe(0);
    // Frame numbers continue after the uploaded snapshot's.
    expect(host.frames()[0]!.seq).toBe(6);
  });

  it('stamps every intent in arrival order at or after the limit, the same for everyone', () => {
    const { room, host } = hosted();
    const g = join(room, host, 'Ola');
    expect(g.of('welcome')[0]!.playerId).toBe(1);
    room.receive(host, { t: 'tick', upTo: 130, state: { tick: 100, speed: 2, founded: true, frame: 0, upTo: 100, speedCmds: 0 } });
    expect(room.sequencer.limit).toBe(130);
    room.receive(g, intent(1, 'transport.build'));
    room.receive(host, intent(1, 'zoning.zone'));
    room.receive(g, intent(2, 'transport.build'));
    const cmds = g.frames().flatMap((f) => f.cmds).filter((c) => c.name !== 'core.setPlayer');
    expect(cmds.map((c) => [c.player, c.seq, c.name])).toEqual([
      [1, 1, 'transport.build'],
      [0, 1, 'zoning.zone'],
      [1, 2, 'transport.build'],
    ]);
    for (const c of cmds) expect(c.tick).toBeGreaterThanOrEqual(130);
    // The player id in an intent is never trusted: the room uses the sender's.
    expect(cmds.every((c) => c.player !== 99)).toBe(true);
    // Every live player gets the same frames from the guest's join on.
    const seqs = g.frames().map((f) => f.seq);
    expect(host.frames().filter((f) => f.seq >= seqs[0]!).map((f) => f.seq)).toEqual(seqs);
    for (let k = 1; k < seqs.length; k++) expect(seqs[k]).toBe(seqs[k - 1]! + 1);
  });

  it('refuses what a role may not send, and counts speed votes', () => {
    const { room, host } = hosted();
    const g = join(room, host, 'Ola');
    room.receive(g, intent(1, 'core.step', { ticks: 10 }));
    room.receive(g, intent(2, 'core.setSpeed', { speed: 3 }));
    room.receive(g, intent(3, 'budget.issueBond'));
    expect(g.of('rejected').map((r) => [r.seq, r.error])).toEqual([
      [1, 'Only the host can do that'],
      [2, 'Only the host can change the speed in this room'],
      [3, 'Only the host can manage bonds and ordinances in this room'],
    ]);
    // A builder cannot hold the room or change options.
    room.receive(g, { t: 'hold' });
    expect(g.of('held')).toHaveLength(0);
    room.receive(g, { t: 'options', options: { speed: 'anyone' } });
    expect(room.options.speed).toBe('host');
    // The host opens voting; one vote of two is not a majority, two are.
    room.receive(host, { t: 'options', options: { speed: 'vote' } });
    room.receive(g, intent(4, 'core.setSpeed', { speed: 2 }));
    expect(g.of('rejected').at(-1)).toEqual({ t: 'rejected', seq: 4, error: 'Your vote for the speed was counted' });
    room.receive(host, intent(2, 'core.setSpeed', { speed: 2 }));
    const speed = g.frames().flatMap((f) => f.cmds).filter((c) => c.name === 'core.setSpeed');
    expect(speed.map((c) => c.payload)).toEqual([{ speed: 2 }]);
    // Viewers send nothing.
    room.receive(host, { t: 'role', player: 1, role: 'viewer' });
    room.receive(g, intent(5, 'transport.build'));
    expect(g.of('rejected').at(-1)).toEqual({ t: 'rejected', seq: 5, error: 'Viewers cannot change the city' });
  });

  it('only the clock paces, within bounds, and the next online player takes over the clock', () => {
    const { room, host } = hosted();
    const g = join(room, host, 'Ola');
    const state = { tick: 100, speed: 4, founded: true, frame: 0, upTo: 100, speedCmds: 0 };
    room.receive(g, { t: 'tick', upTo: 500, state });
    expect(room.sequencer.limit).toBe(100);
    room.receive(host, { t: 'tick', upTo: 1e9, state });
    expect(room.sequencer.limit).toBe(100 + 20000);
    expect(g.frames().at(-1)!.upTo).toBe(20100);
    room.detach(host);
    expect(room.clockPlayer).toBe(1);
    expect(g.of('clock')).toEqual([{ t: 'clock', on: true }]);
    expect(g.of('roster').at(-1)!.roster.find((r) => r.id === 0)!.online).toBe(false);
    room.receive(g, { t: 'tick', upTo: 20200, state: { ...state, tick: 20100 } });
    expect(room.sequencer.limit).toBe(20200);
  });

  it('resyncs a player whose month hash differs from the clock, with the clock slices', () => {
    const { room, host } = hosted();
    const g = join(room, host, 'Ola');
    // The player's report arrives before the clock's: it waits for it.
    room.receive(g, { t: 'hash', tick: 124, hash: 'aaaa' });
    room.receive(g, { t: 'hash', tick: 148, hash: 'bbbb' });
    room.receive(host, { t: 'hashes', reports: [{ tick: 124, hash: 'aaaa', slices: { core: '1' } }] });
    expect(host.of('snapshotReq')).toHaveLength(1);
    room.receive(host, { t: 'hashes', reports: [{ tick: 148, hash: 'cccc', slices: { core: '2' } }] });
    const req = host.of('snapshotReq').at(-1)!;
    expect(host.of('snapshotReq')).toHaveLength(2);
    room.receive(host, { t: 'snapshot', id: req.id, snapshot: snapshot(150, room.sequencer.frameSeq) });
    const rs = g.of('resync');
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ reason: 'desync', frame: room.sequencer.frameSeq, check: { tick: 148, slices: { core: '2' } } });
  });

  it('a host command holds the room, replaces the city and resyncs the others', () => {
    const { room, host } = hosted();
    const g = join(room, host, 'Ola');
    room.receive(host, { t: 'hold' });
    const held = host.of('held')[0]!;
    expect(held.frame).toBe(room.sequencer.frameSeq);
    // While held nothing is stamped; the intent waits.
    room.receive(g, intent(7, 'transport.build'));
    expect(room.sequencer.frameSeq).toBe(held.frame);
    room.receive(host, { t: 'replace', snapshot: snapshot(40, held.frame) });
    expect(room.snapshot!.tick).toBe(40);
    expect(room.sequencer.limit).toBe(40);
    const rs = g.of('resync');
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ reason: 'load', frame: held.frame });
    // After the resync come the frames of the new city: the waiting intent, the player names.
    const after = g.got.slice(g.got.indexOf(g.got.find((m) => m.t === 'resync')!) + 1).filter((m) => m.t === 'frame');
    const names = after.flatMap((m) => (m.t === 'frame' ? m.frame.cmds.map((c) => c.name) : []));
    expect(names).toContain('transport.build');
    expect(names.filter((n) => n === 'core.setPlayer')).toHaveLength(2);
  });

  it('survives a restart: a player joins from the stored snapshot and frames with nobody online', () => {
    const dir = mkdtempSync(joinPath(tmpdir(), 'iso-room-'));
    dirs.push(dir);
    const store = new RoomStore(dir);
    const d = deps();
    const { room, host } = hosted(d);
    const g = join(room, host, 'Ola');
    room.receive(host, { t: 'tick', upTo: 160, state: { tick: 100, speed: 3, founded: true, frame: 0, upTo: 100, speedCmds: 0 } });
    room.receive(g, intent(1, 'transport.build', { kind: 'road', tiles: [1, 2, 3] }));
    room.receive(host, intent(2, 'core.setSpeed', { speed: 0 }));
    const sent = g.frames();
    const olaToken = g.of('welcome')[0]!.token;
    const stored = room.snapshot!;
    room.detach(g);
    room.detach(host);
    store.write(room.toSaved());

    const saved = store.load(ROOM)!;
    expect(saved.keyHash).toBe(KEY);
    expect(saved.roster.every((r) => !r.online)).toBe(true);
    const back = Room.restore(saved, deps());
    expect(back.sequencer.limit).toBe(room.sequencer.limit);
    expect(back.sequencer.frameSeq).toBe(room.sequencer.frameSeq);
    expect(back.sequencer.currentSpeed).toBe(0);
    const p = new FakeConn();
    back.attach(p, false);
    back.receive(p, hello('Sam'));
    const w = p.of('welcome')[0]!;
    expect(w.snapshot).toEqual(stored);
    expect(w.playerId).toBe(2);
    // Every frame since the stored snapshot, in order, then the new player's own name.
    const replay = p.frames();
    const since = sent.filter((f) => f.seq > w.frame);
    expect(replay.slice(0, since.length)).toEqual(since);
    expect(replay.at(-1)!.cmds[0]!.name).toBe('core.setPlayer');
    expect(replay.at(-1)!.seq).toBe(room.sequencer.frameSeq + 1);
    // The newcomer is the clock now; Ola can come back as player 1.
    expect(back.clockPlayer).toBe(2);
    const ola = new FakeConn();
    back.attach(ola, false);
    back.receive(ola, hello('Ola', 1, olaToken));
    const req = p.of('snapshotReq').at(-1)!;
    back.receive(p, { t: 'snapshot', id: req.id, snapshot: snapshot(160, back.sequencer.frameSeq) });
    expect(ola.of('welcome')[0]!.playerId).toBe(1);
  });

  it('refuses local and host commands, oversized payloads, and votes outside a vote room', () => {
    const { room, host } = hosted();
    const g = join(room, host, 'Ola');
    room.receive(g, intent(1, 'core.load', {}));
    room.receive(g, intent(2, 'core.debugDesync', { funds: 1 }));
    room.receive(g, intent(3, 'transport.build', { tiles: 'x'.repeat(600 * 1024) }));
    // Even the host's own intents: a host command goes through hold and replace.
    room.receive(host, intent(9, 'core.newGame', {}));
    expect(g.of('rejected').map((r) => [r.seq, r.error])).toEqual([
      [1, 'Only the host can do that'],
      [2, 'Only the host can do that'],
      [3, 'That command is too large'],
    ]);
    expect(host.of('rejected').map((r) => r.seq)).toEqual([9]);
    const before = room.sequencer.frameSeq;
    room.receive(g, { t: 'vote', player: 1, speed: 4 });
    room.receive(host, { t: 'vote', player: 0, speed: 4 });
    expect(room.sequencer.frameSeq).toBe(before);
  });

  it('gives a player id back only with its token, and ignores a second hello', () => {
    const { room, host } = hosted();
    const g = join(room, host, 'Ola');
    const token = g.of('welcome')[0]!.token;
    expect(token).toMatch(/^[0-9a-f]{24}$/);
    room.receive(g, hello('Ola again'));
    expect(g.of('welcome')).toHaveLength(1);
    expect(room.roster).toHaveLength(2);
    room.detach(g);
    const thief = new FakeConn();
    room.attach(thief, false);
    room.receive(thief, hello('Thief', 1, 'guess'));
    const req0 = host.of('snapshotReq').at(-1)!;
    room.receive(host, { t: 'snapshot', id: req0.id, snapshot: snapshot(100, room.sequencer.frameSeq) });
    expect(thief.of('welcome')[0]!.playerId).toBe(2);
    const back = new FakeConn();
    room.attach(back, false);
    room.receive(back, hello('Ola', 1, token));
    const req = host.of('snapshotReq').at(-1)!;
    room.receive(host, { t: 'snapshot', id: req.id, snapshot: snapshot(100, room.sequencer.frameSeq) });
    expect(back.of('welcome')[0]).toMatchObject({ playerId: 1, token });
    expect(room.toSaved().tokens).toEqual(expect.arrayContaining([[1, token]]));
  });

  it('refuses another build, a full room, and a hello before the city', () => {
    const empty = Room.create(ROOM, KEY, deps());
    const early = new FakeConn();
    empty.attach(early, false);
    empty.receive(early, hello('Too early'));
    expect(early.of('refuse')[0]!.code).toBe('denied');

    const { room, host } = hosted();
    const old = new FakeConn();
    room.attach(old, false);
    room.receive(old, { t: 'hello', name: 'Old', protocol: PROTOCOL_VERSION, build: 'other', ping: 0 });
    expect(old.of('refuse')[0]!.code).toBe('version');
    for (let k = 0; k < 7; k++) join(room, host, `P${k}`);
    const ninth = new FakeConn();
    room.attach(ninth, false);
    room.receive(ninth, hello('Nine'));
    expect(ninth.of('refuse')[0]!.code).toBe('full');
  });
});
