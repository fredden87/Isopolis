/**
 * Cities, persistence and the owner's endpoints of the city server (docs/MULTIPLAYER_SERVER_PLAN.md
 * steps 4.1 to 4.3): two cities side by side, a server restart that brings both back, a crashing
 * worker, an idle city that stops and starts again from its save, and the owner-only load and save
 * (with the Origin and Host checks of the HTTP side).
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CommandResult } from '@core/bus/commands';
import { ServerSession } from '@core/net/serverSession';
import { encodeServer } from '@core/net/wire';
import { saveToJson } from '@core/persistence';
import { CoreCommands } from '@core/sim';
import { TransportCommands } from '@features/transport/contracts';
import { ZoningCommands } from '@features/zoning/contracts';
import type { CitySettings } from '../../server/city';
import { FileCityStore, MemoryCityStore, type CityStore } from '../../server/store';
import { joinPlayer, layerOf, memoryStorage, startServer, until, type TestPlayer, type TestServer } from './serverHarness';

type StartOptions = NonNullable<Parameters<typeof startServer>[0]>;
type CityConfig = Partial<Omit<CitySettings, 'id' | 'workerFile' | 'store' | 'log'>>;

const FLAT = { size: 64, seed: 7, terrain: { flat: true }, difficulty: 0 };
const SIZE = 64;
const OWNER_KEY = 'isopolis.mp.owner.';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function cfg(city: CityConfig = {}, rest: StartOptions = {}): StartOptions {
  return { cities: { city: { newGame: FLAT, maxPerAddress: 32, holdMs: 1000, ...city } }, ...rest };
}

// ---------------------------------------------------------------- lifecycle

const servers: TestServer[] = [];
const players: TestPlayer[] = [];
const dirs: string[] = [];

async function boot(options: StartOptions = cfg()): Promise<TestServer> {
  const s = await startServer(options);
  servers.push(s);
  return s;
}

async function joined(server: TestServer, name: string, o: Parameters<typeof joinPlayer>[2] = {}): Promise<TestPlayer> {
  const p = await joinPlayer(server, name, o);
  players.push(p);
  return p;
}

async function prepare(server: TestServer, name: string, o: Parameters<typeof joinPlayer>[2] = {}): Promise<TestPlayer> {
  const p = await joinPlayer(server, name, { ...o, connect: false });
  players.push(p);
  return p;
}

afterEach(async () => {
  for (const p of players.splice(0)) p.session.leave();
  await Promise.all(servers.splice(0).map((s) => s.close()));
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

// ---------------------------------------------------------------- helpers

interface HttpResult {
  status: number;
  body: string;
  json<T = Record<string, unknown>>(): T;
}

/** An HTTP request to the test server with exact control of Origin and Host (node:http, not fetch). */
function http(
  server: TestServer,
  method: 'GET' | 'POST',
  path: string,
  o: { body?: string; owner?: string; origin?: string | null; host?: string } = {},
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    if (o.origin !== null) headers['Origin'] = o.origin ?? server.base.slice(0, -1);
    if (o.host) headers['Host'] = o.host;
    if (o.owner !== undefined) headers['X-Isopolis-Owner'] = o.owner;
    if (o.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(o.body));
    }
    const req = request({ host: '127.0.0.1', port: server.port, method, path, headers }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (b: Buffer) => parts.push(b));
      res.on('end', () => {
        const body = Buffer.concat(parts).toString('utf8');
        resolve({ status: res.statusCode ?? 0, body, json: <T>() => JSON.parse(body) as T });
      });
    });
    req.on('error', reject);
    req.end(o.body);
  });
}

async function found(owner: TestPlayer): Promise<void> {
  expect((await owner.client.exec(CoreCommands.Found, undefined)).ok).toBe(true);
  expect((await owner.client.exec(CoreCommands.SetSpeed, { speed: 0 })).ok).toBe(true);
  await until(() => owner.client.state.speed === 0, 5000, 'the pause');
}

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

