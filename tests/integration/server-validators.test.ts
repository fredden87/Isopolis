/**
 * Payload validators of the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 2.4): every command
 * has one next to its definition, each accepts what the game's own UI sends, and none lets a
 * hostile payload through to kill the simulation worker.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commandNames, commandNet, commandValidator, type CommandDef } from '@core/bus/commands';
import type { SimClient } from '@core/client';
import { COMMAND_TABLE_SLICES } from '../../server/commandTable';
import { checkCommand } from '../../server/validate';
import { DEFAULT_CITY_OPTIONS } from '@core/net/wire';
import { joinPlayer, startServer, type TestServer } from './serverHarness';

const SIZE = 64;
const TILES = SIZE * SIZE;
const ctx = { size: SIZE };

/** What the game's own UI sends, one payload per command (the validator must accept it). */
const GOOD: Record<string, unknown[]> = {
  'bulldozer.blast': [{ i: 100 }],
  'bulldozer.clear': [{ tiles: [100] }, { tiles: [100, 101, 102, 103] }],
  'budget.acceptBailout': [undefined, null],
  'budget.issueBond': [undefined, null],
  'budget.repayBond': [{ id: 1 }],
  'budget.setFunding': [{ dept: 'police', level: 1 }, { dept: 'education', level: 1.2 }, { dept: 'fire', level: 0 }, { dept: 'transit', level: 0.85 }],
  'budget.setOrdinance': [{ key: 'salesLevy', on: true }, { key: 'nuclearFree', on: false }],
  'budget.setTax': [{ zone: 'r', rate: 7 }, { zone: 'c', rate: 0 }, { zone: 'i', rate: 20 }],
  'core.debugDesync': [{ funds: 500 }],
  'core.found': [undefined, null],
  'core.hash': [undefined, null],
  'core.inspect': [{ i: 0 }, { i: TILES - 1 }],
  'core.load': [{ version: 1 }],
  'core.newGame': [{}, { size: 128, seed: 12345, name: 'Isopolis', startYear: 1950, difficulty: 2, terrain: { hills: 0.4, water: 0.2, trees: 0.5, coast: true, river: false } }],
  'core.placeStructure': [{ key: 'power.coal', x: 10, y: 12 }],
  'core.rename': [{ name: 'New Haven' }],
  'core.save': [undefined, null],
  'core.setPlayer': [{ id: 3, name: 'Anna' }],
  'core.setSpeed': [{ speed: 0 }, { speed: 1 }],
  'core.step': [{ ticks: 1 }, { ticks: 1200 }],
  'core.undo': [undefined, null],
  'demo.load': [undefined, null],
  'disasters.dispatch': [{ unit: 'fire', tile: 200 }, { unit: 'police', tile: 200 }],
  'disasters.setEnabled': [{ kind: 'all', on: false }, { kind: 'flood', on: true }],
  'disasters.trigger': [{ kind: 'fire' }, { kind: 'earthquake', tile: 300 }],
  'graphs.history': [{ years: 1 }, { years: 10 }, { years: 100 }],
  'industry.setTax': [{ industry: 'heavy', adjust: -5 }, { industry: 'biotech', adjust: 3 }],
  'ports.answerBaseOffer': [{ accept: true }, { accept: false }],
  'power.line': [{ tiles: [10, 11, 12] }],
  'terrain.sculpt': [
    { tool: 'raise', x: 3, y: 4 },
    { tool: 'level', x: 63, y: 63, level: 5 },
    { tool: 'water', x: 0, y: 0, level: 4 },
    { tool: 'trees', x: 9, y: 9 },
    { tool: 'clearTrees', x: 9, y: 9 },
    { tool: 'lower', x: 9, y: 9, level: 2 },
  ],
  'terrain.setSeaLevel': [{ level: 0 }, { level: 4 }, { level: 12 }],
  'transport.build': [
    { kind: 'road', tiles: [100, 101, 102] },
    { kind: 'highway', tiles: [200, 201] },
    { kind: 'ramp', tiles: [300] },
    { kind: 'rail', tiles: [400, 401] },
    { kind: 'subway', tiles: [500, 501] },
  ],
  'transport.removeSubway': [{ tiles: [500, 501] }],
  'water.pipe': [{ tiles: [10, 11] }],
  'water.removePipes': [{ tiles: [10, 11] }],
  'zoning.dezone': [{ tiles: [100, 101] }],
  'zoning.zone': [
    { zone: 1, tiles: [100, 101] },
    { zone: 6, tiles: Array.from({ length: 4096 }, (_, i) => i) },
  ],
};

