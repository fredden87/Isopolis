/**
 * The city server's co-op rules, end to end (docs/MULTIPLAYER_SERVER_PLAN.md step 2.9): the scenarios
 * of the old lockstep suite (tests/integration/multiplayer.test.ts) that still mean something with
 * an authoritative server, plus what only a server has: roles checked on the server, per-player
 * undo, the queue, per-address and socket limits, rate-limit strikes and malformed frames.
 *
 * Clients are the browser's own `ServerSession` + `SimClient` over a `ws` socket (serverHarness.ts).
 * Where the session is too polite (it refuses a viewer's command before the server sees it, it never
 * sends a bad frame) a raw `ws` socket speaks the wire format of `core/net/wire.ts` by hand.
 */
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { SimClient } from '@core/client';
import type { CommandResult } from '@core/bus/commands';
import { BUILD_ID } from '@core/net/build';
import type { ServerEvent } from '@core/net/serverSession';
import {
  decodeServer,
  encodeClient,
  ERROR_CODE,
  MSG,
  PROTOCOL_VERSION,
  REFUSE_CODE,
  Writer,
  type ClientMsg,
  type ServerMsg,
  type Welcome,
} from '@core/net/wire';
import { CoreCommands, CoreEvents, CoreModels, type Notice } from '@core/sim';
import { BudgetCommands } from '@features/budget/contracts';
import { DisastersCommands } from '@features/disasters/contracts';
import { TransportCommands } from '@features/transport/contracts';
import { ZoningCommands } from '@features/zoning/contracts';
import type { CitySettings } from '../../server/city';
import { joinPlayer, layerOf, memoryStorage, startServer, until, type TestPlayer, type TestServer } from './serverHarness';

type StartOptions = NonNullable<Parameters<typeof startServer>[0]>;

/** A flat map, so tests can build anywhere. */
const FLAT = { size: 64, seed: 7, terrain: { flat: true }, difficulty: 0 };
const SIZE = 64;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Server options for a test: the flat city, every test client shares 127.0.0.1 (so the per-address
 * limit is lifted) and a lost place is held for one second only. `city` overrides the city settings
 * (note that a `cities` option replaces the harness's whole default).
 */
function cfg(city: Partial<Omit<CitySettings, 'id' | 'workerFile' | 'store' | 'log'>> = {}, rest: StartOptions = {}): StartOptions {
  return { cities: { city: { newGame: FLAT, maxPerAddress: 32, holdMs: 1000, ...city } }, ...rest };
}

// ---------------------------------------------------------------- lifecycle

const servers: TestServer[] = [];
const players: TestPlayer[] = [];
const raws: Raw[] = [];

async function boot(options: StartOptions = cfg()): Promise<TestServer> {
  const s = await startServer(options);
  servers.push(s);
  return s;
}

async function join(server: TestServer, name: string, o: Parameters<typeof joinPlayer>[2] = {}): Promise<TestPlayer> {
  const p = await joinPlayer(server, name, o);
  players.push(p);
  return p;
}

/** A session that has not connected yet (refusals reject `connect()`). */
async function prepare(server: TestServer, name: string, o: Parameters<typeof joinPlayer>[2] = {}): Promise<TestPlayer> {
  const p = await joinPlayer(server, name, { ...o, connect: false });
  players.push(p);
  return p;
}

afterEach(async () => {
  for (const p of players.splice(0)) p.session.leave();
  for (const r of raws.splice(0)) r.ws.terminate();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

// ---------------------------------------------------------------- a raw client

/** A raw `ws` socket speaking the wire format: no session politeness. */
class Raw {
  readonly msgs: ServerMsg[] = [];
  closed: { code: number; reason: string } | null = null;
  /** Frames that could not be decoded, and text frames. */
  bad = 0;
  private seq = 5000;

  constructor(readonly ws: WebSocket) {
    ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (!isBinary) {
        this.bad++;
        return;
      }
      const b = data as Buffer;
      try {
        this.msgs.push(decodeServer(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)));
      } catch {
        this.bad++;
      }
    });
    ws.on('close', (code: number, reason: Buffer) => {
      this.closed = { code, reason: reason.toString() };
    });
    ws.on('error', () => undefined);
  }

  send(m: ClientMsg | Uint8Array): void {
    this.ws.send(m instanceof Uint8Array ? m : encodeClient(m));
  }

  of<T extends ServerMsg['t']>(t: T): Array<Extract<ServerMsg, { t: T }>> {
    return this.msgs.filter((m): m is Extract<ServerMsg, { t: T }> => m.t === t);
  }

  welcome(): Welcome | null {
    const w = this.of('welcome');
    const last = w[w.length - 1];
    return last ?? null;
  }

  async waitClose(ms = 5000): Promise<{ code: number; reason: string }> {
    await until(() => this.closed !== null, ms, 'the socket to close');
    return this.closed!;
  }

  /** Joins a city and waits for the welcome (or the refusal). */
  async join(name: string, o: { city?: string; owner?: string } = {}): Promise<this> {
    const welcomes = this.of('welcome').length;
    const refusals = this.of('refuse').length;
    this.send({ t: 'join', city: o.city ?? 'main', name, owner: o.owner ?? '' });
    await until(() => this.of('welcome').length > welcomes || this.of('refuse').length > refusals || this.closed !== null, 10000, 'the welcome');
    return this;
  }

  /** Sends a command and waits for its result. */
  async cmd(name: string, payload: unknown): Promise<CommandResult<unknown>> {
    const seq = this.seq++;
    this.send({ t: 'cmd', seq, name, payload });
    await until(() => this.of('result').some((m) => m.seq === seq), 10000, `the result of ${name}`);
    return this.of('result').find((m) => m.seq === seq)!.result;
  }
}

async function openRaw(server: TestServer, o: { hello?: boolean; origin?: string } = {}): Promise<Raw> {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/mp`, { origin: o.origin ?? server.base.slice(0, -1) });
  const raw = new Raw(ws);
  raws.push(raw);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
    ws.once('unexpected-response', (req, res) => {
      req.destroy();
      reject(new Error(`HTTP ${res.statusCode}`));
    });
  });
  if (o.hello !== false) raw.send({ t: 'hello', protocol: PROTOCOL_VERSION, build: BUILD_ID });
  return raw;
}

async function rawJoin(server: TestServer, name: string, o: { city?: string; owner?: string } = {}): Promise<Raw> {
  const raw = await openRaw(server);
  await raw.join(name, o);
  if (!raw.welcome()) throw new Error(`${name} was not welcomed: ${JSON.stringify(raw.of('refuse'))}`);
  return raw;
}

/** HTTP status of a WebSocket upgrade that is refused (or 101 when it succeeds). */
function upgradeStatus(server: TestServer): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/mp`, { origin: server.base.slice(0, -1) });
    raws.push(new Raw(ws));
    ws.once('open', () => resolve(101));
    ws.once('error', () => resolve(0));
    ws.once('unexpected-response', (req, res) => {
      req.destroy();
      resolve(res.statusCode ?? 0);
    });
  });
}