const rowTiles = (y: number, x0: number, x1: number): number[] => {
  const out: number[] = [];
  for (let x = x0; x <= x1; x++) out.push(y * SIZE + x);
  return out;
};
const road = (p: TestPlayer, y: number): Promise<CommandResult<{ built: number }>> => p.client.exec(TransportCommands.Build, { kind: 'road', tiles: rowTiles(y, 10, 29) });
const zone = (p: TestPlayer, y: number, kind: number): Promise<CommandResult<{ zoned: number }>> => p.client.exec(ZoningCommands.Zone, { zone: kind, tiles: rowTiles(y, 10, 29) });
const month = (p: TestPlayer): number => p.client.state.year * 12 + p.client.state.month;

/** The city's save as the text an upload carries. */
async function saveText(p: TestPlayer): Promise<string> {
  const r = await p.client.exec(CoreCommands.Save, undefined);
  if (!r.ok) throw new Error(r.error);
  return saveToJson(r.data);
}

/** Creates a city from a save (POST /mp/cities), as Multiplayer ▸ Host on the city server does. */
async function createCity(server: TestServer, save: string): Promise<{ id: string; owner: string }> {
  const res = await http(server, 'POST', '/mp/cities', { body: save });
  const body = res.json<{ ok: boolean; id: string; owner: string; error?: string }>();
  if (res.status !== 200 || !body.ok) throw new Error(`creating a city failed (${res.status}): ${res.body.slice(0, 200)}`);
  return { id: body.id, owner: body.owner };
}

// ---------------------------------------------------------------- tests

