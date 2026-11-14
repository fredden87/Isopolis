/**
 * Soak test of the city server (docs/MULTIPLAYER_SERVER_PLAN.md steps 4.4 and 4.6): 16 bots, each a
 * real `ServerSession` + `SimClient` over a WebSocket, build at Warp on a 256x256 city for
 * SOAK_SECONDS (default 60; the plan's run is 600). Budgets asserted:
 *
 *   - server CPU per tick under 8 ms (the simulation worker's own `core.perf` model: its average
 *     milliseconds per tick, measured by the host that runs the ticks),
 *   - DIFF bytes per second per client under 30 KB/s,
 *   - no heap growth of the main process (server and the 16 bots' mirrors) beyond a sane bound,
 *   - nobody is dropped, and the bots' mirrors still agree at the end.
 *
 * A measurement table is printed with console.log (also for the first SNAPSHOT of a 256x256 city and
 * the DIFF rate with 8 players). The soak config has no globalSetup, so the server is built here.
 *
 *   SOAK_SECONDS=600 npm run soak -- tests/soak/server.soak.ts
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { runInNewContext } from 'node:vm';
import { setFlagsFromString } from 'node:v8';
import { beforeAll, describe, expect, it } from 'vitest';
import { BulldozerCommands } from '@features/bulldozer/contracts';
import { BudgetCommands } from '@features/budget/contracts';
import { TransportCommands } from '@features/transport/contracts';
import { ZONE_COM_LIGHT, ZONE_IND_LIGHT, ZONE_RES_LIGHT, ZoningCommands } from '@features/zoning/contracts';
import { CoreCommands, CoreModels } from '@core/sim';
import { encodeServer, MSG } from '@core/net/wire';
import { buildServer } from '../../server/build.mjs';
import { joinPlayer, until, type TestPlayer, type TestServer, startServer } from '../integration/serverHarness';

const SECONDS = Math.max(10, Number(process.env['SOAK_SECONDS'] ?? 60));
const SIZE = 256;
const KB = 1024;
/** Budgets of the plan (step 4.6). */
const BUDGET = { tickMs: 8, diffBytesPerSecond: 30 * KB, heapGrowthMb: 100 };

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as (() => void) | undefined;
/** Heap in use after a full collection (MB). */
function heapMb(): number {
  collect?.();
  return process.memoryUsage().heapUsed / (KB * KB);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (xs: number[], p: number): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};

async function bigServer(players: number, terrain: Record<string, number | boolean> | undefined): Promise<TestServer> {
  return startServer({
    cities: {
      city: {
        newGame: { size: SIZE, seed: 4242, difficulty: 0, ...(terrain ? { terrain } : {}) },
        maxPlayers: players,
        maxPerAddress: players + 4,
        holdMs: 2000,
      },
    },
  });
}

interface Bot {
  index: number;
  p: TestPlayer;
  /** Bytes of every frame, and of DIFF frames, since counting started. */
  bytes: number;
  diffBytes: number;
  diffs: number;
  ok: number;
  failed: number;
  inFlight: number;
  step: number;
  timer: ReturnType<typeof setInterval> | null;
  errors: Map<string, number>;
}

/** A bot joins the city and counts the bytes it receives from then on. */
async function spawnBot(server: TestServer, index: number): Promise<Bot> {
  const p = await joinPlayer(server, `Bot ${index + 1}`);
  const bot: Bot = { index, p, bytes: 0, diffBytes: 0, diffs: 0, ok: 0, failed: 0, inFlight: 0, step: index * 7, timer: null, errors: new Map() };
  const link = p.links[0]!;
  const inner = link.onMessage!;
  link.onMessage = (b) => {
    bot.bytes += b.length;
    if (b[0] === MSG.DIFF) {
      bot.diffBytes += b.length;
      bot.diffs++;
    }
    inner(b);
  };
  return bot;
}

const rowTiles = (y: number, x0: number, n: number): number[] => Array.from({ length: n }, (_, k) => y * SIZE + x0 + k);

