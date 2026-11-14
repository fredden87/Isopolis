/**
 * The city server, phase 1 (docs/MULTIPLAYER_SERVER_PLAN.md step 1.6): two browsers join the
 * default city over WebSockets, one zones and builds a road, and both see the same layers. A
 * malformed frame closes only its own socket. Plus the endpoint's HTTP side: health, the Origin
 * and Host checks, and the version check.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CoreCommands } from '@core/sim';
import { encodeClient, encodeServer, decodeServer, decodeClient, MSG, PROTOCOL_VERSION } from '@core/net/wire';
import { BUILD_ID } from '@core/net/build';
import { TransportCommands } from '@features/transport/contracts';
import { ZoningCommands } from '@features/zoning/contracts';
import { joinPlayer, layerOf, startServer, until, type TestServer } from './serverHarness';

let server: TestServer;

beforeAll(async () => {
  server = await startServer();
});
afterAll(async () => {
  await server.close();
});

describe('city server, phase 1', () => {
  it('two clients join, one zones and builds a road, both see the same layers', async () => {
    const a = await joinPlayer(server, 'Anna');
    const b = await joinPlayer(server, 'Bo');
    expect(a.session.role).toBe('owner');
    expect(b.session.role).toBe('builder');
    expect(a.client.state.size).toBe(b.client.state.size);
    const size = a.client.state.size;
    expect(size).toBeGreaterThan(0);

    expect((await a.client.exec(CoreCommands.Found, undefined)).ok).toBe(true);
    // A road along a row near the middle, and zones beside it.
    const y = Math.floor(size / 2);
    const road: number[] = [];
    for (let x = 10; x < 30; x++) road.push(y * size + x);
    const built = await a.client.exec(TransportCommands.Build, { kind: 'road', tiles: road });
    expect(built.ok).toBe(true);
    const zone: number[] = [];
    for (let x = 10; x < 30; x++) zone.push((y + 1) * size + x);
    const zoned = await b.client.exec(ZoningCommands.Zone, { zone: 1, tiles: zone });
    expect(zoned.ok, zoned.ok ? '' : zoned.error).toBe(true);

    // The sender's result arrives after the diff that shows it; the other client gets the same diff.
    await until(() => layerOf(a.client, 'zoning.zone').join() === layerOf(b.client, 'zoning.zone').join(), 5000, 'equal zones');
    await until(() => layerOf(a.client, 'surface').join() === layerOf(b.client, 'surface').join(), 5000, 'equal surfaces');
    expect(layerOf(a.client, 'zoning.zone')[(y + 1) * size + 12]).toBe(1);
    expect([...a.client.world.structures.keys()].sort()).toEqual([...b.client.world.structures.keys()].sort());

    a.session.leave();
    b.session.leave();
  });

  it('a malformed frame closes only that socket', async () => {
    const a = await joinPlayer(server, 'Cleo');
    const origin = server.base.slice(0, -1);
    const bad = new WebSocket(`ws://127.0.0.1:${server.port}/mp`, { origin });
    await new Promise((r) => bad.once('open', r));
    const closed = new Promise<number>((r) => bad.once('close', (code) => r(code)));
    bad.send(encodeClient({ t: 'hello', protocol: PROTOCOL_VERSION, build: BUILD_ID }));
    bad.send(Uint8Array.from([MSG.CMD, 1, 2])); // truncated
    expect(await closed).toBe(1008);
    // The other client still plays.
    const r = await a.client.exec(CoreCommands.Rename, { name: 'Still here' });
    expect(r.ok).toBe(true);
    a.session.leave();
  });

  it('refuses another build, a foreign Origin and a foreign Host', async () => {
    const a = await joinPlayer(server, 'Old page', { build: 'other', connect: false });
    await expect(a.session.connect()).rejects.toThrow(/reload/i);
    expect(a.session.status).toBe('refused');

    const foreign = new WebSocket(`ws://127.0.0.1:${server.port}/mp`, { origin: 'http://evil.example' });
    const err = await new Promise<string>((r) => {
      foreign.once('unexpected-response', (_req, res) => r(String(res.statusCode)));
      foreign.once('error', (e) => r(e.message));
    });
    expect(err).toContain('403');

    const rebinding = new WebSocket(`ws://127.0.0.1:${server.port}/mp`, { origin: 'http://evil.example', headers: { Host: 'evil.example' } });
    const err2 = await new Promise<string>((r) => {
      rebinding.once('unexpected-response', (_req, res) => r(String(res.statusCode)));
      rebinding.once('error', (e) => r(e.message));
    });
    expect(err2).toContain('403');
  });

  it('answers /mp/health with the build and the cities', async () => {
    const res = await fetch(new URL('/mp/health', server.base));
    const body = (await res.json()) as { ok: boolean; build: string; protocol: number; cities: Array<{ id: string }> };
    expect(body.ok).toBe(true);
    expect(body.build).toBe(BUILD_ID);
    expect(body.protocol).toBe(PROTOCOL_VERSION);
    expect(body.cities.map((c) => c.id)).toContain('main');
  });

  it('measures the first snapshot of the default city', async () => {
    const t0 = performance.now();
    const a = await joinPlayer(server, 'Measure');
    const ms = performance.now() - t0;
    const snap = encodeServer({ t: 'snapshot', msg: server.mp.cities.get('main')!.mirror.snapshot('load') });
    console.log(`first SNAPSHOT of a ${a.client.state.size}x${a.client.state.size} city: ${(snap.length / 1024).toFixed(1)} KB, join in ${ms.toFixed(0)} ms`);
    expect(decodeServer(snap).t).toBe('snapshot');
    a.session.leave();
  });

  it('decodes what it encodes (client messages)', () => {
    const m = { t: 'cmd', seq: 7, name: 'zoning.zone', payload: { zone: 1, tiles: [1, 2] } } as const;
    expect(decodeClient(encodeClient(m))).toEqual(m);
  });
});