describe('city server persistence: two cities and a restart', () => {
  it.each(['memory', 'file'] as const)('two cities side by side come back after a server restart (%s store)', async (kind) => {
    let store: CityStore;
    let dir: string | null = null;
    if (kind === 'file') {
      dir = await mkdtemp(join(tmpdir(), 'isopolis-mp-'));
      dirs.push(dir);
      store = new FileCityStore(dir);
    } else store = new MemoryCityStore();

    // ---- the first run: Anna in the default city, Zed in a second one made from Anna's save
    const s1 = await boot(cfg({}, { store }));
    const annaLocal = memoryStorage();
    const anna = await joined(s1, 'Anna', { local: annaLocal });
    expect(anna.session.role).toBe('owner');
    await found(anna);
    expect((await road(anna, 32)).ok).toBe(true);
    expect((await anna.client.exec(CoreCommands.Rename, { name: 'First City' })).ok).toBe(true);
    // Let the city live for a few months at Warp, then pause it.
    const start = month(anna);
    expect((await anna.client.exec(CoreCommands.SetSpeed, { speed: 4 })).ok).toBe(true);
    await until(() => month(anna) >= start + 3, 30000, 'three months at Warp');
    expect((await anna.client.exec(CoreCommands.SetSpeed, { speed: 0 })).ok).toBe(true);
    await settle(anna);

    const copy = await createCity(s1, await saveText(anna));
    expect(copy.id).toMatch(/^[0-9a-f]{32}$/);
    expect(copy.id).not.toBe('main');
    const zedLocal = memoryStorage();
    ServerSession.rememberOwner(zedLocal, copy.id, copy.owner);
    const zed = await joined(s1, 'Zed', { city: copy.id, local: zedLocal });
    expect(zed.session.role).toBe('owner');
    expect(zed.client.state.name).toBe('First City');
    await settle(zed);
    // The two cities now differ: Anna zones a row in the first one, Zed builds a road and renames his.
    expect((await zone(anna, 50, 2)).ok).toBe(true);
    expect((await road(zed, 40)).ok).toBe(true);
    expect((await zed.client.exec(CoreCommands.Rename, { name: 'Second City' })).ok).toBe(true);
    anna.session.setOptions({ finance: 'builders' });
    await settle(anna);
    await settle(zed);

    const mainBefore = { month: month(anna), surface: layerOf(anna.client, 'surface'), zone: layerOf(anna.client, 'zoning.zone') };
    const copyBefore = { month: month(zed), surface: layerOf(zed.client, 'surface'), zone: layerOf(zed.client, 'zoning.zone') };
    expect(mainBefore.surface.join()).not.toBe(copyBefore.surface.join());
    expect(mainBefore.zone.join()).not.toBe(copyBefore.zone.join());
    expect(s1.mp.cities.running()).toBe(2);

    // ---- stop the server (the cities are saved), start a new one on the same store
    anna.session.leave();
    zed.session.leave();
    await s1.close();
    expect((await store.list()).sort()).toEqual(['main', copy.id].sort());
    if (dir) {
      const files = await readdir(join(dir, 'cities'));
      expect(files.sort()).toEqual([`${copy.id}.json`, `${copy.id}.meta.json`, 'main.json', 'main.meta.json'].sort());
      expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);
    }

    const s2 = await boot(cfg({}, { store: kind === 'file' ? new FileCityStore(dir!) : store }));
    await s2.mp.cities.ready();
    const health = (await (await fetch(new URL('/mp/health', s2.base))).json()) as { cities: Array<{ id: string; status: string }>; running: number };
    expect(health.cities.map((c) => c.id).sort()).toEqual(['main', copy.id].sort());
    expect(health.cities.every((c) => c.status === 'off')).toBe(true);
    expect(health.running).toBe(0);

    const anna2 = await joined(s2, 'Anna', { local: annaLocal });
    const zed2 = await joined(s2, 'Zed', { city: copy.id, local: zedLocal });
    // Same owners, same options, same cities, within one in-game month of where they were.
    expect(anna2.session.role).toBe('owner');
    expect(zed2.session.role).toBe('owner');
    expect(Math.abs(month(anna2) - mainBefore.month)).toBeLessThanOrEqual(1);
    expect(Math.abs(month(zed2) - copyBefore.month)).toBeLessThanOrEqual(1);
    expect(anna2.client.state.name).toBe('First City');
    expect(zed2.client.state.name).toBe('Second City');
    expect(layerOf(anna2.client, 'surface').join()).toBe(mainBefore.surface.join());
    expect(layerOf(anna2.client, 'zoning.zone').join()).toBe(mainBefore.zone.join());
    expect(layerOf(zed2.client, 'surface').join()).toBe(copyBefore.surface.join());
    expect(layerOf(zed2.client, 'zoning.zone').join()).toBe(copyBefore.zone.join());
    await until(() => anna2.session.options.finance === 'builders', 5000, 'the saved options');
    expect(zed2.session.options.finance).toBe('owner');
    // Both are alive: Anna builds, and Zed's city is unaffected by it.
    expect((await road(anna2, 44)).ok).toBe(true);
    await sleep(250);
    expect(layerOf(zed2.client, 'surface')[44 * SIZE + 20]).toBe(0);
    expect(s2.mp.cities.running()).toBe(2);
    // A stranger is a builder in either city, not an owner.
    const stranger = await joined(s2, 'Stranger', { city: copy.id });
    expect(stranger.session.role).toBe('builder');
  }, 120000);

  it('a restart while players are connected saves the cities, and the players can come back', async () => {
    const store = new MemoryCityStore();
    const s1 = await boot(cfg({}, { store }));
    const local = memoryStorage();
    const anna = await joined(s1, 'Anna', { local });
    await found(anna);
    expect((await road(anna, 32)).ok).toBe(true);
    await settle(anna);
    // No LEAVE: the server just stops, sockets terminated (as a crash of the page's connection would).
    await s1.close();
    expect(store.cities.has('main')).toBe(true);
    anna.session.leave();
    const s2 = await boot(cfg({}, { store }));
    const again = await joined(s2, 'Anna', { local });
    expect(again.session.role).toBe('owner');
    expect(layerOf(again.client, 'surface')[32 * SIZE + 20]).not.toBe(0);
  });
});

