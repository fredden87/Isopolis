/**
 * Regressions from the independent review of the city server (round 1): concurrent uploads and the
 * running-city limit, an uploaded city nobody joins, a worker that dies during a save, and queue
 * promotion against the per-address limit.
 */
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CoreCommands } from '@core/sim';
import { BUILD_ID } from '@core/net/build';
import { decodeServer, encodeClient, PROTOCOL_VERSION, type ServerMsg } from '@core/net/wire';
import { saveFromJson, saveToJson } from '@core/persistence';
import { MemoryCityStore } from '../../server/store';
import { joinPlayer, startServer, until, type TestServer } from './serverHarness';

const servers: TestServer[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});

async function boot(city: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, store?: MemoryCityStore): Promise<TestServer> {
  const s = await startServer({ ...(store ? { store } : {}), cities: { city: { newGame: { size: 64, seed: 7, terrain: { flat: true }, difficulty: 0 }, ...city }, ...extra } });
  servers.push(s);
  return s;
}

async function upload(server: TestServer, save: string): Promise<number> {
  const res = await fetch(new URL('/mp/cities', server.base), { method: 'POST', body: save, headers: { Origin: server.base.slice(0, -1), 'Content-Type': 'application/json' } });
  return res.status;
}

async function aSave(server: TestServer): Promise<string> {
  const p = await joinPlayer(server, 'Saver');
  const r = await p.client.exec(CoreCommands.Save, undefined);
  p.session.leave();
  if (!r.ok) throw new Error(r.error);
  return saveToJson(r.data);
}

/** A raw page that says it comes from `address` (through a proxy on this machine, as tailscale serve). */
async function rawFrom(server: TestServer, address: string, name: string): Promise<{ msgs: ServerMsg[]; ws: WebSocket }> {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/mp`, { origin: server.base.slice(0, -1), headers: { 'X-Forwarded-For': address } });
  const msgs: ServerMsg[] = [];
  ws.on('message', (d: Buffer) => msgs.push(decodeServer(new Uint8Array(d.buffer, d.byteOffset, d.byteLength))));
  await new Promise((r) => ws.once('open', r));
  ws.send(encodeClient({ t: 'hello', protocol: PROTOCOL_VERSION, build: BUILD_ID }));
  ws.send(encodeClient({ t: 'join', city: 'main', name, owner: '' }));
  await until(() => msgs.some((m) => m.t === 'welcome' || m.t === 'refuse'), 10000, `${name}'s welcome`);
  return { msgs, ws };
}

const lastWelcome = (msgs: ServerMsg[]): Extract<ServerMsg, { t: 'welcome' }> | undefined => msgs.filter((m): m is Extract<ServerMsg, { t: 'welcome' }> => m.t === 'welcome').at(-1);

describe('city server review regressions', () => {
  it('uploads that come at once cannot start more cities than the limit', async () => {
    const server = await boot({}, { maxCities: 2 });
    const save = await aSave(server);
    // `main` runs (it made the save): one place is left.
    const statuses = await Promise.all([upload(server, save), upload(server, save), upload(server, save), upload(server, save)]);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(server.mp.cities.running()).toBeLessThanOrEqual(2);
  });

  it('an uploaded city that nobody joins stops when idle', async () => {
    const server = await boot({ idleMs: 300 });
    const save = await aSave(server);
    expect(await upload(server, save)).toBe(200);
    const created = server.mp.cities.summary().find((c) => c.id !== 'main')!;
    await until(() => server.mp.cities.info(created.id)?.status === 'off', 5000, 'the idle upload to stop');
  });

  it('a worker that dies during a save does not block later saves or the stop', async () => {
    const server = await boot();
    const p = await joinPlayer(server, 'Anna');
    const city = server.mp.cities.get('main')!;
    const pending = city.saveNow('test');
    city.crashForTest();
    expect(await pending).toBe(false);
    await until(() => city.status === 'running', 10000, 'the restart');
    expect(await city.saveNow('after the crash')).toBe(true);
    p.session.leave();
    await city.stop('test');
    expect(city.status).toBe('off');
  });

  it('queue promotion respects the per-address limit', async () => {
    const server = await boot({ maxPlayers: 2, maxPerAddress: 1, maxQueue: 4 });
    const a = await rawFrom(server, '10.0.0.1', 'A');
    const b = await rawFrom(server, '10.0.0.2', 'B');
    const c = await rawFrom(server, '10.0.0.1', 'C');
    expect(lastWelcome(a.msgs)?.queue).toBe(0);
    expect(lastWelcome(b.msgs)?.queue).toBe(0);
    expect(lastWelcome(c.msgs)?.queue).toBeGreaterThan(0);
    // B leaves for good: a place frees, but C's address already has A's place.
    b.ws.send(encodeClient({ t: 'leave' }));
    const d = await rawFrom(server, '10.0.0.3', 'D');
    expect(lastWelcome(d.msgs)?.queue).toBe(0);
    expect(lastWelcome(c.msgs)?.queue).toBeGreaterThan(0);
    expect(lastWelcome(c.msgs)?.role).toBe('viewer');
    for (const r of [a, c, d]) r.ws.close();
  });

  it('a month that begins too soon after an autosave is saved as soon as allowed, also when the city then pauses', async () => {
    const store = new MemoryCityStore();
    const ticks: number[] = [];
    const write = store.write.bind(store);
    store.write = async (id, save, meta) => {
      ticks.push((saveFromJson(save) as { core: { tick: number } }).core.tick);
      return write(id, save, meta);
    };
    const server = await boot({ autosaveMs: 800 }, {}, store);
    const p = await joinPlayer(server, 'Anna');
    expect((await p.client.exec(CoreCommands.Found, undefined)).ok).toBe(true);
    // Paused: only Step moves the clock, so no diff follows a month change by itself.
    expect((await p.client.exec(CoreCommands.Step, { ticks: 24 })).ok).toBe(true);
    await until(() => ticks.some((t) => t >= 24), 5000, 'the save of the first month');
    // The next month begins at once, inside the 800 ms after that save: it must still be saved.
    expect((await p.client.exec(CoreCommands.Step, { ticks: 24 })).ok).toBe(true);
    await until(() => ticks.some((t) => t >= 48), 5000, 'the save of the second month');
    p.session.leave();
  });
});