/** Commands that run for a long time or answer with the whole city: accepted payloads are not sent in the fuzz run. */
const HEAVY = new Set(['core.step', 'core.save']);

/** Commands the server refuses a client by name whatever the payload (rules.ts, validate.ts). */
const REFUSED_BY_NAME = new Set(['core.debugDesync', 'core.setPlayer']);

describe('payload validator coverage', () => {
  it('every replicated, host and local command has a validator', () => {
    const names = commandNames();
    expect(names.length).toBeGreaterThan(30);
    const modes = new Set(names.map((n) => commandNet(n)));
    expect([...modes].sort()).toEqual(['host', 'local', 'replicated']);
    const missing = names.filter((n) => !commandValidator(n));
    expect(missing, `commands without a payload validator: ${missing.join(', ')}`).toEqual([]);
  });

  it('the command table lists every slice that has a contracts.ts', () => {
    const dir = join(process.cwd(), 'src', 'features');
    const slices = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'contracts.ts')))
      .map((e) => e.name)
      .sort();
    expect([...COMMAND_TABLE_SLICES].sort()).toEqual(slices);
  });

  it('every command has a known-good payload in this test', () => {
    expect(commandNames().filter((n) => !GOOD[n])).toEqual([]);
    expect(Object.keys(GOOD).filter((n) => !commandNames().includes(n))).toEqual([]);
  });

  it('each validator accepts the payloads the UI sends', () => {
    for (const name of commandNames()) {
      const validate = commandValidator(name)!;
      for (const payload of GOOD[name] ?? []) {
        const wire = payload === undefined ? payload : JSON.parse(JSON.stringify(payload));
        expect(validate(wire, ctx), `${name} ${JSON.stringify(payload)?.slice(0, 80)}`).toBeNull();
        const check = checkCommand(name, wire, 'owner', DEFAULT_CITY_OPTIONS, SIZE);
        if (!REFUSED_BY_NAME.has(name)) expect(check.ok, `${name}: ${check.ok ? '' : check.error}`).toBe(true);
      }
    }
  });

  it('a command that is not defined, and one with a hostile payload, are refused', () => {
    expect(checkCommand('nope.nothing', {}, 'owner', DEFAULT_CITY_OPTIONS, SIZE).ok).toBe(false);
    expect(checkCommand('zoning.zone', { zone: 1, tiles: [TILES] }, 'owner', DEFAULT_CITY_OPTIONS, SIZE).ok).toBe(false);
    expect(checkCommand('zoning.zone', { zone: 1, tiles: [1], extra: 1 }, 'owner', DEFAULT_CITY_OPTIONS, SIZE).ok).toBe(false);
  });
});

// ------------------------------------------------------------------------------------ fuzz

/** A small seeded generator, so a failing run can be repeated. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const parse = (s: string): unknown => JSON.parse(s);
const deep = (n: number): unknown => {
  let v: unknown = [];
  for (let i = 0; i < n; i++) v = { a: [v] };
  return v;
};

/** Values a hostile client might put where a number, text, list or object belongs. */
const HOSTILE: unknown[] = [
  null,
  undefined,
  true,
  false,
  0,
  -0,
  -1,
  1.5,
  NaN,
  Infinity,
  -Infinity,
  1e308,
  -1e308,
  2 ** 53,
  2 ** 31,
  -(2 ** 31),
  TILES,
  TILES + 1,
  SIZE,
  '',
  'x',
  '__proto__',
  'constructor',
  'x'.repeat(5000),
  '\u0000\u0001\n',
  '1',
  [],
  [NaN],
  [-1],
  [TILES],
  [1.5],
  ['1'],
  [null],
  [[1]],
  new Array(5000).fill(1),
  {},
  { tiles: [TILES] },
  parse('{"__proto__":{"polluted":true}}'),
  parse('{"constructor":{"prototype":{"polluted":true}}}'),
  parse('{"tiles":{"length":1e9}}'),
  deep(40),
];

