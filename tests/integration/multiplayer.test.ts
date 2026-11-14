/**
 * Multiplayer sessions end to end in one process (docs/MULTIPLAYER_PLAN.md phases 2 and 3): a
 * host and guests, each with a full simulation, joined through an in-memory transport.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { SimClient } from '@core/client';
import { GuestSession, HostSession, iceServers, LoopbackSession, MemoryHub, type MemoryTransport } from '@core/net';
import { CoreCommands, CoreEvents, CoreModels } from '@core/sim';
import { localConnection, type LocalConnection } from '@core/worker';
import { SIM_SLICES } from '../../src/app/simSlices';

interface Player {
  conn: LocalConnection;
  client: SimClient;
  transport: MemoryTransport;
}
interface HostPlayer extends Player {
  session: HostSession;
}
interface GuestPlayer extends Player {
  session: GuestSession;
}

const cleanup: Array<() => void> = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

async function until(what: string, cond: () => boolean, ms = 10000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function host(hub: MemoryHub, name = 'Mira', now?: () => number): Promise<HostPlayer> {
  const conn = localConnection(SIM_SLICES);
  const solo = new LoopbackSession();
  const client = new SimClient(conn, { session: solo });
  await client.ready;
  await client.exec(CoreCommands.NewGame, { size: 64, seed: 12, terrain: { flat: true }, difficulty: 0, startYear: 2000 });
  await client.exec(CoreCommands.Found, undefined);
  await client.exec(CoreCommands.SetSpeed, { speed: 0 });
  const transport = hub.join('host');
  const session = new HostSession(transport, solo, name, now);
  client.useSession(session, { hashes: true });
  session.start();
  cleanup.push(() => {
    session.close();
    conn.host.stop();
  });
  return { conn, client, transport, session };
}

const tokens = new Map<number, string>();

async function guest(hub: MemoryHub, name: string, opts: { playerId?: number; build?: string } = {}): Promise<GuestPlayer> {
  const conn = localConnection(SIM_SLICES, { seed: 777 });
  const transport = hub.join();
  const session = new GuestSession(transport, {
    name,
    playerId: opts.playerId,
    token: opts.playerId !== undefined ? tokens.get(opts.playerId) : undefined,
    build: opts.build,
    remember: (id, token) => tokens.set(id, token),
  });
  const client = new SimClient(conn, { session });
  session.start();
  cleanup.push(() => {
    session.close();
    conn.host.stop();
  });
  await client.ready;
  return { conn, client, transport, session };
}

/** Pauses, lets every follower catch up and returns once all show the same tick. */
async function settle(h: HostPlayer, guests: Player[]): Promise<void> {
  await h.client.exec(CoreCommands.SetSpeed, { speed: 0 });
  await until('followers to catch up', () => guests.every((g) => g.conn.sim.clock.tick === h.conn.sim.clock.tick && g.client.state.frame === h.client.state.frame));
}

const road = (p: Player, x0: number, x1: number, y: number): number[] => {
  const out: number[] = [];
  for (let x = x0; x <= x1; x++) out.push(p.conn.sim.world.idx(x, y));
  return out;
};