describe('city server persistence: crashes, idle and broken saves', () => {
  it('a crashing worker restarts from its last save and every client gets a snapshot again', async () => {
    const server = await boot();
    const a = await joined(server, 'Anna');
    const b = await joined(server, 'Bo');
    await found(a);
    expect((await road(a, 32)).ok).toBe(true);
    const city = server.mp.cities.get('main')!;
    expect(await city.saveNow('test')).toBe(true);
    expect((await road(b, 40)).ok).toBe(true); // after the save: lost with the crash
    await settle(a, b);
    expect(layerOf(a.client, 'surface')[40 * SIZE + 20]).not.toBe(0);

    const seen: string[][] = [[], []];
    a.client.onSnapshot((r) => seen[0]!.push(r));
    b.client.onSnapshot((r) => seen[1]!.push(r));
    city.crashForTest();
    await until(() => seen[0]!.length > 0 && seen[1]!.length > 0, 20000, 'a snapshot after the crash');
    expect(seen[0]![0]).toBe('sync');
    await until(() => city.status === 'running', 20000, 'the city to run again');
    await settle(a, b);
    expect(layerOf(a.client, 'surface')[32 * SIZE + 20]).not.toBe(0);
    expect(layerOf(a.client, 'surface')[40 * SIZE + 20]).toBe(0);
    expect(layerOf(b.client, 'surface').join()).toBe(layerOf(a.client, 'surface').join());
    // Nobody was dropped, and the city takes commands again.
    expect(a.session.status).toBe('joined');
    expect(b.session.status).toBe('joined');
    expect((await road(b, 44)).ok).toBe(true);
    await settle(a, b);
    expect(layerOf(a.client, 'surface')[44 * SIZE + 20]).not.toBe(0);
    expect(city.clientCount).toBe(2);
  }, 90000);

  it('a command in flight when the worker crashes is answered, not lost', async () => {
    const server = await boot();
    const a = await joined(server, 'Anna');
    await found(a);
    const city = server.mp.cities.get('main')!;
    expect(await city.saveNow('test')).toBe(true);
    // Pause the worker's answers by crashing right after sending: the command gets some answer.
    const pending = road(a, 32);
    city.crashForTest();
    const r = await Promise.race([pending, sleep(15000).then(() => 'silent' as const)]);
    expect(r).not.toBe('silent');
    await until(() => city.status === 'running', 20000, 'the city to run again');
  }, 60000);

  it('an idle city pauses at once, stops after idleMs, and starts again from its save on the next join', async () => {
    const store = new MemoryCityStore();
    const server = await boot(cfg({ idleMs: 400, holdMs: 200 }, { store }));
    const city = server.mp.cities.get('main')!;
    const a = await joined(server, 'Anna');
    await found(a);
    expect((await road(a, 32)).ok).toBe(true);
    a.session.leave();
    await until(() => city.status === 'off', 10000, 'the idle stop');
    expect(store.cities.has('main')).toBe(true);
    const health = (await (await fetch(new URL('/mp/health', server.base))).json()) as { cities: Array<{ id: string; status: string }> };
    expect(health.cities.find((c) => c.id === 'main')?.status).toBe('off');

    const b = await joined(server, 'Bo');
    expect(b.session.role).toBe('builder'); // Anna still owns the city
    expect(city.status).toBe('running');
    expect(layerOf(b.client, 'surface')[32 * SIZE + 20]).not.toBe(0);
    expect(b.client.state.founded).toBe(true);
  }, 60000);

  it('an empty city does not advance, and keeps its speed setting for the next player', async () => {
    const server = await boot(cfg({ idleMs: 60000 }));
    const city = server.mp.cities.get('main')!;
    const a = await joined(server, 'Anna');
    expect((await a.client.exec(CoreCommands.Found, undefined)).ok).toBe(true);
    expect((await a.client.exec(CoreCommands.SetSpeed, { speed: 4 })).ok).toBe(true);
    await until(() => a.client.state.tick > 50, 10000, 'the city to run');
    a.session.leave();
    await until(() => city.clientCount === 0, 5000, 'the player to be gone');
    // The worker may still run the frames it was already given; then it stands still.
    let last = -1;
    let since = 0;
    await until(
      () => {
        const t = city.mirror.state!.tick;
        if (t !== last) {
          last = t;
          since = Date.now();
          return false;
        }
        return Date.now() - since > 500;
      },
      30000,
      'the empty city to stand still',
    );
    const t1 = city.mirror.state!.tick;
    await sleep(500);
    expect(city.mirror.state!.tick).toBe(t1);
    expect(city.mirror.state!.speed).toBe(4);
    expect(city.status).toBe('running');
    const b = await joined(server, 'Bo');
    expect(b.client.state.speed).toBe(4);
    await until(() => b.client.state.tick > t1 + 20, 10000, 'the city to run again');
  }, 60000);

  it('a city whose save cannot be loaded is refused cleanly, and the others are unaffected', async () => {
    const store = new MemoryCityStore();
    const id = 'ab'.repeat(16);
    await store.write(id, 'this is not a save', { id, ownerHash: null, ownerId: null, options: { speed: 'anyone', finance: 'owner', disasters: false }, players: [], created: Date.now(), saved: Date.now() });
    const server = await boot(cfg({}, { store }));
    await server.mp.cities.ready();
    const broken = await prepare(server, 'Anna', { city: id });
    await expect(broken.session.connect()).rejects.toThrow(/could not be started/);
    const again = await prepare(server, 'Anna', { city: id });
    await expect(again.session.connect()).rejects.toThrow(/could not be started/);
    expect(server.mp.cities.get(id)!.status).toBe('failed');
    // The default city is fine.
    const ok = await joined(server, 'Bo');
    expect(ok.session.role).toBe('owner');
    const health = (await (await fetch(new URL('/mp/health', server.base))).json()) as { cities: Array<{ id: string; status: string }> };
    expect(health.cities.find((c) => c.id === id)?.status).toBe('failed');
  }, 60000);

  it('at most maxCities cities run at once: a second upload and the default city find the server full', async () => {
    const server = await boot({ ...cfg(), cities: { maxCities: 1, city: { newGame: FLAT, maxPerAddress: 32, holdMs: 1000 } } });
    const demo = readFileSync(join(process.cwd(), 'src/features/demo-city/demo.save.json'), 'utf8');
    // The first city made from an upload runs at once...
    const first = await createCity(server, demo);
    expect(server.mp.cities.info(first.id)?.status).toBe('running');
    // ...so a second upload, and the default city, find the server full.
    const second = await http(server, 'POST', '/mp/cities', { body: demo });
    expect(second.status).toBe(400);
    expect(second.json<{ error: string }>().error).toMatch(/already runs 1 cities/);
    const main = await prepare(server, 'Bo');
    await expect(main.session.connect()).rejects.toThrow(/already runs 1 cities/);
    expect(server.mp.cities.running()).toBe(1);
    // The city that runs is still joinable.
    const local = memoryStorage();
    ServerSession.rememberOwner(local, first.id, first.owner);
    const owner = await joined(server, 'Owner', { city: first.id, local });
    expect(owner.session.role).toBe('owner');
  }, 60000);
});