function mutate(good: unknown, next: () => number): unknown {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  if (good === null || typeof good !== 'object' || Array.isArray(good)) return pick(HOSTILE);
  const copy = JSON.parse(JSON.stringify(good)) as Record<string, unknown>;
  const keys = Object.keys(copy);
  switch (Math.floor(next() * 5)) {
    case 0: {
      // Replace one field by a hostile value.
      if (keys.length) copy[pick(keys)] = pick(HOSTILE);
      return copy;
    }
    case 1: {
      // An unknown field next to a good payload.
      copy[pick(['x', '__proto__', 'constructor', 'tiles', 'k'.repeat(300)])] = pick(HOSTILE);
      return copy;
    }
    case 2: {
      // A missing field.
      if (keys.length) delete copy[pick(keys)];
      return copy;
    }
    case 3: {
      // Several fields at once.
      for (const k of keys) if (next() < 0.5) copy[k] = pick(HOSTILE);
      return copy;
    }
    default:
      return pick(HOSTILE);
  }
}

function fuzzPayloads(name: string, next: () => number, count: number): unknown[] {
  const goods = GOOD[name] ?? [];
  const out: unknown[] = [...HOSTILE];
  for (let i = 0; i < count; i++) out.push(mutate(goods.length ? goods[Math.floor(next() * goods.length)] : null, next));
  return out;
}

/** What the server receives: JSON turns NaN and Infinity into null and a missing payload into null. */
function onTheWire(payload: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(payload ?? null));
  } catch {
    return null;
  }
}

const def = (name: string): CommandDef<unknown, unknown> => ({ name, undoable: false, when: 'any', net: commandNet(name) });

async function send(client: SimClient, name: string, payload: unknown): Promise<{ ok: boolean; error?: string }> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name} got no answer for ${JSON.stringify(payload)?.slice(0, 120)}`)), 20000);
  });
  try {
    const r = await Promise.race([client.exec(def(name), payload), timeout]);
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  } finally {
    clearTimeout(timer);
  }
}

describe('hostile payloads through a real city server', () => {
  let server: TestServer;
  const logs: string[] = [];

  beforeAll(async () => {
    const big = { rate: 1e6, burst: 1e6 };
    server = await startServer({
      log: (m) => void logs.push(m),
      connection: { limits: { frames: big, bytes: big, commands: big, strikes: 1e9 } },
    });
  });
  afterAll(async () => {
    await server.close();
  });

  it('the city survives every command with hostile payloads and still answers', async () => {
    const { session, client } = await joinPlayer(server, 'Fuzzer');
    expect(session.role).toBe('owner');
    expect((await client.exec(def('core.found') as CommandDef<void, void>, undefined)).ok).toBe(true);

    const next = rng(20260514);
    const names = commandNames();
    let sent = 0;
    let refused = 0;
    for (const name of names) {
      const validate = commandValidator(name)!;
      const host = commandNet(name) === 'host';
      const todo: Array<{ payload: unknown; valid: boolean }> = [];
      // The known-good payloads first (not the ones that replace the whole city).
      if (!host && !HEAVY.has(name)) for (const g of GOOD[name] ?? []) todo.push({ payload: g, valid: true });
      for (const payload of fuzzPayloads(name, next, 30)) {
        let why: string | null;
        try {
          why = validate(onTheWire(payload), ctx);
        } catch {
          why = 'threw';
        }
        // A hostile payload that happens to be valid is a legal command: only send it where that is cheap.
        if (why === null && (host || HEAVY.has(name))) continue;
        todo.push({ payload, valid: why === null });
      }
      for (let i = 0; i < todo.length; i += 32) {
        const batch = todo.slice(i, i + 32);
        const results = await Promise.all(batch.map((t) => send(client, name, t.payload)));
        results.forEach((r, k) => {
          sent++;
          if (!batch[k]!.valid) {
            refused++;
            expect(r.ok, `${name} accepted ${JSON.stringify(batch[k]!.payload)?.slice(0, 120)}`).toBe(false);
          }
        });
      }
    }
    expect(sent).toBeGreaterThan(1000);
    expect(refused).toBeGreaterThan(500);

    // The city still answers: a read, and a command that changes it.
    const hash = await client.exec(def('core.hash') as CommandDef<void, string>, undefined);
    expect(hash.ok).toBe(true);
    const named = await send(client, 'core.rename', { name: 'Still here' });
    expect(named.ok, named.error).toBe(true);
    expect(logs.filter((l) => /stopped|crash|failed/.test(l))).toEqual([]);
    session.leave();
  }, 120000);
});