// ---------------------------------------------------------------- helpers

/** Founds the city (the owner) and pauses it, so nothing moves under the test. */
async function found(owner: TestPlayer): Promise<void> {
  expect((await owner.client.exec(CoreCommands.Found, undefined)).ok).toBe(true);
  expect((await owner.client.exec(CoreCommands.SetSpeed, { speed: 0 })).ok).toBe(true);
  await until(() => owner.client.state.speed === 0, 5000, 'the pause');
}

/** Every client shows the same, unchanging tick (the city is paused and the last diff has arrived). */
async function settle(...ps: TestPlayer[]): Promise<void> {
  let last = -1;
  let since = 0;
  await until(
    () => {
      const ticks = ps.map((p) => p.client.state.tick);
      const t = ticks[0]!;
      if (!ticks.every((x) => x === t) || t !== last) {
        last = t;
        since = Date.now();
        return false;
      }
      return Date.now() - since > 300;
    },
    20000,
    'a settled city',
  );
}

function sameWorld(a: SimClient, b: SimClient): void {
  expect([...b.world.layers.keys()].sort()).toEqual([...a.world.layers.keys()].sort());
  for (const id of a.world.layers.keys()) {
    if (layerOf(a, id).join() !== layerOf(b, id).join()) throw new Error(`layer ${id} differs between the two clients`);
  }
  const structures = (c: SimClient): string => JSON.stringify([...c.world.structures.values()].sort((p, q) => p.id - q.id));
  expect(structures(b)).toBe(structures(a));
  expect(b.state.tick).toBe(a.state.tick);
  expect(b.state.funds).toBe(a.state.funds);
}

const rowTiles = (y: number, x0: number, x1: number): number[] => {
  const out: number[] = [];
  for (let x = x0; x <= x1; x++) out.push(y * SIZE + x);
  return out;
};

const road = (p: TestPlayer, y: number, x0 = 10, x1 = 29): Promise<CommandResult<{ built: number }>> =>
  p.client.exec(TransportCommands.Build, { kind: 'road', tiles: rowTiles(y, x0, x1) });
const zone = (p: TestPlayer, y: number, kind = 1): Promise<CommandResult<{ zoned: number }>> =>
  p.client.exec(ZoningCommands.Zone, { zone: kind, tiles: rowTiles(y, 10, 29) });

function noticesOf(p: TestPlayer): string[] {
  const out: string[] = [];
  p.session.on((e: ServerEvent) => {
    if (e.type === 'notice') out.push(e.text);
  });
  return out;
}

function failure(r: CommandResult<unknown>): string {
  if (r.ok) throw new Error('the command was expected to fail');
  return r.error;
}

/** Simulates a killed tab: the connection drops and the page never retries (as a closed page would). */
function killTab(p: TestPlayer): void {
  (p.session as unknown as { left: boolean }).left = true;
  p.session.close(); // no more pings
  p.links[0]!.close('tab killed');
}

// ---------------------------------------------------------------- tests

