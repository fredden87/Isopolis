/** The real WebSocket server: room access (create, challenge, HMAC) and the abuse limits. */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { roomKey, roomMac, roomVerifier } from '../../src/core/net/relay';
import { configFromEnv } from '../src/config';
import { expectedMac, TokenBucket } from '../src/limits';
import { startRelay, type RelayServer } from '../src/server';

const ROOM = '0123456789abcdef0123456789abcdef';
const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function relay(opts: Parameters<typeof startRelay>[0] = {}): Promise<RelayServer> {
  const dir = mkdtempSync(joinPath(tmpdir(), 'iso-relay-'));
  const r = await startRelay({ port: 0, host: '127.0.0.1', dataDir: dir, log: () => undefined, ...opts });
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  cleanup.push(() => r.close());
  return r;
}

interface Client {
  ws: WebSocket;
  got: Array<{ t: string; [k: string]: unknown }>;
  closed: Promise<number>;
  next(t: string): Promise<{ t: string; [k: string]: unknown }>;
  send(msg: unknown): void;
}

async function client(url: string): Promise<Client> {
  const ws = new WebSocket(url);
  const got: Client['got'] = [];
  const waiters: Array<() => void> = [];
  ws.addEventListener('message', (ev) => {
    got.push(JSON.parse(String(ev.data)));
    for (const w of waiters.splice(0)) w();
  });
  const closed = new Promise<number>((resolve) => ws.addEventListener('close', (ev) => resolve(ev.code)));
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  const c: Client = {
    ws,
    got,
    closed,
    send: (msg) => ws.send(JSON.stringify(msg)),
    next: async (t) => {
      for (;;) {
        const m = got.find((x) => x.t === t);
        if (m) {
          got.splice(got.indexOf(m), 1);
          return m;
        }
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
    },
  };
  cleanup.push(() => ws.close());
  return c;
}

const snapshot = { tick: 10, save: { core: { city: { founded: true } } }, extra: { speed: 0, upTo: 10, frame: 3, queue: [], volatile: null, recent: [], speedCmds: 0 } };
const hello = (name: string) => ({ t: 'hello', name, protocol: 1, build: 'test', ping: 0 });

/** Creates the room with a password and returns the creator, welcomed. */
async function create(r: RelayServer, password: string): Promise<Client> {
  const c = await client(r.url);
  const { nonce } = (await c.next('challenge')) as unknown as { nonce: string };
  const verifier = await roomVerifier(await roomKey(password));
  c.send({ t: 'create', room: ROOM, keyHash: verifier });
  c.send({ t: 'auth', room: ROOM, mac: await roomMac(verifier, nonce) });
  c.send({ t: 'snapshot', id: 0, snapshot });
  c.send(hello('Mira'));
  await c.next('welcome');
  return c;
}

describe('relay server', () => {
  it('reads its settings from the environment', () => {
    const cfg = configFromEnv({ PORT: '9000', HOST: '127.0.0.1', DATA_DIR: '/srv/iso', MAX_ROOMS: '5', MAX_MESSAGE_BYTES: '1000' });
    expect(cfg).toMatchObject({ port: 9000, host: '127.0.0.1', dataDir: '/srv/iso', maxRooms: 5, maxMessageBytes: 1000 });
    expect(configFromEnv({})).toMatchObject({ port: 8787, host: '0.0.0.0', dataDir: './data', maxRooms: 200, maxMessageBytes: 8 * 1024 * 1024 });
    expect(() => configFromEnv({ PORT: 'eighty' })).toThrow(/PORT/);
  });

  it('the browser and the server compute the same challenge answer', async () => {
    const verifier = await roomVerifier(await roomKey('hunter2'));
    expect(verifier).toBe(createHash('sha256').update(createHash('sha256').update('hunter2').digest('hex')).digest('hex'));
    expect(await roomMac(verifier, 'abc')).toBe(expectedMac(verifier, 'abc'));
  });

  it('lets in players who know the password, and only them', async () => {
    const r = await relay();
    const host = await create(r, 'hunter2');
    expect(r.rooms.get(ROOM)?.connected).toBe(1);
    expect(await host.next('clock')).toEqual({ t: 'clock', on: true });

    const friend = await client(r.url);
    const { nonce } = (await friend.next('challenge')) as unknown as { nonce: string };
    const verifier = await roomVerifier(await roomKey('hunter2'));
    friend.send({ t: 'auth', room: ROOM, mac: await roomMac(verifier, nonce) });
    friend.send(hello('Ola'));
    // The creator is the clock: it is asked for a snapshot for the join.
    const req = (await host.next('snapshotReq')) as unknown as { id: number };
    host.send({ t: 'snapshot', id: req.id, snapshot: { ...snapshot, extra: { ...snapshot.extra, frame: 4 } } });
    const w = (await friend.next('welcome')) as unknown as { playerId: number; frame: number };
    expect(w.playerId).toBe(1);
    expect(w.frame).toBe(4);
  });

  it('refuses a wrong password, a reused nonce, an unknown room, and messages before the challenge is answered', async () => {
    const r = await relay();
    const host = await create(r, 'hunter2');
    expect(host.got.some((m) => m.t === 'refuse')).toBe(false);

    const wrong = await client(r.url);
    const { nonce } = (await wrong.next('challenge')) as unknown as { nonce: string };
    const bad = await roomVerifier(await roomKey('guess'));
    wrong.send({ t: 'auth', room: ROOM, mac: await roomMac(bad, nonce) });
    expect(await wrong.next('refuse')).toMatchObject({ code: 'denied' });
    expect(await wrong.closed).toBe(1008);

    // A recorded answer does not open another connection: its nonce is different.
    const replay = await client(r.url);
    await replay.next('challenge');
    const good = await roomVerifier(await roomKey('hunter2'));
    replay.send({ t: 'auth', room: ROOM, mac: await roomMac(good, nonce) });
    expect(await replay.next('refuse')).toMatchObject({ code: 'denied' });

    const nowhere = await client(r.url);
    const n2 = ((await nowhere.next('challenge')) as unknown as { nonce: string }).nonce;
    nowhere.send({ t: 'auth', room: 'f'.repeat(32), mac: await roomMac(good, n2) });
    expect(await nowhere.next('refuse')).toMatchObject({ code: 'denied' });

    const rude = await client(r.url);
    await rude.next('challenge');
    rude.send(hello('Rude'));
    expect(await rude.closed).toBe(1008);

    // Creating an existing room changes nothing: the old password still decides.
    const hijack = await client(r.url);
    const n3 = ((await hijack.next('challenge')) as unknown as { nonce: string }).nonce;
    hijack.send({ t: 'create', room: ROOM, keyHash: bad });
    hijack.send({ t: 'auth', room: ROOM, mac: await roomMac(bad, n3) });
    expect(await hijack.next('refuse')).toMatchObject({ code: 'denied' });
    expect(r.rooms.get(ROOM)?.keyHash).toBe(good);
  });

  it('closes a connection that floods it or sends a message that is too large', async () => {
    const r = await relay({ ratePerSecond: 50, rateBurst: 100, maxMessageBytes: 64 * 1024 });
    const host = await create(r, 'pw');
    for (let k = 0; k < 400; k++) host.send({ t: 'ping', at: k });
    expect(await host.closed).toBe(1008);

    const big = await client(r.url);
    await big.next('challenge');
    big.send({ t: 'auth', room: ROOM, mac: 'x'.repeat(100 * 1024) });
    expect(await big.closed).toBe(1009);
  });

  it('limits the number of rooms', async () => {
    const r = await relay({ maxRooms: 1 });
    await create(r, 'pw');
    const second = await client(r.url);
    await second.next('challenge');
    second.send({ t: 'create', room: 'e'.repeat(32), keyHash: 'a'.repeat(64) });
    expect(await second.next('refuse')).toMatchObject({ code: 'full' });
  });

  it('token buckets refill at their rate', () => {
    let t = 0;
    const b = new TokenBucket(10, 20, () => t);
    let n = 0;
    while (b.take()) n++;
    expect(n).toBe(20);
    t += 500;
    n = 0;
    while (b.take()) n++;
    expect(n).toBe(5);
  });
});