/** One thing the bot does: roads, zones, a building, a bulldozed strip, in its own 16-column lane. */
function act(bot: Bot): void {
  if (bot.inFlight >= 6) return;
  const c = bot.p.client;
  const x0 = (bot.index * 16) % SIZE;
  const k = bot.step++;
  const row = 4 + ((k * 3 + bot.index * 5) % (SIZE - 12));
  let run: Promise<{ ok: boolean; error?: string }>;
  switch (k % 7) {
    case 0:
      run = c.exec(TransportCommands.Build, { kind: 'road', tiles: rowTiles(row, x0, 16) });
      break;
    case 1:
      run = c.exec(ZoningCommands.Zone, { zone: ZONE_RES_LIGHT, tiles: rowTiles(row + 1, x0, 16) });
      break;
    case 2:
      run = c.exec(ZoningCommands.Zone, { zone: ZONE_COM_LIGHT, tiles: rowTiles(row - 1, x0, 16) });
      break;
    case 3:
      run = c.exec(ZoningCommands.Zone, { zone: ZONE_IND_LIGHT, tiles: rowTiles(row + 2, x0, 16) });
      break;
    case 4:
      run = c.exec(CoreCommands.PlaceStructure, { key: k % 14 < 7 ? 'services.police' : 'services.fire', x: x0 + (k % 12), y: row + 4 });
      break;
    case 5:
      run = c.exec(BulldozerCommands.Clear, { tiles: rowTiles(row + 1, x0 + (k % 5), 6) });
      break;
    default:
      run = bot.index === 0 && c.state.funds < 6000 ? c.exec(BudgetCommands.IssueBond, undefined) : c.exec(CoreCommands.Undo, undefined);
  }
  bot.inFlight++;
  void run.then((r) => {
    bot.inFlight--;
    if (r.ok) bot.ok++;
    else {
      bot.failed++;
      const why = String(r.error ?? 'failed').replace(/[0-9]+/g, 'N').slice(0, 60);
      bot.errors.set(why, (bot.errors.get(why) ?? 0) + 1);
    }
  });
}

function startBots(bots: Bot[], everyMs = 250): void {
  for (const bot of bots) bot.timer = setInterval(() => act(bot), everyMs + (bot.index % 5) * 13);
}
function stopBots(bots: Bot[]): void {
  for (const bot of bots) if (bot.timer) clearInterval(bot.timer);
}

/** Runs Warp for `seconds`, sampling the worker's `core.perf` every second. */
async function runAtWarp(server: TestServer, bots: Bot[], seconds: number, onSecond?: (s: number) => void): Promise<{ tickMs: number[]; tps: number[]; ticks: number; wallMs: number }> {
  const owner = bots[0]!;
  expect((await owner.p.client.exec(CoreCommands.Found, undefined)).ok).toBe(true);
  // Power for the zones, so the city grows instead of idling.
  await owner.p.client.exec(CoreCommands.PlaceStructure, { key: 'power.coal', x: 130, y: 130 });
  expect((await owner.p.client.exec(CoreCommands.SetSpeed, { speed: 4 })).ok).toBe(true);
  for (const bot of bots) {
    bot.bytes = 0;
    bot.diffBytes = 0;
    bot.diffs = 0;
  }
  const tick0 = owner.p.client.state.tick;
  const t0 = Date.now();
  const tickMs: number[] = [];
  const tps: number[] = [];
  startBots(bots);
  for (let s = 1; s <= seconds; s++) {
    await sleep(1000);
    const perf = owner.p.client.models.get(CoreModels.Perf);
    if (perf && s > 3) {
      tickMs.push(perf.tickMs);
      tps.push(perf.ticksPerSecond);
    }
    onSecond?.(s);
  }
  const wallMs = Date.now() - t0;
  stopBots(bots);
  void server;
  return { tickMs, tps, ticks: owner.p.client.state.tick - tick0, wallMs };
}