describe('city server co-op: building together', () => {
  it('two players join and build, and both see the same layers and structures', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    expect(a.session.role).toBe('owner');
    expect(b.session.role).toBe('builder');
    expect([a.session.player, b.session.player]).toEqual([0, 1]);
    expect(a.session.color).not.toBe(b.session.color);
    await until(() => a.session.roster.length === 2 && b.session.roster.length === 2, 5000, 'the roster');
    expect(a.session.roster.map((r) => r.name)).toEqual(['Anna', 'Bo']);
    expect(a.session.roster.every((r) => r.online)).toBe(true);
    expect(a.session.roster.find((r) => r.id === b.session.player)?.color).toBe(b.session.color);

    await found(a);
    expect((await road(a, 32)).ok).toBe(true);
    expect((await zone(b, 33)).ok).toBe(true);
    expect((await a.client.exec(CoreCommands.PlaceStructure, { key: 'power.coal', x: 40, y: 20 })).ok).toBe(true);
    await settle(a, b);
    sameWorld(a.client, b.client);
    expect(layerOf(a.client, 'zoning.zone')[33 * SIZE + 12]).toBe(1);
    expect(a.client.world.structures.size).toBeGreaterThan(0);
  });

  it('a late joiner arrives while the city runs at Warp and stays equal', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    expect((await a.client.exec(CoreCommands.Found, undefined)).ok).toBe(true);
    expect((await a.client.exec(CoreCommands.SetSpeed, { speed: 4 })).ok).toBe(true);
    for (let k = 0; k < 5; k++) {
      expect((await road(b, 5 + k * 4, 4, 40)).ok).toBe(true);
      await sleep(40);
    }
    const tickBefore = a.client.state.tick;
    const c = await join(server, 'Cy');
    // The city never paused for the join, and the newcomer is a builder with the next id.
    expect(a.client.state.speed).toBe(4);
    expect(c.session.role).toBe('builder');
    expect(c.session.player).toBe(2);
    expect((await road(a, 40, 4, 40)).ok).toBe(true);
    expect((await road(c, 44, 4, 40)).ok).toBe(true);
    await sleep(300);
    expect(a.client.state.tick).toBeGreaterThan(tickBefore);
    expect((await a.client.exec(CoreCommands.SetSpeed, { speed: 0 })).ok).toBe(true);
    await settle(a, b, c);
    sameWorld(a.client, b.client);
    sameWorld(a.client, c.client);
  }, 60000);

  it('a vanished player resumes as the same player, with their undo history, and others hear it', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const heard = noticesOf(a);
    const b = await join(server, 'Bo');
    await found(a);
    expect((await road(b, 32)).ok).toBe(true);
    const { player, color } = b.session;
    let lost = false;
    b.session.on((e) => {
      if (e.type === 'status' && e.status === 'lost') lost = true;
    });
    b.session.dropForTest();
    await until(() => lost && b.session.status === 'joined', 15000, 'the resume');
    expect(b.session.player).toBe(player);
    expect(b.session.color).toBe(color);
    expect(b.session.role).toBe('builder');
    await until(() => a.session.roster.find((r) => r.id === player)?.online === true && a.session.roster.length === 2, 5000, 'the roster');
    expect(a.session.roster.find((r) => r.id === player)?.name).toBe('Bo');
    expect(heard.some((t) => t === 'Bo joined')).toBe(true);
    expect(heard.some((t) => t === 'Bo left')).toBe(true);
    // The road is still theirs to undo: the server kept their place, history and spending.
    expect((await b.client.exec(CoreCommands.Undo, undefined)).ok).toBe(true);
    await settle(a, b);
    expect(layerOf(a.client, 'surface')[32 * SIZE + 20]).toBe(0);
  });

  it('a reloaded tab resumes from the stored place token, and the roster shows one Bo', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const session = memoryStorage();
    const local = memoryStorage();
    const b = await join(server, 'Bo', { session, local });
    await found(a);
    expect((await road(b, 32)).ok).toBe(true);
    const { player, color } = b.session;
    killTab(b);
    await until(() => a.session.roster.find((r) => r.id === player)?.online === false, 5000, 'the server to notice');
    const t0 = Date.now();
    const again = await join(server, 'Bo', { session, local });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(again.session.player).toBe(player);
    expect(again.session.color).toBe(color);
    expect(again.session.role).toBe('builder');
    await until(() => a.session.roster.filter((r) => r.online).length === 2, 5000, 'two players online');
    expect(a.session.roster.filter((r) => r.name === 'Bo')).toHaveLength(1);
    expect(server.mp.cities.get('main')!.clientCount).toBe(2);
    expect((await again.client.exec(CoreCommands.Undo, undefined)).ok).toBe(true);
    await settle(a, again);
    sameWorld(a.client, again.client);
  });

  it('a place is held only for the hold time: after it a returning page joins as a new player', async () => {
    const server = await boot(cfg({ holdMs: 300 }));
    const a = await join(server, 'Anna');
    const session = memoryStorage();
    const local = memoryStorage();
    const b = await join(server, 'Bo', { session, local });
    const oldId = b.session.player;
    await until(() => a.session.roster.length === 2, 5000, 'Bo in the roster');
    killTab(b);
    await until(() => a.session.roster.length === 1, 5000, 'the place to be freed');
    const again = await join(server, 'Bo', { session, local });
    expect(again.session.role).toBe('builder');
    expect(again.session.player).not.toBe(oldId);
    await until(() => a.session.roster.some((r) => r.id === again.session.player && r.name === 'Bo'), 5000, 'the new roster entry');
  });

  it('names are cleaned and made unique', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'ANNA');
    const raw = await rawJoin(server, 'B\u0007o\u0000b');
    const blank = await rawJoin(server, '   ');
    await until(() => a.session.roster.length === 4, 5000, 'four players');
    const name = (id: number): string | undefined => a.session.roster.find((r) => r.id === id)?.name;
    expect(name(a.session.player)).toBe('Anna');
    expect(name(b.session.player)).toBe('ANNA 2');
    expect(name(raw.welcome()!.player)).toBe('Bob');
    expect(name(blank.welcome()!.player)).toBe(`Player ${blank.welcome()!.player + 1}`);
    const long = await rawJoin(server, 'x'.repeat(60));
    await until(() => a.session.roster.some((r) => r.id === long.welcome()!.player), 5000, 'the long name');
    expect(name(long.welcome()!.player)).toBe('x'.repeat(24));
  });

  it('refuses a page of another version, and nobody joins', async () => {
    const server = await boot();
    const old = await prepare(server, 'Old page', { build: 'other' });
    await expect(old.session.connect()).rejects.toThrow(/reload/i);
    expect(old.session.status).toBe('refused');
    // A raw page of another protocol is refused the same way and closed.
    const raw = await openRaw(server, { hello: false });
    raw.send({ t: 'hello', protocol: PROTOCOL_VERSION - 1, build: BUILD_ID });
    await raw.waitClose();
    expect(raw.of('refuse')[0]?.code).toBe(REFUSE_CODE.VERSION);
    expect(server.mp.cities.get('main')!.clientCount).toBe(0);
  });

  it('refuses a join to a city that does not exist, and a resume of an unknown place keeps the socket', async () => {
    const server = await boot();
    const raw = await openRaw(server);
    await raw.join('Lost', { city: 'f'.repeat(32) });
    expect(raw.of('refuse')[0]?.code).toBe(REFUSE_CODE.NO_CITY);
    await raw.waitClose();

    const other = await openRaw(server);
    other.send({ t: 'resume', city: 'main', token: 'nope' });
    await until(() => other.of('refuse').length === 1, 5000, 'the refusal');
    expect(other.of('refuse')[0]?.code).toBe(REFUSE_CODE.RESUME);
    // The same connection may join instead (that is what the session does).
    await other.join('Fresh');
    expect(other.welcome()?.role).toBe('owner');
    expect(other.closed).toBeNull();
  });
});