describe('city server persistence: the owner endpoints and the HTTP checks', () => {
  it('only the owner loads a save into the city or downloads it', async () => {
    const server = await boot();
    const local = memoryStorage();
    const a = await joined(server, 'Anna', { local });
    const b = await joined(server, 'Bo');
    await found(a);
    const empty = await saveText(a);
    expect((await road(a, 32)).ok).toBe(true);
    await settle(a, b);
    const ownerToken = local.map.get(`${OWNER_KEY}main`)!;
    expect(ownerToken).toMatch(/^[0-9a-f]{32}$/);
    expect(b.session.role).toBe('builder');

    // ---- download (GET /mp/cities/main/save)
    const mine = await http(server, 'GET', '/mp/cities/main/save', { owner: ownerToken });
    expect(mine.status).toBe(200);
    expect(mine.json<{ format: string }>().format).toBe('isopolis-save');
    expect(mine.body.length).toBeGreaterThan(1000);
    for (const owner of ['', 'wrong', '0'.repeat(32)]) {
      const refused = await http(server, 'GET', '/mp/cities/main/save', { owner });
      expect(refused.status, `owner "${owner}"`).toBe(403);
      expect(refused.json<{ ok: boolean }>().ok).toBe(false);
    }
    expect((await http(server, 'GET', '/mp/cities/main/save')).status).toBe(403);
    expect((await http(server, 'GET', `/mp/cities/${'c'.repeat(32)}/save`, { owner: ownerToken })).status).toBe(404);

    // ---- load (POST /mp/cities/main/load): refused for everyone but the owner
    const reasons: string[] = [];
    b.client.onSnapshot((r) => reasons.push(r));
    const foreign = await http(server, 'POST', '/mp/cities/main/load', { body: empty, owner: 'a-token-of-another-city' });
    expect(foreign.status).toBe(400);
    expect(foreign.json<{ error: string }>().error).toMatch(/owner/);
    await sleep(200);
    expect(reasons).toEqual([]);
    expect(layerOf(b.client, 'surface')[32 * SIZE + 20]).not.toBe(0);

    const ok = await http(server, 'POST', '/mp/cities/main/load', { body: empty, owner: ownerToken });
    expect(ok.status, ok.body).toBe(200);
    expect(ok.json<{ ok: boolean }>().ok).toBe(true);
    await until(() => reasons.includes('load'), 10000, 'the load to reach Bo');
    await settle(a, b);
    for (const p of [a, b]) expect(layerOf(p.client, 'surface')[32 * SIZE + 20]).toBe(0);

    // A save that is not one is refused, and the city stays as it was.
    const garbage = await http(server, 'POST', '/mp/cities/main/load', { body: 'not a save', owner: ownerToken });
    expect(garbage.status).toBe(400);
    expect(garbage.json<{ ok: boolean }>().ok).toBe(false);
    expect(a.session.status).toBe('joined');
    expect((await road(b, 36)).ok).toBe(true);

    // The owner has to have the city open to load into it.
    a.session.leave();
    await until(() => server.mp.cities.get('main')!.clientCount === 1, 5000, 'the owner to be gone');
    const closed = await http(server, 'POST', '/mp/cities/main/load', { body: empty, owner: ownerToken });
    expect(closed.status).toBe(400);
    expect(closed.json<{ error: string }>().error).toMatch(/Open the city first/);
  }, 60000);

  it('the same owner opening the city on another page drops the older page, and the two do not fight for the place', async () => {
    const server = await boot();
    const local = memoryStorage();
    const first = await joined(server, 'Anna', { local });
    expect(first.session.role).toBe('owner');
    const toldOff: string[] = [];
    first.session.on((e) => {
      if (e.type === 'notice') toldOff.push(e.text);
    });
    // Another tab of the same browser: the same localStorage, its own sessionStorage.
    local.map.delete('isopolis.mp.place.main');
    const second = await joined(server, 'Anna', { local });
    expect(second.session.role).toBe('owner');
    expect(second.session.player).toBe(first.session.player);
    await until(() => toldOff.some((t) => /another tab/.test(t)), 5000, 'the older page to be told');
    // The older page lost its connection; it must not take the place back from the newer one.
    let lost = false;
    second.session.on((e) => {
      if (e.type === 'status' && e.status === 'lost') lost = true;
    });
    await sleep(2500);
    expect(lost).toBe(false);
    expect(second.session.status).toBe('joined');
    expect(server.mp.cities.get('main')!.clientCount).toBe(1);
  }, 30000);

  it('refuses uploads and downloads from other origins and other hosts', async () => {
    const server = await boot();
    const local = memoryStorage();
    const a = await joined(server, 'Anna', { local });
    await found(a);
    const save = await saveText(a);
    const owner = local.map.get(`${OWNER_KEY}main`)!;
    const cities = (): number => server.mp.cities.summary().length;
    const before = cities();
    const foreign = 'http://evil.example';

    for (const origin of [foreign, 'null', 'http://127.0.0.1:1', null]) {
      const label = String(origin);
      const create = await http(server, 'POST', '/mp/cities', { body: save, origin });
      expect(create.status, `create from ${label}`).toBe(403);
      const load = await http(server, 'POST', '/mp/cities/main/load', { body: save, owner, origin });
      expect(load.status, `load from ${label}`).toBe(403);
      const download = await http(server, 'GET', '/mp/cities/main/save', { owner, origin });
      expect(download.status, `download from ${label}`).toBe(403);
      expect(download.body).not.toContain('isopolis-save');
    }
    // A page of the right origin but a rebinding host name.
    const rebinding = await http(server, 'POST', '/mp/cities', { body: save, origin: 'http://evil.example', host: 'evil.example' });
    expect(rebinding.status).toBe(403);
    const rebinding2 = await http(server, 'GET', '/mp/cities/main/save', { owner, origin: 'http://evil.example', host: 'evil.example' });
    expect(rebinding2.status).toBe(403);
    // Nothing was created or changed.
    expect(cities()).toBe(before);
    expect(a.client.state.founded).toBe(true);
    // The read-only health endpoint stays open (the menu reads it before joining).
    expect((await http(server, 'GET', '/mp/health', { origin: null })).status).toBe(200);
    // And the right origin works.
    const good = await http(server, 'POST', '/mp/cities', { body: save });
    expect(good.status, good.body).toBe(200);
  }, 60000);

  it('a save that is not a save creates no city, and uploads are rate limited', async () => {
    const server = await boot();
    const before = server.mp.cities.summary().map((c) => c.id);
    const bodies = ['', 'garbage', '{"format":"nope"}', '[]'];
    for (const body of bodies) {
      const r = await http(server, 'POST', '/mp/cities', { body });
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.json<{ ok: boolean; error: string }>().ok).toBe(false);
    }
    expect(server.mp.cities.summary().map((c) => c.id)).toEqual(before);
    // Four uploads fit the burst; the rest wait.
    const last = await http(server, 'POST', '/mp/cities', { body: 'garbage' });
    expect(last.status).toBe(429);
    // Other routes answer as they should.
    expect((await http(server, 'GET', `/mp/cities/${'d'.repeat(32)}/save`, { owner: 'x' })).status).toBe(404);
    expect((await http(server, 'GET', '/mp/cities/main', { owner: 'x' })).status).toBe(404);
    expect((await http(server, 'GET', '/mp/health?city=main')).json<{ ok: boolean }>().ok).toBe(true);
    expect((await http(server, 'GET', `/mp/health?city=${'e'.repeat(32)}`)).status).toBe(404);
  }, 60000);
});

