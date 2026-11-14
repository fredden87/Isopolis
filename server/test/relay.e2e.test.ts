/**
 * The relay end to end (docs/MULTIPLAYER_PLAN.md phase 4): the real server on a free port, and
 * real game clients in this process, each with a full simulation (localConnection + SimClient)
 * and a RelaySession over a WebSocketTransport, as in tests/integration/multiplayer.test.ts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SIM_SLICES } from '../../src/app/simSlices';
import { SimClient } from '../../src/core/client/simClient';
import { digestOf, LoopbackSession, randomPassword, randomRoomId, RelaySession, WebSocketTransport } from '../../src/core/net';
import { CoreCommands } from '../../src/core/sim';
import { localConnection, type LocalConnection, type ToSim } from '../../src/core/worker';
import { startRelay, type RelayServer } from '../src/server';

interface Player {
  name: string;
  conn: LocalConnection;
  client: SimClient;
  session: RelaySession;
  transport: WebSocketTransport;
  /** This simulation's month digests, by tick. */
  hashes: Map<number, string>;
  resynced: string[];
  /** The rejoin token the relay gave this player. */
  token?: string;
}

interface Room {
  id: string;
  password: string;
}

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

const BUILD = { name: 'transport.build', undoable: false, when: 'founded' as const };
const ZONE = { name: 'zoning.zone', undoable: false, when: 'founded' as const };