describe('city server co-op: roles and rules, enforced by the server', () => {
  it('a viewer cannot build: the refusal comes from the server', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    await found(a);
    const raw = await rawJoin(server, 'Rae');
    expect(raw.welcome()?.role).toBe('builder');
    const tiles = rowTiles(33, 10, 29);
    expect((await raw.cmd('zoning.zone', { zone: 1, tiles })).ok).toBe(true);

    a.session.setRole(raw.welcome()!.player, 'viewer');
    await until(() => raw.welcome()?.role === 'viewer', 5000, 'the new role');
    const refused = await raw.cmd('zoning.zone', { zone: 2, tiles: rowTiles(35, 10, 29) });
    expect(refused).toEqual({ ok: false, error: 'Viewers cannot change the city' });
    expect(await raw.cmd('transport.build', { kind: 'road', tiles: rowTiles(36, 10, 29) })).toEqual({ ok: false, error: 'Viewers cannot change the city' });
    expect(await raw.cmd('core.placeStructure', { key: 'power.coal', x: 40, y: 20 })).toEqual({ ok: false, error: 'Viewers cannot change the city' });
    await settle(a);
    expect(layerOf(a.client, 'zoning.zone')[35 * SIZE + 12]).toBe(0);
    expect(layerOf(a.client, 'surface')[36 * SIZE + 12]).toBe(0);

    // A viewer still chats, and the roster says so.
    raw.send({ t: 'chat', text: 'just watching' });
    const heard: string[] = [];
    a.session.on((e) => {
      if (e.type === 'chat') heard.push(e.text);
    });
    await until(() => heard.includes('just watching'), 5000, 'the viewer to be heard');
    expect(a.session.roster.find((r) => r.id === raw.welcome()!.player)?.role).toBe('viewer');

    a.session.setRole(raw.welcome()!.player, 'builder');
    await until(() => raw.welcome()?.role === 'builder', 5000, 'the builder role back');
    expect((await raw.cmd('zoning.zone', { zone: 2, tiles: rowTiles(35, 10, 29) })).ok).toBe(true);
  });

  it('the session itself refuses a viewer before the command leaves the page', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    a.session.setRole(b.session.player, 'viewer');
    await until(() => b.session.role === 'viewer', 5000, 'the new role');
    expect(await road(b, 36)).toEqual({ ok: false, error: 'Viewers cannot change the city' });
  });

  it('a builder cannot send host commands or owner-only commands', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    const before = a.client.state.tick;
    expect(failure(await b.client.exec(CoreCommands.NewGame, { size: 64 }))).toBe("Only the city's owner can replace the city");
    expect(failure(await b.client.exec(CoreCommands.Step, { ticks: 10 }))).toBe("Only the city's owner can do that");
    expect(failure(await b.client.exec(DisastersCommands.SetEnabled, { kind: 'all', on: true }))).toBe("Only the city's owner can do that");
    // core.load on the wire (File ▸ Load uploads over HTTP, so a raw frame is the only way to try it).
    const raw = await rawJoin(server, 'Rae');
    expect(await raw.cmd('core.load', {})).toEqual({ ok: false, error: "Only the city's owner can replace the city" });
    expect(await raw.cmd('core.newGame', { size: 64 })).toEqual({ ok: false, error: "Only the city's owner can replace the city" });
    // Finance and disasters follow the city's options, which are the owner's to change.
    expect(failure(await b.client.exec(BudgetCommands.IssueBond, undefined))).toMatch(/owner can manage bonds/);
    expect(failure(await b.client.exec(BudgetCommands.SetOrdinance, { key: 'x', on: true }))).toMatch(/owner can manage bonds/);
    expect(failure(await b.client.exec(DisastersCommands.Trigger, { kind: 'fire' }))).toMatch(/owner can start disasters/);

    a.session.setOptions({ finance: 'builders', disasters: true });
    await until(() => b.session.options.finance === 'builders' && b.session.options.disasters, 5000, 'the new options');
    const bond = await b.client.exec(BudgetCommands.IssueBond, undefined);
    expect(bond.ok || !/owner/.test(bond.error)).toBe(true);
    const fire = await b.client.exec(DisastersCommands.Trigger, { kind: 'fire' });
    expect(fire.ok || !/owner/.test(fire.error)).toBe(true);
    // The owner-only ones stay owner-only whatever the options.
    expect(failure(await b.client.exec(CoreCommands.Step, { ticks: 10 }))).toBe("Only the city's owner can do that");
    expect(failure(await b.client.exec(DisastersCommands.SetEnabled, { kind: 'all', on: true }))).toBe("Only the city's owner can do that");

    // The owner may step the city, and nothing of the builders' attempts moved it before.
    expect(a.client.state.tick).toBe(before);
    expect((await a.client.exec(CoreCommands.Step, { ticks: 5 })).ok).toBe(true);
    await until(() => a.client.state.tick >= before + 5, 5000, 'the step');
  });

  it('core.setPlayer is refused for everyone and core.debugDesync is not available', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    const funds = a.client.state.funds;
    for (const p of [a, b]) {
      expect(failure(await p.client.exec(CoreCommands.SetPlayer, { id: 7, name: 'Hacker' }))).toBe('Only the city server can do that');
      expect(failure(await p.client.exec(CoreCommands.DebugDesync, { funds: 100000 }))).toBe('That command is not available on the city server');
    }
    await sleep(250);
    expect(a.client.state.funds).toBe(funds);
    expect(JSON.stringify(a.client.models.get(CoreModels.Spending) ?? {})).not.toContain('Hacker');
  });

  it('per-player undo: you undo your own last build and nothing else', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    const baseSurface = layerOf(a.client, 'surface');
    const baseZone = layerOf(a.client, 'zoning.zone');
    expect((await road(a, 32)).ok).toBe(true);
    expect((await zone(b, 34)).ok).toBe(true);
    await settle(a, b);
    expect(layerOf(a.client, 'surface').join()).not.toBe(baseSurface.join());
    expect(layerOf(a.client, 'zoning.zone')[34 * SIZE + 12]).toBe(1);

    // Anna's undo removes her road and leaves Bo's zone.
    expect((await a.client.exec(CoreCommands.Undo, undefined)).ok).toBe(true);
    await settle(a, b);
    for (const p of [a, b]) {
      expect(layerOf(p.client, 'surface').join()).toBe(baseSurface.join());
      expect(layerOf(p.client, 'zoning.zone')[34 * SIZE + 12]).toBe(1);
    }
    // She has nothing more to undo (Bo's build is not hers).
    expect(failure(await a.client.exec(CoreCommands.Undo, undefined))).toBe('Nothing of yours to undo');
    expect(layerOf(a.client, 'zoning.zone')[34 * SIZE + 12]).toBe(1);
    // Bo's own undo works, and brings the zone layer back.
    expect((await b.client.exec(CoreCommands.Undo, undefined)).ok).toBe(true);
    await settle(a, b);
    expect(layerOf(a.client, 'zoning.zone').join()).toBe(baseZone.join());
    sameWorld(a.client, b.client);
  });

  it('the tile conflict: arrival order wins, and both players see the same result', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    const at = (c: SimClient, key: string): number => [...c.world.structures.values()].filter((s) => s.key === key).length;

    // Anna's command arrives first and wins the tile.
    const pa = a.client.exec(CoreCommands.PlaceStructure, { key: 'services.police', x: 20, y: 20 });
    await sleep(40);
    const pb = b.client.exec(CoreCommands.PlaceStructure, { key: 'services.fire', x: 20, y: 20 });
    const [ra, rb] = await Promise.all([pa, pb]);
    expect(ra.ok).toBe(true);
    expect(rb).toEqual({ ok: false, error: 'The site is occupied' });

    // Bo's arrives first on another tile, so Bo wins it: the order, not the player, decides.
    const qb = b.client.exec(CoreCommands.PlaceStructure, { key: 'services.police', x: 30, y: 30 });
    await sleep(40);
    const qa = a.client.exec(CoreCommands.PlaceStructure, { key: 'services.fire', x: 30, y: 30 });
    const [rb2, ra2] = await Promise.all([qb, qa]);
    expect(rb2.ok).toBe(true);
    expect(ra2).toEqual({ ok: false, error: 'The site is occupied' });

    // A true race: exactly one wins.
    const [r1, r2] = await Promise.all([
      a.client.exec(CoreCommands.PlaceStructure, { key: 'services.police', x: 40, y: 40 }),
      b.client.exec(CoreCommands.PlaceStructure, { key: 'services.fire', x: 40, y: 40 }),
    ]);
    expect([r1.ok, r2.ok].sort()).toEqual([false, true]);
    expect(failure(r1.ok ? r2 : r1)).toBe('The site is occupied');

    await settle(a, b);
    sameWorld(a.client, b.client);
    expect(at(a.client, 'services.police') + at(a.client, 'services.fire')).toBe(3);
    expect(at(b.client, 'services.police') + at(b.client, 'services.fire')).toBe(3);
  });

  it('spending is per player and notices name the builder', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    const notices: Notice[] = [];
    a.client.events.on(CoreEvents.Notice, (n) => notices.push(n));
    expect((await b.client.exec(CoreCommands.PlaceStructure, { key: 'services.police', x: 20, y: 20 })).ok).toBe(true);
    await until(() => notices.some((n) => n.text.startsWith('Bo opened the')), 5000, 'the notice');
    expect(notices.find((n) => n.text.startsWith('Bo'))?.by).toBe('Bo');

    expect((await b.client.exec(TransportCommands.Build, { kind: 'road', tiles: rowTiles(40, 2, 21) })).ok).toBe(true);
    await settle(a, b);
    // Read models reach clients at most twice a second (server/diffMerge.ts MODELS_MS).
    for (const p of [a, b]) await until(() => (p.client.models.get(CoreModels.Spending)?.players.length ?? 0) === 2, 5000, 'the spending of both');
    for (const p of [a, b]) {
      const spending = p.client.models.get(CoreModels.Spending)!;
      expect(spending.players.map((s) => s.name)).toEqual(['Anna', 'Bo']);
      expect(spending.players.find((s) => s.name === 'Bo')!.spent).toBeGreaterThan(0);
      expect(spending.players.find((s) => s.name === 'Anna')!.spent).toBe(0);
    }
    // Anna builds too, and her own line moves.
    expect((await road(a, 45)).ok).toBe(true);
    await until(() => (a.client.models.get(CoreModels.Spending)?.players.find((s) => s.name === 'Anna')?.spent ?? 0) > 0, 5000, "Anna's spending");
  });

  it('the owner replaces and reloads the city for everyone, and a builder can still save a copy', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    expect((await road(a, 7, 2, 50)).ok).toBe(true);
    const saved = await a.client.exec(CoreCommands.Save, undefined);
    if (!saved.ok) throw new Error(saved.error);
    expect((await road(b, 30, 2, 50)).ok).toBe(true);
    expect((await b.client.exec(CoreCommands.Save, undefined)).ok).toBe(true);
    await settle(a, b);
    expect(layerOf(b.client, 'surface')[30 * SIZE + 20]).not.toBe(0);

    const reasons: string[] = [];
    b.client.onSnapshot((r) => reasons.push(r));
    expect((await a.client.exec(CoreCommands.Load, saved.data)).ok).toBe(true);
    await until(() => reasons.includes('load'), 10000, 'the load to reach Bo');
    await settle(a, b);
    expect(layerOf(b.client, 'surface')[30 * SIZE + 20]).toBe(0);
    expect(layerOf(b.client, 'surface')[7 * SIZE + 20]).not.toBe(0);
    sameWorld(a.client, b.client);

    // Bo cannot replace the city; Anna can, and Bo is given the new city whole.
    expect(failure(await b.client.exec(CoreCommands.NewGame, { size: 64, seed: 3 }))).toBe("Only the city's owner can replace the city");
    expect((await a.client.exec(CoreCommands.NewGame, { size: 64, seed: 3, terrain: { flat: true } })).ok).toBe(true);
    await until(() => reasons.includes('new'), 10000, 'the new city to reach Bo');
    await settle(a, b);
    expect(b.client.state.founded).toBe(false);
    expect(layerOf(b.client, 'surface')[7 * SIZE + 20]).toBe(0);
    sameWorld(a.client, b.client);
    expect(b.session.status).toBe('joined');
  }, 60000);
});