/** Pauses the city, lets every bot catch up and checks that every mirror is the same. */
async function expectSameWorlds(bots: Bot[]): Promise<void> {
  await until(() => bots.every((b) => b.inFlight === 0), 30000, 'the bots to be answered');
  expect((await bots[0]!.p.client.exec(CoreCommands.SetSpeed, { speed: 0 })).ok).toBe(true);
  let last = -1;
  let since = 0;
  await until(
    () => {
      const ticks = bots.map((b) => b.p.client.state.tick);
      const t = ticks[0]!;
      if (!ticks.every((x) => x === t) || t !== last) {
        last = t;
        since = Date.now();
        return false;
      }
      return Date.now() - since > 600;
    },
    60000,
    'the bots to settle on one tick',
  );
  const ref = bots[0]!.p.client;
  for (const bot of bots.slice(1)) {
    const c = bot.p.client;
    expect([...c.world.layers.keys()].sort()).toEqual([...ref.world.layers.keys()].sort());
    for (const [id, layer] of ref.world.layers) {
      const a = Buffer.from(layer.data.buffer, layer.data.byteOffset, layer.data.byteLength);
      const other = c.world.layers.get(id)!.data;
      const b = Buffer.from(other.buffer, other.byteOffset, other.byteLength);
      if (!a.equals(b)) throw new Error(`layer ${id} of bot ${bot.index + 1} differs from bot 1's`);
    }
    expect(c.world.structures.size).toBe(ref.world.structures.size);
    expect(c.state.funds).toBe(ref.state.funds);
  }
}

beforeAll(async () => {
  await buildServer();
}, 120000);