describe('city server persistence: measurements', () => {
  it('the demo city, created from its save, joins in a moment and reports its first snapshot size', async () => {
    const server = await boot();
    const text = readFileSync(join(process.cwd(), 'src/features/demo-city/demo.save.json'), 'utf8');
    const t0 = performance.now();
    const created = await createCity(server, text);
    const createMs = performance.now() - t0;
    const local = memoryStorage();
    ServerSession.rememberOwner(local, created.id, created.owner);
    const t1 = performance.now();
    const p = await joined(server, 'Mayor', { city: created.id, local });
    const joinMs = performance.now() - t1;
    expect(p.session.role).toBe('owner');
    expect(p.client.state.size).toBe(128);
    expect(p.client.state.name).toBe('Larkspur Bay');
    expect(p.client.state.founded).toBe(true);
    const snap = encodeServer({ t: 'snapshot', msg: server.mp.cities.get(created.id)!.mirror.snapshot('load') });
    console.log(
      `[measure] demo city (128x128, ${(text.length / 1024).toFixed(0)} KB save): first SNAPSHOT ${(snap.length / 1024).toFixed(1)} KB, ` +
        `join ${joinMs.toFixed(0)} ms (a warm worker), create from upload ${createMs.toFixed(0)} ms`,
    );
    expect(snap.length).toBeLessThan(2 * 1024 * 1024);
    expect(joinMs).toBeLessThan(5000);
    // It plays: a builder in the demo city.
    expect(p.client.world.structures.size).toBeGreaterThan(100);
  }, 90000);
});