describe('city server co-op: speed, options, chat and cursors', () => {
  it('speed by vote: a majority changes the speed, a single vote does not', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    const heard = noticesOf(b);
    a.session.setOptions({ speed: 'vote' });
    await until(() => b.session.options.speed === 'vote' && a.session.options.speed === 'vote', 5000, 'the options');
    const counted = { ok: false, error: 'Your vote for the speed was counted' };
    expect(await a.client.exec(CoreCommands.SetSpeed, { speed: 3 })).toEqual(counted);
    expect(await b.client.exec(CoreCommands.SetSpeed, { speed: 2 })).toEqual(counted);
    await sleep(250);
    expect(a.client.state.speed).toBe(0);
    expect((await a.client.exec(CoreCommands.SetSpeed, { speed: 2 })).ok).toBe(true);
    await until(() => a.client.state.speed === 2 && b.client.state.speed === 2, 5000, 'the vote to pass');
    expect(heard.some((t) => /voted/.test(t))).toBe(true);
    // The votes were spent: a lone new vote does not move it again.
    expect(await b.client.exec(CoreCommands.SetSpeed, { speed: 4 })).toEqual(counted);
    await sleep(250);
    expect(a.client.state.speed).toBe(2);
    // A vote for a speed that does not exist is refused.
    const bad = await b.client.exec(CoreCommands.SetSpeed, { speed: 4.5 });
    expect(bad.ok).toBe(false);
  });

  it('owner options: only the owner changes them, and speed "owner" locks the speed', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    const heard = noticesOf(b);
    // The speed is anyone's by default.
    expect((await b.client.exec(CoreCommands.SetSpeed, { speed: 1 })).ok).toBe(true);
    // A builder's attempt to change the options (or roles) is told off and changes nothing.
    b.session.setOptions({ speed: 'owner', disasters: true });
    b.session.setRole(a.session.player, 'viewer');
    await until(() => heard.some((t) => /Only the city's owner can change roles and options/.test(t)), 5000, 'the warning');
    await sleep(150);
    expect(a.session.options).toEqual({ speed: 'anyone', finance: 'owner', disasters: false });
    expect(a.session.role).toBe('owner');

    a.session.setOptions({ speed: 'owner' });
    await until(() => b.session.options.speed === 'owner', 5000, 'the new option');
    expect(failure(await b.client.exec(CoreCommands.SetSpeed, { speed: 3 }))).toBe("Only the city's owner can change the speed here");
    expect((await a.client.exec(CoreCommands.SetSpeed, { speed: 3 })).ok).toBe(true);
    await until(() => b.client.state.speed === 3, 5000, 'the speed');
    // Options are in the roster frames: a late joiner sees them at once.
    const c = await join(server, 'Cy');
    await until(() => c.session.options.speed === 'owner', 5000, 'the options for the newcomer');
  });

  it('chat is cleaned, at most 240 characters, and reaches everyone', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    const lines: Array<{ player: number; text: string }> = [];
    const mine: Array<{ player: number; text: string }> = [];
    b.session.on((e) => {
      if (e.type === 'chat') lines.push({ player: e.player, text: e.text });
    });
    a.session.on((e) => {
      if (e.type === 'chat') mine.push({ player: e.player, text: e.text });
    });
    a.session.chat('Hello\u0001 there');
    await until(() => lines.length === 1, 5000, 'the chat line');
    expect(lines[0]).toEqual({ player: a.session.player, text: 'Hello there' });
    // The sender hears it too.
    await until(() => mine.length === 1, 5000, 'the echo');

    const raw = await rawJoin(server, 'Rae');
    raw.send({ t: 'chat', text: 'é'.repeat(300) });
    raw.send({ t: 'chat', text: '   ' }); // nothing but blanks: dropped
    raw.send({ t: 'chat', text: 'a\nb\tc' });
    await until(() => lines.length === 3, 5000, 'the raw lines');
    expect(lines[1]!.text).toBe('é'.repeat(240));
    expect(lines[1]!.player).toBe(raw.welcome()!.player);
    expect(lines[2]!.text).toBe('abc');
    expect(raw.of('chat').map((m) => m.text)).toEqual(['é'.repeat(240), 'abc']);
  });

  it('cursors reach the other players, not the sender, and are checked', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    const seen: Array<{ player: number; tile: number; tool: string | null }> = [];
    const own: number[] = [];
    b.session.on((e) => {
      if (e.type === 'cursor') seen.push({ player: e.player, tile: e.tile, tool: e.tool });
    });
    a.session.on((e) => {
      if (e.type === 'cursor') own.push(e.player);
    });
    a.session.cursor(100, 'road');
    await until(() => seen.length === 1, 5000, 'the cursor');
    expect(seen[0]).toEqual({ player: a.session.player, tile: 100, tool: 'road' });
    // No tool, and a tile off the map, are normalised by the server.
    const raw = await rawJoin(server, 'Rae');
    raw.send({ t: 'cursor', tile: SIZE * SIZE, tool: 't'.repeat(100) });
    raw.send({ t: 'cursor', tile: -5, tool: '' });
    await until(() => seen.length === 3, 5000, 'the raw cursors');
    expect(seen[1]).toEqual({ player: raw.welcome()!.player, tile: -1, tool: 't'.repeat(40) });
    expect(seen[2]!.tile).toBe(-1);
    expect(seen[2]!.tool).toBeNull();
    expect(own).toEqual([raw.welcome()!.player, raw.welcome()!.player]);
    // The sender's own cursor never came back to them.
    expect(own).not.toContain(a.session.player);
    // Anna's next cursor reaches the raw client, who joined after her first one.
    a.session.cursor(7, 'zone');
    await until(() => raw.of('cursor').length === 1, 5000, 'the cursor for the raw client');
    expect(raw.of('cursor')[0]).toMatchObject({ player: a.session.player, tile: 7, tool: 'zone' });
  });
});