describe('city server soak', () => {
  it('measures the first SNAPSHOT and the join time of a 256x256 city', async () => {
    const server = await bigServer(4, undefined);
    try {
      const t0 = performance.now();
      const first = await joinPlayer(server, 'First');
      const coldMs = performance.now() - t0;
      expect(first.client.state.size).toBe(SIZE);
      const city = server.mp.cities.get('main')!;
      const snap = encodeServer({ t: 'snapshot', msg: city.mirror.snapshot('load') });
      const t1 = performance.now();
      const second = await joinPlayer(server, 'Second');
      const warmMs = performance.now() - t1;
      console.log(
        `[measure] 256x256 city with natural terrain: first SNAPSHOT ${(snap.length / KB).toFixed(1)} KB, ` +
          `join of the first player (starts the city) ${coldMs.toFixed(0)} ms, join of the next player ${warmMs.toFixed(0)} ms`,
      );
      expect(snap.length).toBeLessThan(4 * KB * KB);
      expect(warmMs).toBeLessThan(5000);
      first.session.leave();
      second.session.leave();
    } finally {
      await server.close();
    }
  }, 180000);

  it('8 players at Warp on a 256x256 city: DIFF bytes per second per client', async () => {
    const seconds = Math.min(20, SECONDS);
    const server = await bigServer(8, { flat: true });
    const bots: Bot[] = [];
    try {
      for (let i = 0; i < 8; i++) bots.push(await spawnBot(server, i));
      const run = await runAtWarp(server, bots, seconds);
      const rates = bots.map((b) => b.diffBytes / (run.wallMs / 1000));
      const frames = bots.map((b) => b.diffs / (run.wallMs / 1000));
      console.log(
        `[measure] 8 players, 256x256, Warp, ${seconds} s: DIFF per client mean ${(mean(rates) / KB).toFixed(1)} KB/s, max ${(Math.max(...rates) / KB).toFixed(1)} KB/s ` +
          `(${mean(frames).toFixed(1)} DIFF frames/s); worker ${mean(run.tickMs).toFixed(2)} ms/tick, ${(run.ticks / (run.wallMs / 1000)).toFixed(0)} ticks/s`,
      );
      expect(Math.max(...rates)).toBeLessThan(BUDGET.diffBytesPerSecond);
      expect(bots.every((b) => b.p.session.status === 'joined')).toBe(true);
    } finally {
      stopBots(bots);
      for (const b of bots) b.p.session.leave();
      await server.close();
    }
  }, 300000);

  it(`16 bots build at Warp on a 256x256 city for ${SECONDS} s within budget`, async () => {
    const server = await bigServer(16, { flat: true });
    const bots: Bot[] = [];
    const loop = monitorEventLoopDelay({ resolution: 10 });
    try {
      const joinMs: number[] = [];
      for (let i = 0; i < 16; i++) {
        const t0 = performance.now();
        bots.push(await spawnBot(server, i));
        joinMs.push(performance.now() - t0);
      }
      expect(bots.every((b) => b.p.session.status === 'joined')).toBe(true);
      const heapStart = heapMb();
      let heapMid = heapStart;
      const midAt = Math.max(5, Math.floor(SECONDS * 0.25));
      loop.enable();
      const run = await runAtWarp(server, bots, SECONDS, (s) => {
        if (s === midAt) heapMid = heapMb();
      });
      loop.disable();
      const fundsEnd = bots[0]!.p.client.state.funds;
      const month = bots[0]!.p.client.state.year * 12 + bots[0]!.p.client.state.month;
      await expectSameWorlds(bots);
      const heapEnd = heapMb();
      const rss = process.memoryUsage().rss / (KB * KB);

      const rates = bots.map((b) => b.diffBytes / (run.wallMs / 1000));
      const totals = bots.map((b) => b.bytes / (run.wallMs / 1000));
      const ok = bots.reduce((n, b) => n + b.ok, 0);
      const failed = bots.reduce((n, b) => n + b.failed, 0);
      const reasons = new Map<string, number>();
      for (const b of bots) for (const [k, v] of b.errors) reasons.set(k, (reasons.get(k) ?? 0) + v);
      const top = [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const tickMean = mean(run.tickMs);
      const tickP95 = pct(run.tickMs, 0.95);
      const tickMax = Math.max(0, ...run.tickMs);

      const table = [
        ['clients', `${bots.length} bots on a ${SIZE}x${SIZE} city, ${(run.wallMs / 1000).toFixed(0)} s at Warp`],
        ['join (ms, mean / max)', `${mean(joinMs).toFixed(0)} / ${Math.max(...joinMs).toFixed(0)}`],
        ['ticks run', `${run.ticks} (${(run.ticks / (run.wallMs / 1000)).toFixed(0)} per second), ${month} months in, funds ¤${fundsEnd}`],
        ['server CPU per tick (ms)', `mean ${tickMean.toFixed(2)}, p95 ${tickP95.toFixed(2)}, max ${tickMax.toFixed(2)}  [budget < ${BUDGET.tickMs}]`],
        ['DIFF per client (KB/s)', `mean ${(mean(rates) / KB).toFixed(1)}, max ${(Math.max(...rates) / KB).toFixed(1)}  [budget < ${BUDGET.diffBytesPerSecond / KB}]`],
        ['all frames per client (KB/s)', `mean ${(mean(totals) / KB).toFixed(1)}, max ${(Math.max(...totals) / KB).toFixed(1)}`],
        ['commands', `${ok} ok, ${failed} refused (${top.map(([k, v]) => `${v}× ${k}`).join('; ')})`],
        ['main-process heap (MB)', `start ${heapStart.toFixed(0)}, at ${midAt} s ${heapMid.toFixed(0)}, end ${heapEnd.toFixed(0)} (growth after warm-up ${(heapEnd - heapMid).toFixed(0)})  [budget < ${BUDGET.heapGrowthMb}]`],
        ['main-process RSS (MB)', rss.toFixed(0)],
        ['event loop delay (ms)', `mean ${(loop.mean / 1e6).toFixed(1)}, p99 ${(loop.percentile(99) / 1e6).toFixed(1)}, max ${(loop.max / 1e6).toFixed(1)}`],
      ];
      console.log(`[soak] city server, ${SECONDS} s\n${table.map(([k, v]) => `  ${k!.padEnd(30)} ${v}`).join('\n')}`);

      expect(run.tickMs.length).toBeGreaterThan(0);
      expect(tickMean, 'server CPU per tick').toBeLessThan(BUDGET.tickMs);
      expect(Math.max(...rates), 'DIFF bytes per second per client').toBeLessThan(BUDGET.diffBytesPerSecond);
      expect(heapEnd - heapMid, 'main-process heap growth').toBeLessThan(BUDGET.heapGrowthMb);
      expect(bots.every((b) => b.p.session.status === 'joined')).toBe(true);
      expect(ok).toBeGreaterThan(bots.length);
      expect(bots.every((b) => b.ok > 0)).toBe(true);
      expect(run.ticks).toBeGreaterThan(24 * SECONDS);
    } finally {
      loop.disable();
      stopBots(bots);
      for (const b of bots) b.p.session.leave();
      await server.close();
    }
  }, (SECONDS + 240) * 1000);
});