async function until(what: string, cond: () => boolean, ms = 15000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function dataDir(): string {
  const dir = mkdtempSync(joinPath(tmpdir(), 'iso-relay-e2e-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function relay(dir: string): Promise<RelayServer> {
  const r = await startRelay({ port: 0, host: '127.0.0.1', dataDir: dir, persistDebounceMs: 50, log: () => undefined });
  cleanup.push(() => r.close());
  return r;
}

function record(p: Pick<Player, 'conn' | 'hashes'>): void {
  const forward = p.conn.onMessage;
  p.conn.onMessage = (msg) => {
    if (msg.t === 'hashAt') p.hashes.set(msg.tick, digestOf(msg.slices));
    forward?.(msg);
  };
}

function watch(p: Player): void {
  p.session.on((e) => {
    if (e.type === 'resynced') p.resynced.push(e.reason);
  });
}

/** A player with a running city creates a room on the relay from it. */
async function host(r: RelayServer, name = 'Mira'): Promise<{ player: Player; room: Room }> {
  const conn = localConnection(SIM_SLICES);
  const solo = new LoopbackSession();
  const client = new SimClient(conn, { session: solo });
  solo.start();
  await client.ready;
  await client.exec(CoreCommands.NewGame, { size: 64, seed: 12, terrain: { flat: true }, difficulty: 0, startYear: 2000 });
  await client.exec(CoreCommands.Found, undefined);
  const tiles: number[] = [];
  for (let x = 2; x < 40; x++) tiles.push(conn.sim.world.idx(x, 3));
  await client.exec(BUILD, { kind: 'road', tiles });
  // The city is running when it is shared.
  await client.exec(CoreCommands.SetSpeed, { speed: 3 });
  await sleep(200);
  const room: Room = { id: randomRoomId(), password: randomPassword() };
  const transport = await WebSocketTransport.connect(r.url);
  const session = new RelaySession(transport, { name, room: room.id, password: room.password, create: solo });
  const hashes = new Map<number, string>();
  const player: Player = { name, conn, client, session, transport, hashes, resynced: [] };
  record(player);
  watch(player);
  client.useSession(session, { hashes: true });
  session.start();
  cleanup.push(() => {
    session.close();
    transport.close();
    conn.host.stop();
  });
  await until('the room to be created', () => session.status === 'joined');
  return { player, room };
}

async function join(r: RelayServer, room: Room, name: string, playerId?: number, spy?: (conn: LocalConnection, msg: ToSim) => void, token?: string): Promise<Player> {
  const conn = localConnection(SIM_SLICES, { seed: 777 });
  if (spy) {
    const post = conn.post.bind(conn);
    conn.post = (msg) => {
      spy(conn, msg);
      post(msg);
    };
  }
  const transport = await WebSocketTransport.connect(r.url);
  const remembered: { token?: string } = {};
  const session = new RelaySession(transport, { name, room: room.id, password: room.password, playerId, token, remember: (_id, t) => (remembered.token = t) });
  const client = new SimClient(conn, { session });
  const player: Player = { name, conn, client, session, transport, hashes: new Map(), resynced: [] };
  Object.defineProperty(player, 'token', { get: () => remembered.token });
  record(player);
  watch(player);
  session.start();
  cleanup.push(() => {
    session.close();
    transport.close();
    conn.host.stop();
  });
  await client.ready;
  await until(`${name} to join`, () => session.status === 'joined');
  return player;
}

/** A tab that is closed: no goodbye, the socket just goes. The simulation stays for comparisons. */
function drop(p: Player): void {
  p.session.close();
  p.transport.close();
}

/** Every player has received the same frames and stands on the same tick. */
async function settled(players: Player[], ms = 15000): Promise<void> {
  await until(
    'every player to catch up',
    () => players.every((p) => p.client.state.frame === players[0]!.client.state.frame && p.conn.sim.clock.tick === players[0]!.conn.sim.clock.tick && !p.client.state.speed),
    ms,
  );
}

/** Pauses (the host's command) and waits until everyone stands still on the same tick. */
async function pause(h: Player, others: Player[]): Promise<void> {
  expect((await h.client.exec(CoreCommands.SetSpeed, { speed: 0 })).ok).toBe(true);
  await settled([h, ...others]);
}

const road = (p: Player, x0: number, x1: number, y: number): number[] => {
  const out: number[] = [];
  for (let x = x0; x <= x1; x++) out.push(p.conn.sim.world.idx(x, y));
  return out;
};

/** Month digests both simulations computed (ticks after `from`). */
function common(a: Player, b: Player, from = 0): number[] {
  return [...a.hashes.keys()].filter((t) => t > from && b.hashes.has(t)).sort((x, y) => x - y);
}

describe('self-hosted relay with real game clients', () => {
  it('a host shares a running city, a guest joins, both build, 24 months later the hashes are equal', async () => {
    const r = await relay(dataDir());
    const { player: h, room } = await host(r);
    expect(h.session.player).toBe(0);
    expect(h.session.role).toBe('host');
    await until('the host to become the clock', () => h.session.isClock);
    const g = await join(r, room, 'Ola');
    expect(g.session.player).toBe(1);
    expect(g.session.roster.map((p) => p.name)).toEqual(['Mira', 'Ola']);

    expect(await h.client.exec(BUILD, { kind: 'road', tiles: road(h, 4, 30, 10) })).toMatchObject({ ok: true });
    expect((await g.client.exec(BUILD, { kind: 'road', tiles: road(g, 4, 30, 20) })).ok).toBe(true);
    await g.client.exec(ZONE, { zone: 1, tiles: h.conn.sim.world.rectTiles(5, 11, 20, 3) });
    await h.client.exec(CoreCommands.PlaceStructure, { key: 'power.coal', x: 30, y: 12 });
    // A builder may not step the game; the host may.
    expect((await g.client.exec(CoreCommands.Step, { ticks: 10 })).ok).toBe(false);
    const before = h.conn.sim.clock.tick;
    expect((await h.client.exec(CoreCommands.Step, { ticks: 24 * 24 })).ok).toBe(true);
    await g.client.exec(BUILD, { kind: 'road', tiles: road(g, 4, 30, 30) });
    await pause(h, [g]);
    expect(h.conn.sim.clock.tick).toBeGreaterThanOrEqual(before + 24 * 24);
    for (const p of [h, g]) {
      expect(p.conn.sim.world.surface.data[p.conn.sim.world.idx(20, 10)]).not.toBe(0);
      expect(p.conn.sim.world.surface.data[p.conn.sim.world.idx(20, 30)]).not.toBe(0);
    }
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());
    expect(g.client.state.late + h.client.state.late).toBe(0);
    // Every month digest both computed is equal (a Step reports one at its end), and no one was resynced.
    const ticks = common(h, g);
    expect(ticks.length).toBeGreaterThan(0);
    for (const t of ticks) expect(g.hashes.get(t)).toBe(h.hashes.get(t));
    expect(g.resynced).toEqual([]);
  }, 90000);

  it('a late joiner arrives while the game runs at Warp and stays identical', async () => {
    const r = await relay(dataDir());
    const { player: h, room } = await host(r);
    const g1 = await join(r, room, 'Ola');
    await h.client.exec(CoreCommands.SetSpeed, { speed: 4 });
    for (let k = 0; k < 4; k++) {
      await g1.client.exec(BUILD, { kind: 'road', tiles: road(g1, 4, 40, 6 + k * 4) });
      await sleep(80);
    }
    const tickBefore = h.conn.sim.clock.tick;
    const g2 = await join(r, room, 'Sam');
    // The game did not stop for the join.
    expect(h.client.state.speed).toBe(4);
    await h.client.exec(BUILD, { kind: 'road', tiles: road(h, 4, 40, 40) });
    await g2.client.exec(BUILD, { kind: 'road', tiles: road(g2, 4, 40, 44) });
    await sleep(300);
    await pause(h, [g1, g2]);
    expect(h.conn.sim.clock.tick).toBeGreaterThan(tickBefore);
    expect(g1.conn.sim.hash()).toBe(h.conn.sim.hash());
    expect(g2.conn.sim.hash()).toBe(h.conn.sim.hash());
    expect(g2.session.player).toBe(2);
    expect(g1.resynced.concat(g2.resynced)).toEqual([]);
  }, 90000);

  it('the host leaves: the game goes on with a new clock, and a newcomer matches the remaining guest', async () => {
    const r = await relay(dataDir());
    const { player: h, room } = await host(r);
    const g = await join(r, room, 'Ola');
    await g.client.exec(BUILD, { kind: 'road', tiles: road(g, 4, 40, 12) });
    await sleep(300);
    drop(h);
    await until('the guest to become the clock', () => g.session.isClock);
    const t0 = g.conn.sim.clock.tick;
    await until('the game to go on without the host', () => g.conn.sim.clock.tick > t0 + 30);
    const n = await join(r, room, 'Sam');
    const joinedAt = n.conn.sim.clock.tick;
    await n.client.exec(BUILD, { kind: 'road', tiles: road(n, 4, 40, 16) });
    await g.client.exec(BUILD, { kind: 'road', tiles: road(g, 4, 40, 20) });
    // The game runs at Sprint (nobody may pause it now): compare the month digests of both.
    await until('three common months', () => common(g, n, joinedAt).length >= 3, 20000);
    for (const t of common(g, n, joinedAt)) expect(n.hashes.get(t)).toBe(g.hashes.get(t));
    expect(n.resynced.concat(g.resynced)).toEqual([]);
    expect(n.client.state.late + g.client.state.late).toBe(0);
  }, 90000);

  it('the city outlives everyone: after a relay restart a new player joins from the stored snapshot and log', async () => {
    const dir = dataDir();
    let r = await relay(dir);
    const { player: h, room } = await host(r);
    const g = await join(r, room, 'Ola');
    await g.client.exec(BUILD, { kind: 'road', tiles: road(g, 4, 40, 12) });
    await sleep(400);
    await pause(h, [g]);
    drop(h);
    await until('the guest to become the clock', () => g.session.isClock);
    // A newcomer while the guest is the clock gets the guest's snapshot.
    const n = await join(r, room, 'Sam');
    expect(n.conn.sim.hash()).toBe(g.conn.sim.hash());
    // Commands while paused, after the latest stored snapshot: they live only in the room's log.
    await n.client.exec(BUILD, { kind: 'road', tiles: road(n, 4, 40, 16) });
    await g.client.exec(ZONE, { zone: 1, tiles: g.conn.sim.world.rectTiles(5, 17, 20, 3) });
    await settled([g, n]);
    expect(r.rooms.get(room.id)!.storedFrames).toBeGreaterThan(0);
    const expected = g.conn.sim.hash();
    expect(n.conn.sim.hash()).toBe(expected);
    drop(n);
    drop(g);
    await until('the room to empty', () => !r.rooms.has(room.id));
    await r.close();
    // A new relay process on the same data directory, with nobody online.
    r = await relay(dir);
    // The newcomer's own name is the first frame after the replay (it changes the city's player
    // list): its simulation must equal Ola's just before that frame.
    let replayed: string | null = null;
    const p = await join(r, room, 'Kim', undefined, (conn, msg) => {
      if (replayed === null && msg.t === 'frame' && msg.cmds.some((c) => c.name === 'core.setPlayer' && (c.payload as { name?: string }).name === 'Kim')) replayed = conn.sim.hash();
    });
    await until('the replay', () => replayed !== null);
    expect(p.conn.sim.world.surface.data[p.conn.sim.world.idx(20, 16)]).not.toBe(0);
    expect(p.conn.sim.clock.tick).toBe(g.conn.sim.clock.tick);
    expect(replayed).toBe(expected);
    expect(p.session.isClock).toBe(true);
    // Ola comes back as herself.
    const back = await join(r, room, 'Ola', 1, undefined, g.token);
    expect(back.session.player).toBe(1);
    await settled([p, back]);
    expect(back.conn.sim.hash()).toBe(p.conn.sim.hash());
  }, 90000);

  it('a forced divergence is found within a month and resynced', async () => {
    const r = await relay(dataDir());
    const { player: h, room } = await host(r);
    const g = await join(r, room, 'Ola');
    await pause(h, [g]);
    expect((await g.client.exec(CoreCommands.DebugDesync, { funds: 5000 })).ok).toBe(true);
    expect(g.conn.sim.hash()).not.toBe(h.conn.sim.hash());
    const start = h.conn.sim.clock.tick;
    await h.client.exec(CoreCommands.SetSpeed, { speed: 3 });
    await until('the resync', () => g.resynced.length > 0);
    expect(g.resynced[0]).toBe('desync');
    expect(h.conn.sim.clock.tick - start).toBeLessThanOrEqual(24 + 24);
    await pause(h, [g]);
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());
  }, 90000);

  it('the host loads a save into the room and the guest follows', async () => {
    const r = await relay(dataDir());
    const { player: h, room } = await host(r);
    const g = await join(r, room, 'Ola');
    await pause(h, [g]);
    await h.client.exec(BUILD, { kind: 'road', tiles: road(h, 2, 50, 7) });
    const saved = await h.client.exec(CoreCommands.Save, undefined);
    if (!saved.ok) throw new Error(saved.error);
    await g.client.exec(BUILD, { kind: 'road', tiles: road(g, 2, 50, 30) });
    await h.client.exec(CoreCommands.SetSpeed, { speed: 3 });
    await sleep(300);
    expect((await h.client.exec(CoreCommands.Load, saved.data)).ok).toBe(true);
    await until('the guest to follow the load', () => g.resynced.includes('load'));
    expect(h.session.isClock).toBe(true);
    // The game goes on from the loaded city.
    const t0 = h.conn.sim.clock.tick;
    await h.client.exec(CoreCommands.SetSpeed, { speed: 3 });
    await until('ticks after the load', () => h.conn.sim.clock.tick > t0 + 10);
    await pause(h, [g]);
    expect(g.conn.sim.world.surface.data[g.conn.sim.world.idx(20, 30)]).toBe(0);
    expect(g.conn.sim.world.surface.data[g.conn.sim.world.idx(20, 7)]).not.toBe(0);
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());
    // A builder cannot replace the city.
    expect((await g.client.exec(CoreCommands.NewGame, { size: 64 })).ok).toBe(false);
  }, 90000);
});