describe('city server co-op: the queue and the limits', () => {
  it('a full city queues watchers, promotes them without a reload, and refuses past the queue', async () => {
    const server = await boot(cfg({ maxPlayers: 2, maxQueue: 1 }));
    const a = await join(server, 'Anna');
    const b = await join(server, 'Bo');
    await found(a);
    const c = await join(server, 'Cy');
    expect(c.session.role).toBe('viewer');
    expect(c.session.queuePlace).toBe(1);
    await until(() => a.session.queue === 1, 5000, 'the queue in the roster');
    expect(a.session.roster.find((r) => r.id === c.session.player)).toMatchObject({ queued: true, role: 'viewer', online: true });
    // The queue is full: the fourth is refused.
    const d = await prepare(server, 'Di');
    await expect(d.session.connect()).rejects.toThrow(/full/i);
    expect(d.session.status).toBe('refused');
    // A waiting watcher sees the city but cannot build, and says why.
    expect(failure(await road(c, 36))).toMatch(/waiting for a place/);
    const raw = c.links.length;

    b.session.leave();
    await until(() => c.session.role === 'builder' && c.session.queuePlace === 0, 10000, 'the promotion');
    expect(c.links.length).toBe(raw); // same connection: no reload
    expect(c.session.status).toBe('joined');
    await until(() => a.session.queue === 0, 5000, 'the queue to empty');
    expect((await road(c, 36)).ok).toBe(true);
    await settle(a, c);
    sameWorld(a.client, c.client);
    // The queue has room again.
    const e = await join(server, 'Ed');
    expect(e.session.queuePlace).toBe(1);
  });

  it('a waiting watcher is refused by the server too, not only by the page', async () => {
    const server = await boot(cfg({ maxPlayers: 1, maxQueue: 2 }));
    const a = await join(server, 'Anna');
    await found(a);
    const raw = await rawJoin(server, 'Wanda');
    expect(raw.welcome()).toMatchObject({ role: 'viewer', queue: 1 });
    expect(await raw.cmd('transport.build', { kind: 'road', tiles: rowTiles(36, 10, 29) })).toEqual({ ok: false, error: 'Viewers cannot change the city' });
  });

  it('at most maxPerAddress players from one address', async () => {
    const server = await boot(cfg({ maxPerAddress: 2 }));
    await join(server, 'Anna');
    const b = await join(server, 'Bo');
    const c = await prepare(server, 'Cy');
    await expect(c.session.connect()).rejects.toThrow(/At most 2 players/);
    expect(c.session.status).toBe('refused');
    b.session.leave();
    const c2 = await join(server, 'Cy again');
    expect(c2.session.role).toBe('builder');
  });

  it('at most maxSockets connections at once', async () => {
    const server = await boot(cfg({}, { maxSockets: 3 }));
    const open: Raw[] = [];
    for (let k = 0; k < 3; k++) open.push(await openRaw(server));
    expect(await upgradeStatus(server)).toBe(503);
    // A place frees up when one closes.
    open[0]!.ws.close();
    await open[0]!.waitClose();
    let status = 0;
    for (let k = 0; k < 40 && status !== 101; k++) {
      status = await upgradeStatus(server);
      if (status !== 101) await sleep(50);
    }
    expect(status).toBe(101);
  });

  it('flooding commands ends in ERROR RATE and a close, and other clients are unaffected', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const flooder = await rawJoin(server, 'Flo');
    for (let k = 0; k < 400; k++) flooder.send({ t: 'cmd', seq: 1 + k, name: 'core.rename', payload: { name: 'F' } });
    const closed = await flooder.waitClose(10000);
    expect(closed.code).toBe(1008);
    const err = flooder.of('error')[0];
    expect(err?.code).toBe(ERROR_CODE.RATE);
    // Over the limit the frames were dropped with an answer, not run.
    expect(flooder.of('result').some((m) => !m.result.ok && /Too many commands/.test(m.result.error))).toBe(true);
    expect((await a.client.exec(CoreCommands.Rename, { name: 'Still here' })).ok).toBe(true);
    expect(a.session.status).toBe('joined');
    expect(a.client.state.name).toBeTruthy();
  });

  it('flooding chat ends in ERROR RATE and a close, and other clients are unaffected', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const heard: string[] = [];
    a.session.on((e) => {
      if (e.type === 'chat') heard.push(e.text);
    });
    const flooder = await rawJoin(server, 'Flo');
    for (let k = 0; k < 120; k++) flooder.send({ t: 'chat', text: `spam ${k}` });
    const closed = await flooder.waitClose(10000);
    expect(closed.code).toBe(1008);
    expect(flooder.of('error')[0]?.code).toBe(ERROR_CODE.RATE);
    // Only the burst got through (3 lines); the rest were dropped.
    expect(heard.length).toBeLessThanOrEqual(4);
    expect(heard.length).toBeGreaterThanOrEqual(1);
    expect(flooder.of('notice').some((m) => /too fast/.test(m.text))).toBe(true);
    a.session.chat('after');
    await until(() => heard.includes('after'), 5000, 'the chat to work for others');
  });

  it('flooding cursors is rate limited without hurting the others', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const flooder = await rawJoin(server, 'Flo');
    for (let k = 0; k < 500; k++) flooder.send({ t: 'cursor', tile: k % 100, tool: 'road' });
    await flooder.waitClose(10000);
    expect(flooder.of('error')[0]?.code).toBe(ERROR_CODE.RATE);
    expect((await a.client.exec(CoreCommands.Rename, { name: 'Fine' })).ok).toBe(true);
  });
});