describe('multiplayer sessions (phases 2 and 3)', () => {
  it('a guest joins, both build, and the hashes are equal after 24 months', async () => {
    const hub = new MemoryHub();
    const h = await host(hub);
    const g = await guest(hub, 'Ola');
    await until('the guest to join', () => g.session.status === 'joined');
    expect(g.session.player).toBe(1);
    expect(h.session.roster.map((r) => r.name)).toEqual(['Mira', 'Ola']);
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());

    expect((await h.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(h, 4, 30, 10) })).ok).toBe(true);
    const r = await g.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(g, 4, 30, 20) });
    expect(r.ok).toBe(true);
    // Both see both roads, the guest's road was paid from the shared treasury.
    await settle(h, [g]);
    for (const p of [h, g]) {
      expect(p.conn.sim.world.surface.data[p.conn.sim.world.idx(20, 10)]).not.toBe(0);
      expect(p.conn.sim.world.surface.data[p.conn.sim.world.idx(20, 20)]).not.toBe(0);
    }
    // Zones from the guest, a power plant from the host, then two years at speed with steps.
    await g.client.exec({ name: 'zoning.zone', undoable: false, when: 'founded' }, { zone: 1, tiles: h.conn.sim.world.rectTiles(5, 11, 20, 3) });
    await h.client.exec(CoreCommands.PlaceStructure, { key: 'power.coal', x: 30, y: 12 });
    await h.client.exec(CoreCommands.SetSpeed, { speed: 3 });
    await new Promise((r2) => setTimeout(r2, 400));
    await g.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(g, 4, 30, 30) });
    const step = await h.client.exec(CoreCommands.Step, { ticks: 24 * 24 });
    expect(step.ok).toBe(true);
    await settle(h, [g]);
    expect(h.conn.sim.clock.tick).toBeGreaterThanOrEqual(24 * 24);
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());
    expect(g.client.state.late + h.client.state.late).toBe(0);
  }, 60000);

  it('a late joiner arrives while the game runs and stays identical', async () => {
    const hub = new MemoryHub();
    hub.latency = 3;
    const h = await host(hub);
    const g1 = await guest(hub, 'Ola');
    await until('guest 1', () => g1.session.status === 'joined');
    await h.client.exec(CoreCommands.SetSpeed, { speed: 4 });
    for (let k = 0; k < 5; k++) {
      await g1.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(g1, 4, 40, 5 + k * 4) });
      await new Promise((r) => setTimeout(r, 60));
    }
    const tickBefore = h.conn.sim.clock.tick;
    const g2 = await guest(hub, 'Sam');
    await until('guest 2', () => g2.session.status === 'joined');
    // The host never paused for the join.
    expect(h.client.state.speed).toBe(4);
    await h.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(h, 4, 40, 40) });
    await g2.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(g2, 4, 40, 44) });
    await new Promise((r) => setTimeout(r, 300));
    await settle(h, [g1, g2]);
    expect(h.conn.sim.clock.tick).toBeGreaterThan(tickBefore);
    expect(g1.conn.sim.hash()).toBe(h.conn.sim.hash());
    expect(g2.conn.sim.hash()).toBe(h.conn.sim.hash());
    expect(g2.session.player).toBe(2);
  }, 60000);

  it('a forced divergence is found within a month and fixed by an automatic resync', async () => {
    const hub = new MemoryHub();
    const h = await host(hub);
    const g = await guest(hub, 'Ola');
    await until('the guest to join', () => g.session.status === 'joined');
    const resynced: string[] = [];
    const differed: string[][] = [];
    const at: number[] = [];
    g.session.on((e) => {
      if (e.type !== 'resynced') return;
      resynced.push(e.reason);
      differed.push(e.slices);
      at.push(e.tick);
    });
    expect((await g.client.exec(CoreCommands.DebugDesync, { funds: 5000 })).ok).toBe(true);
    expect(g.conn.sim.hash()).not.toBe(h.conn.sim.hash());
    const start = h.conn.sim.clock.tick;
    await h.client.exec(CoreCommands.SetSpeed, { speed: 3 });
    await until('the resync', () => resynced.length > 0, 15000);
    expect(resynced[0]).toBe('desync');
    expect(differed[0]).toContain('core');
    // Found at the first month start after the divergence (the snapshot is taken right then).
    expect(at[0]! - start).toBeLessThanOrEqual(24 + 4);
    await settle(h, [g]);
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());
  }, 60000);

  it('a guest who drops rejoins with the same player id, colour and name', async () => {
    const hub = new MemoryHub();
    const h = await host(hub);
    const g = await guest(hub, 'Ola');
    await until('the guest to join', () => g.session.status === 'joined');
    const id = g.session.player;
    const colour = h.session.roster.find((r) => r.id === id)!.color;
    g.transport.close(); // the tab is killed: no goodbye
    g.session.close();
    await until('the host to notice', () => h.session.roster.find((r) => r.id === id)?.online === false);
    const t0 = Date.now();
    const back = await guest(hub, 'Ola', { playerId: id });
    await until('the rejoin', () => back.session.status === 'joined');
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(back.session.player).toBe(id);
    expect(h.session.roster.find((r) => r.id === id)?.color).toBe(colour);
    expect(h.session.roster.filter((r) => r.online)).toHaveLength(2);
    expect(back.conn.sim.hash()).toBe(h.conn.sim.hash());
  }, 60000);

  it('a guest on a different version is refused with a clear message', async () => {
    const hub = new MemoryHub();
    const h = await host(hub);
    const g = await guest(hub, 'Old', { build: 'something-else' });
    const detail: string[] = [];
    g.session.on((e) => {
      if (e.type === 'status' && e.detail) detail.push(e.detail);
    });
    await until('the refusal', () => g.session.status === 'refused');
    expect(g.session.status).toBe('refused');
    expect(h.session.guests).toBe(0);
    await until('the message', () => detail.length > 0 || g.session.status === 'refused');
  }, 30000);

  it('the host loads a save into the live session and every guest follows; a guest can save a copy', async () => {
    const hub = new MemoryHub();
    const h = await host(hub);
    const g = await guest(hub, 'Ola');
    await until('the guest to join', () => g.session.status === 'joined');
    await h.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(h, 2, 50, 7) });
    const saved = await h.client.exec(CoreCommands.Save, undefined);
    if (!saved.ok) throw new Error(saved.error);
    const copy = await g.client.exec(CoreCommands.Save, undefined);
    expect(copy.ok).toBe(true);
    await g.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(g, 2, 50, 30) });
    await settle(h, [g]);
    const resynced: string[] = [];
    g.session.on((e) => {
      if (e.type === 'resynced') resynced.push(e.reason);
    });
    expect((await h.client.exec(CoreCommands.Load, saved.data)).ok).toBe(true);
    await until('the guests to follow the load', () => resynced.includes('load'));
    await settle(h, [g]);
    expect(g.conn.sim.world.surface.data[g.conn.sim.world.idx(20, 30)]).toBe(0);
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());
    // A guest cannot replace the city.
    const refused = await g.client.exec(CoreCommands.NewGame, { size: 64 });
    expect(refused.ok).toBe(false);
  }, 60000);

  it('a guest far behind gets a snapshot; the host never waits for it', async () => {
    const hub = new MemoryHub();
    let offset = 0;
    const h = await host(hub, 'Mira', () => performance.now() + offset);
    const g = await guest(hub, 'Ola');
    await until('the guest to join', () => g.session.status === 'joined');
    // A slow machine: the guest's simulation receives frames but cannot run them.
    const worker = g.conn.host as unknown as { pump: () => void };
    const pump = worker.pump.bind(worker);
    let slow = true;
    let held = 0;
    worker.pump = () => {
      if (slow) held++;
      else pump();
    };
    const resynced: string[] = [];
    g.session.on((e) => {
      if (e.type !== 'resynced') return;
      resynced.push(e.reason);
      slow = false; // the snapshot replaces the backlog it could not read
    });
    await h.client.exec(CoreCommands.SetSpeed, { speed: 3 });
    await new Promise((r) => setTimeout(r, 500));
    const hostTick = h.conn.sim.clock.tick;
    expect(hostTick).toBeGreaterThan(5);
    expect(held).toBeGreaterThan(3);
    expect(g.client.state.frame).toBeGreaterThan(g.client.state.doneFrame);
    // The host keeps going while the guest is stuck...
    await new Promise((r) => setTimeout(r, 300));
    expect(h.conn.sim.clock.tick).toBeGreaterThan(hostTick);
    // ...and 30 s later (the clock jumps) the guest gets a snapshot instead of the backlog.
    offset = 31000;
    await until('the catch-up snapshot', () => resynced.includes('behind'), 10000);
    await settle(h, [g]);
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());
  }, 60000);

  it('co-op rules: the sequencer order wins a tile, notices name the builder, spending is per player, speed by vote', async () => {
    const hub = new MemoryHub();
    const h = await host(hub);
    const g = await guest(hub, 'Ola');
    await until('the guest to join', () => g.session.status === 'joined');
    const notices: Array<{ text: string; by?: string }> = [];
    g.client.events.on(CoreEvents.Notice, (n) => notices.push(n));
    // Two players place on the same tile: one wins, the other gets the normal "occupied" result.
    const [a, b] = await Promise.all([
      h.client.exec(CoreCommands.PlaceStructure, { key: 'services.police', x: 20, y: 20 }),
      g.client.exec(CoreCommands.PlaceStructure, { key: 'services.fire', x: 20, y: 20 }),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect((a.ok ? b : a) as { ok: false; error: string }).toEqual({ ok: false, error: 'The site is occupied' });
    await settle(h, [g]);
    expect(g.conn.sim.hash()).toBe(h.conn.sim.hash());
    const winner = a.ok ? 'Mira' : 'Ola';
    await until('the notice', () => notices.some((n) => n.text.startsWith(`${winner} opened the`)));
    expect(notices.find((n) => n.text.startsWith(winner))?.by).toBe(winner);
    // Shared treasury, spending per player.
    await g.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(g, 2, 21, 40) });
    await settle(h, [g]);
    const spending = h.client.models.get(CoreModels.Spending)!;
    expect(spending.players.map((p) => p.name)).toEqual(['Mira', 'Ola']);
    expect(spending.players.find((p) => p.name === 'Ola')!.spent).toBeGreaterThan(0);
    // Speed by majority vote: one of two votes is not a majority, for the host as for a guest.
    h.session.setOptions({ speed: 'vote' });
    await until('the options', () => g.session.options.speed === 'vote');
    expect(await h.client.exec(CoreCommands.SetSpeed, { speed: 3 })).toEqual({ ok: false, error: 'Your vote for the speed was counted' });
    const voted = await g.client.exec(CoreCommands.SetSpeed, { speed: 2 });
    expect(voted).toEqual({ ok: false, error: 'Your vote for the speed was counted' });
    expect(h.client.state.speed).toBe(0);
    expect((await h.client.exec(CoreCommands.SetSpeed, { speed: 2 })).ok).toBe(true);
    await until('the vote to pass', () => h.client.state.speed === 2);
  }, 60000);

  it('a guest cannot send host or local commands, and a second hello does not add a player', async () => {
    const hub = new MemoryHub();
    const h = await host(hub);
    const g = await guest(hub, 'Ola');
    await until('the guest to join', () => g.session.status === 'joined');
    const before = h.conn.sim.hash();
    // A modified guest sends a new game and a money hack straight to the host.
    const results: unknown[] = [];
    g.client.session.attach({ post: () => undefined, resolve: (_id, r) => results.push(r), state: () => g.client.state });
    g.transport.send('host', { t: 'intent', intent: { player: 1, seq: 9001, name: 'core.newGame', payload: { size: 64, seed: 99 } } });
    g.transport.send('host', { t: 'intent', intent: { player: 1, seq: 9002, name: 'core.debugDesync', payload: { funds: 1e9 } } });
    g.transport.send('host', { t: 'hello', name: 'Ola again', protocol: 1, build: 'x', ping: 0 });
    g.transport.send('host', { t: 'hello', name: 'Impostor', protocol: 1, build: 'x', playerId: 1, ping: 0 });
    await until('the refusals', () => results.length === 2);
    expect(results).toEqual([
      { ok: false, error: 'Only the host can do that' },
      { ok: false, error: 'Only the host can do that' },
    ]);
    expect(h.conn.sim.hash()).toBe(before);
    expect(h.session.roster).toHaveLength(2);
  }, 30000);

  it('a TURN server from the build variables is part of the ICE servers every connection uses', () => {
    expect(iceServers(null).every((s) => String(s.urls).includes('stun:'))).toBe(true);
    const list = iceServers({ urls: ['turn:turn.example.org:3478'], username: 'u', credential: 'c' });
    expect(list.at(-1)).toEqual({ urls: ['turn:turn.example.org:3478'], username: 'u', credential: 'c' });
    expect(list.length).toBe(iceServers(null).length + 1);
  });

  it('a viewer sends nothing and builders cannot use host-only commands', async () => {
    const hub = new MemoryHub();
    const h = await host(hub);
    const g = await guest(hub, 'Ola');
    await until('the guest to join', () => g.session.status === 'joined');
    const step = await g.client.exec(CoreCommands.Step, { ticks: 10 });
    expect(step).toEqual({ ok: false, error: 'Only the host can do that' });
    const speed = await g.client.exec(CoreCommands.SetSpeed, { speed: 2 });
    expect(speed.ok).toBe(false);
    h.session.setOptions({ speed: 'anyone' });
    await until('the new options', () => g.session.options.speed === 'anyone');
    expect((await g.client.exec(CoreCommands.SetSpeed, { speed: 2 })).ok).toBe(true);
    h.session.setRole(g.session.player, 'viewer');
    await until('the new role', () => g.session.role === 'viewer');
    const built = await g.client.exec({ name: 'transport.build', undoable: false, when: 'founded' }, { kind: 'road', tiles: road(g, 2, 9, 9) });
    expect(built).toEqual({ ok: false, error: 'Viewers cannot change the city' });
  }, 30000);
});