describe('city server co-op: malformed frames close only that socket', () => {
  // One valid frame of every client message, to truncate or extend.
  const valid: Record<string, ClientMsg> = {
    hello: { t: 'hello', protocol: PROTOCOL_VERSION, build: BUILD_ID },
    join: { t: 'join', city: 'main', name: 'Zed', owner: '' },
    resume: { t: 'resume', city: 'main', token: 'abcdef' },
    cmd: { t: 'cmd', seq: 1, name: 'core.rename', payload: { name: 'x' } },
    ping: { t: 'ping', stamp: 1 },
    leave: { t: 'leave' },
    chat: { t: 'chat', text: 'hi there' },
    cursor: { t: 'cursor', tile: 1, tool: 'road' },
    room: { t: 'room', options: { speed: 'vote' } },
  };

  const frames = (): Array<[string, Uint8Array]> => {
    const out: Array<[string, Uint8Array]> = [];
    for (const [name, m] of Object.entries(valid)) {
      const ok = encodeClient(m);
      out.push([`${name} truncated`, ok.slice(0, ok.length - 1)]);
      out.push([`${name} with trailing bytes`, Uint8Array.from([...ok, 0, 0])]);
    }
    out.push(['an empty frame', new Uint8Array(0)]);
    for (const type of [0, 10, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 99, 255]) out.push([`unknown message ${type}`, Uint8Array.from([type, 1, 2, 3])]);
    // Bad UTF-8 in every kind of string.
    out.push(['hello with a bad UTF-8 build', new Writer().u8(MSG.HELLO).u16(PROTOCOL_VERSION).u16(2).raw(Uint8Array.from([0xc3, 0x28])).bytes()]);
    out.push(['chat with a bad UTF-8 text', new Writer().u8(MSG.CHAT).u16(3).raw(Uint8Array.from([0xff, 0xfe, 0xfd])).bytes()]);
    out.push(['join with a bad UTF-8 name', new Writer().u8(MSG.JOIN).str('main').u16(2).raw(Uint8Array.from([0xc0, 0x80])).str('').bytes()]);
    // Bad JSON.
    out.push(['cmd with bad JSON', new Writer().u8(MSG.CMD).u32(1).str('core.rename').text('{"name":').bytes()]);
    out.push(['cmd with a payload claiming too much', new Writer().u8(MSG.CMD).u32(1).str('core.rename').u32(0xffffffff).bytes()]);
    out.push(['room with bad JSON', new Writer().u8(MSG.ROOM).text('{{').bytes()]);
    out.push(['room that is not an object', new Writer().u8(MSG.ROOM).json([1, 2]).bytes()]);
    out.push(['room with the owner role', new Writer().u8(MSG.ROOM).json({ role: { player: 1, role: 'owner' } }).bytes()]);
    out.push(['room with a fractional player', new Writer().u8(MSG.ROOM).json({ role: { player: 1.5, role: 'viewer' } }).bytes()]);
    out.push(['room with an unknown option', new Writer().u8(MSG.ROOM).json({ options: { admin: true } }).bytes()]);
    out.push(['room with a bad speed option', new Writer().u8(MSG.ROOM).json({ options: { speed: 'warp' } }).bytes()]);
    // Values the format forbids.
    out.push(['ping with NaN', new Writer().u8(MSG.PING).f64(NaN).bytes()]);
    out.push(['join with a name that is far too long', new Writer().u8(MSG.JOIN).str('main').str('n'.repeat(200)).str('').bytes()]);
    out.push(['cmd with a name that is too long', new Writer().u8(MSG.CMD).u32(1).str('c'.repeat(100)).json(null).bytes()]);
    out.push(['chat that is far too long', new Writer().u8(MSG.CHAT).str('c'.repeat(1200)).bytes()]);
    return out;
  };

  it('every kind of broken frame closes that socket with an error, and the server carries on', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const cases = frames();
    expect(cases.length).toBeGreaterThan(40);
    for (const [what, bytes] of cases) {
      const raw = await openRaw(server);
      raw.send(bytes);
      const closed = await raw.waitClose(5000).catch(() => null);
      expect(closed, what).not.toBeNull();
      expect(closed!.code, what).toBe(1008);
      expect(raw.of('error')[0]?.code, what).toBe(ERROR_CODE.BAD_MESSAGE);
    }
    // The same frames after a join are just as harmless (the decoder runs before any state check).
    for (const [what, bytes] of cases.filter((_, k) => k % 7 === 0)) {
      const raw = await rawJoin(server, `Zed ${what.slice(0, 8)}`);
      raw.send(bytes);
      const closed = await raw.waitClose(5000).catch(() => null);
      expect(closed, `${what} after a join`).not.toBeNull();
      expect(raw.of('error')[0]?.code, `${what} after a join`).toBe(ERROR_CODE.BAD_MESSAGE);
    }
    expect((await a.client.exec(CoreCommands.Rename, { name: 'Unbroken' })).ok).toBe(true);
    expect(a.session.status).toBe('joined');
    const health = (await (await fetch(new URL('/mp/health', server.base))).json()) as { ok: boolean };
    expect(health.ok).toBe(true);
  }, 120000);

  it('a frame over 64 KB closes the socket, and so does a text frame', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const big = await openRaw(server);
    const body = new Uint8Array(64 * 1024 + 1);
    body[0] = MSG.CHAT;
    big.send(body);
    const closed = await big.waitClose(5000);
    expect([1008, 1009]).toContain(closed.code);

    const text = await openRaw(server);
    text.ws.send('{"t":"hello"}');
    expect((await text.waitClose(5000)).code).toBe(1008);

    // A frame of exactly 64 KB is within the limit: it is read (and is a bad message, not an oversize one).
    const edge = await openRaw(server);
    const exact = new Uint8Array(64 * 1024);
    exact[0] = MSG.CHAT;
    edge.send(exact);
    const c = await edge.waitClose(5000);
    expect(c.code).toBe(1008);
    expect(edge.of('error')[0]?.code).toBe(ERROR_CODE.BAD_MESSAGE);
    expect((await a.client.exec(CoreCommands.Rename, { name: 'Unbroken' })).ok).toBe(true);
  });

  it('a hand-made command with a bad payload is refused with a result, not a crash', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    await found(a);
    const raw = await rawJoin(server, 'Rae');
    const refusals: Array<[string, unknown]> = [
      ['zoning.zone', { zone: 1, tiles: [999999] }],
      ['zoning.zone', { zone: 1, tiles: [] }],
      ['zoning.zone', { zone: 1, tiles: 'all' }],
      ['zoning.zone', { zone: 'x', tiles: [1] }],
      ['transport.build', { kind: 'monorail', tiles: [1] }],
      ['core.placeStructure', { key: 'power.coal', x: -1, y: 5 }],
      ['core.placeStructure', { key: 'power.coal', x: 5 }],
      ['core.rename', null],
      ['core.rename', { name: 42 }],
      ['no.such.command', {}],
      ['core.setSpeed', { speed: 99 }],
    ];
    for (const [name, payload] of refusals) {
      const r = await raw.cmd(name, payload);
      expect(r.ok, `${name} ${JSON.stringify(payload)}`).toBe(false);
    }
    // More tiles than one command may name is refused too.
    const huge = await raw.cmd('zoning.zone', { zone: 1, tiles: new Array(4097).fill(1) });
    expect(huge.ok).toBe(false);
    // The worker is alive and the connection too.
    expect((await raw.cmd('core.rename', { name: 'Alive' })).ok).toBe(true);
    expect(raw.closed).toBeNull();
    expect((await a.client.exec(CoreCommands.Rename, { name: 'Alive too' })).ok).toBe(true);
  });
});

describe('city server co-op: the order of messages', () => {
  it('a client that does not say hello is closed after the hello timeout, and one that does is not', async () => {
    const server = await boot(cfg({}, { connection: { helloTimeoutMs: 200 } }));
    const mute = await openRaw(server, { hello: false });
    const polite = await openRaw(server);
    await mute.waitClose(5000);
    expect(mute.of('error')[0]?.code).toBe(ERROR_CODE.TIMEOUT);
    await sleep(300);
    expect(polite.closed).toBeNull();
    polite.send({ t: 'ping', stamp: 42 });
    await until(() => polite.of('pong').length === 1, 5000, 'the pong');
    expect(polite.of('pong')[0]!.stamp).toBe(42);
  });

  it('messages before hello are refused', async () => {
    const server = await boot();
    for (const m of [
      { t: 'join', city: 'main', name: 'Early', owner: '' },
      { t: 'chat', text: 'hi' },
      { t: 'ping', stamp: 1 },
      { t: 'cmd', seq: 1, name: 'core.rename', payload: { name: 'x' } },
    ] as const satisfies readonly ClientMsg[]) {
      const raw = await openRaw(server, { hello: false });
      raw.send(m);
      await raw.waitClose(5000);
      expect(raw.of('error')[0]?.code, m.t).toBe(ERROR_CODE.STATE);
      expect(raw.of('welcome')).toHaveLength(0);
    }
    expect(server.mp.cities.get('main')!.clientCount).toBe(0);
  });

  it('hello twice and join twice close the socket', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const twice = await openRaw(server);
    twice.send({ t: 'hello', protocol: PROTOCOL_VERSION, build: BUILD_ID });
    await twice.waitClose(5000);
    expect(twice.of('error')[0]?.code).toBe(ERROR_CODE.STATE);

    const joined = await rawJoin(server, 'Jo');
    joined.send({ t: 'join', city: 'main', name: 'Jo again', owner: '' });
    await joined.waitClose(5000);
    expect(joined.of('error')[0]?.code).toBe(ERROR_CODE.STATE);
    expect(joined.of('welcome')).toHaveLength(1);

    // Two joins in one breath: the second arrives while the first is still starting the city.
    const fast = await openRaw(server);
    fast.send({ t: 'join', city: 'main', name: 'Fast', owner: '' });
    fast.send({ t: 'join', city: 'main', name: 'Fast again', owner: '' });
    await fast.waitClose(5000);
    expect(fast.of('error')[0]?.code).toBe(ERROR_CODE.STATE);
    // Neither extra socket left a player behind that is online.
    await until(() => server.mp.cities.get('main')!.clientCount === 1, 5000, 'only Anna online');
    expect((await a.client.exec(CoreCommands.Rename, { name: 'Calm' })).ok).toBe(true);
  });

  it('commands and chat before a join are refused; a ping is answered; a leave frees the place at once', async () => {
    const server = await boot();
    const a = await join(server, 'Anna');
    const early = await openRaw(server);
    early.send({ t: 'ping', stamp: 7 });
    await until(() => early.of('pong').length === 1, 5000, 'the pong');
    early.send({ t: 'chat', text: 'hello?' });
    await early.waitClose(5000);
    expect(early.of('error')[0]?.code).toBe(ERROR_CODE.STATE);

    const cmd = await openRaw(server);
    cmd.send({ t: 'cmd', seq: 1, name: 'core.rename', payload: { name: 'x' } });
    await cmd.waitClose(5000);
    expect(cmd.of('error')[0]?.code).toBe(ERROR_CODE.STATE);

    // LEAVE: the place is gone from the roster at once (no hold).
    const raw = await rawJoin(server, 'Leo');
    await until(() => a.session.roster.some((r) => r.id === raw.welcome()!.player), 5000, 'Leo in the roster');
    raw.send({ t: 'leave' });
    await raw.waitClose(5000);
    await until(() => a.session.roster.length === 1, 5000, 'Leo to be gone');
  });
});
