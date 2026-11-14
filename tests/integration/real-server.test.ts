/**
 * The city server over WebRTC on the real files (docs/MULTIPLAYER_SERVER_PLAN.md step 3.6): a real
 * in-process server with geckos.io ON, node-datachannel's RTCPeerConnection standing in for the browser,
 * and the browser's own `openServerLink` + `ServerSession` + `SimClient`. A player joins over WebRTC and
 * builds, and the state equals a WebSocket player's; datagram loss does not lose a build; malformed
 * datagrams close only their own peer; with UDP blocked (a client that may only use relayed candidates, of
 * which there are none) the client falls back to the WebSocket within 7 seconds, with a toast. The round
 * trips of both transports on this machine are printed.
 */
import { RTCIceCandidate, RTCPeerConnection, RTCSessionDescription } from 'node-datachannel/polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SimClient } from '@core/client/simClient';
import { DatagramLink } from '@core/net/datagram';
import { GeckosLink } from '@core/net/geckosTransport';
import type { ServerLink } from '@core/net/link';
import { ServerSession } from '@core/net/serverSession';
import type { GeckosFactory } from '@core/net/geckosTransport';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openServerLink } from '@core/net/serverTransport';
import { CoreCommands } from '@core/sim';
import { saveToJson } from '@core/persistence';
import { TransportCommands } from '@features/transport/contracts';
import { ZoningCommands } from '@features/zoning/contracts';
import { layerOf, memoryStorage, socketFactory, startServer, until, type TestServer } from './serverHarness';

// The browser's WebRTC, and its Origin header on the signalling requests (a fetch from a page of this origin).
const realFetch = globalThis.fetch;
let pageOrigin = '';
function pageFetch(input: Parameters<typeof fetch>[0], init: RequestInit = {}): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!pageOrigin || !url.startsWith(pageOrigin)) return realFetch(input, init);
  const withOrigin = { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Origin: pageOrigin } };
  return udpBlocked && url.includes('/.wrtc/v2/') ? blockedFetch(url, withOrigin) : realFetch(input, withOrigin);
}

/**
 * UDP "blocked": neither side learns an address of the other (the candidates are cut from the signalling), so
 * the ICE checks have nowhere to go and the data channel never opens, as when a firewall drops the UDP port.
 */
const udpBlocked = false;

/** A geckos.io client whose data channel never opens (UDP blocked). */
const neverConnects = ((): ReturnType<GeckosFactory> =>
  ({ onConnect: () => undefined, onDisconnect: () => undefined, onRaw: () => undefined, raw: { emit: () => undefined }, close: () => undefined }) as unknown as ReturnType<GeckosFactory>) as GeckosFactory;
const withoutCandidates = (sdp: unknown): unknown => (typeof sdp === 'string' ? sdp.split(/\r?\n/).filter((l) => !l.startsWith('a=candidate') && !l.startsWith('a=end-of-candidates')).join('\r\n') : sdp);
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
async function blockedFetch(url: string, init: RequestInit): Promise<Response> {
  const post = (init.method ?? 'GET') === 'POST';
  if (/\/additional-candidates$/.test(url)) return json([]);
  if (post && /\/remote-description$/.test(url) && typeof init.body === 'string') {
    const d = JSON.parse(init.body) as { sdp?: unknown };
    return realFetch(url, { ...init, body: JSON.stringify({ ...d, sdp: withoutCandidates(d.sdp) }) });
  }
  const res = await realFetch(url, init);
  if (post && /\/connections$/.test(url) && res.ok) {
    const body = (await res.json()) as { localDescription?: { sdp?: unknown } };
    if (body.localDescription) body.localDescription.sdp = withoutCandidates(body.localDescription.sdp);
    return json(body);
  }
  return res;
}

interface Player {
  session: ServerSession;
  client: SimClient;
  links: ServerLink[];
  toasts: string[];
}

let server: TestServer;

beforeAll(async () => {
  Object.assign(globalThis, { RTCPeerConnection, RTCSessionDescription, RTCIceCandidate, fetch: pageFetch });
  // The harness turns WebRTC off by default: an empty environment leaves it on.
  server = await startServer({ env: {} });
  pageOrigin = server.base.slice(0, -1);
  await until(() => server.mp.geckos !== null, 10000, 'the WebRTC endpoint');
});

afterAll(async () => {
  await server.close();
  globalThis.fetch = realFetch;
  // Let node-datachannel finish the connections being torn down, then stop its threads: a native
  // callback into a test process that is already exiting aborts it.
  await new Promise((r) => setTimeout(r, 1500));
  const ndc = (await import('node-datachannel')) as unknown as { cleanup?: () => void; default?: { cleanup?: () => void } };
  (ndc.cleanup ?? ndc.default?.cleanup)?.();
}, 20000);

/** A browser playing in the city: the transport its page parameters ask for. */
async function join(name: string, query = '', webrtc: Parameters<typeof openServerLink>[0]['webrtc'] = {}): Promise<Player> {
  const links: ServerLink[] = [];
  const toasts: string[] = [];
  const session = new ServerSession({
    city: 'main',
    name,
    local: memoryStorage(),
    session: memoryStorage(),
    reconnectMs: 20000,
    encodeSave: saveToJson,
    open: async () => {
      const link = await openServerLink({ base: server.base, params: new URLSearchParams(query), notify: (t) => toasts.push(t), socket: socketFactory(pageOrigin), webrtc });
      links.push(link);
      return link;
    },
  });
  const client = new SimClient(session.connection, { session });
  await session.connect();
  session.start();
  await client.ready;
  return { session, client, links, toasts };
}

const same = (a: SimClient, b: SimClient): boolean =>
  ['surface', 'zoning.zone'].every((id) => layerOf(a, id).join() === layerOf(b, id).join()) && [...a.world.structures.keys()].sort().join() === [...b.world.structures.keys()].sort().join();

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

describe('the city server over WebRTC', () => {
  it('offers WebRTC in /mp/health', async () => {
    const res = await fetch(new URL('/mp/health', server.base));
    const body = (await res.json()) as { transports: string[] };
    expect(body.transports).toEqual(['webrtc', 'ws']);
  });

  it('a player joins over WebRTC and builds; the state equals a WebSocket player\'s, also for a late joiner', async () => {
    const a = await join('Anna');
    expect(a.session.transportKind).toBe('WebRTC');
    expect(a.links[0]?.kind).toBe('webrtc');
    const b = await join('Bo', 'mptransport=ws');
    expect(b.session.transportKind).toBe('WebSocket');
    expect(a.toasts).toEqual([]);
    expect(server.mp.geckos?.peers()).toBe(1);
    expect(a.session.role).toBe('owner');

    const size = a.client.state.size;
    expect(size).toBeGreaterThan(0);
    expect((await a.client.exec(CoreCommands.Found, undefined)).ok).toBe(true);
    const y = Math.floor(size / 2);
    const road: number[] = [];
    for (let x = 10; x < 30; x++) road.push(y * size + x);
    expect((await a.client.exec(TransportCommands.Build, { kind: 'road', tiles: road })).ok).toBe(true);
    const zone: number[] = [];
    for (let x = 10; x < 30; x++) zone.push((y + 1) * size + x);
    const zoned = await b.client.exec(ZoningCommands.Zone, { zone: 1, tiles: zone });
    expect(zoned.ok, zoned.ok ? '' : zoned.error).toBe(true);

    await until(() => same(a.client, b.client), 8000, 'the WebRTC and WebSocket players to agree');
    expect(layerOf(a.client, 'zoning.zone')[(y + 1) * size + 12]).toBe(1);

    // A late joiner over WebRTC gets the whole city in one SNAPSHOT (many datagrams, in chunks).
    const late = await join('Cy');
    expect(late.session.transportKind).toBe('WebRTC');
    await until(() => same(late.client, b.client), 8000, 'the late WebRTC joiner to equal the WebSocket player');
    expect(server.mp.geckos?.peers()).toBe(2);

    // The round trips (pings go every 2 s): WebRTC against WebSocket on this machine.
    const rtt = { webrtc: [] as number[], ws: [] as number[] };
    await new Promise((r) => setTimeout(r, 2400));
    for (let i = 0; i < 3; i++) {
      await until(() => a.session.rtt > 0 && b.session.rtt > 0, 5000, 'pongs');
      rtt.webrtc.push(a.session.rtt);
      rtt.ws.push(b.session.rtt);
      await new Promise((r) => setTimeout(r, 2000));
    }
    console.log(`[round trip] WebRTC ${rtt.webrtc.map((n) => n.toFixed(1)).join(' ')} ms (median ${median(rtt.webrtc).toFixed(1)}), WebSocket ${rtt.ws.map((n) => n.toFixed(1)).join(' ')} ms (median ${median(rtt.ws).toFixed(1)})`);
    expect(median(rtt.webrtc)).toBeGreaterThan(0);
    expect(median(rtt.webrtc)).toBeLessThan(500);

    // Leaving over WebRTC frees the place on the server (the CLOSE says 'left').
    a.session.leave();
    late.session.leave();
    b.session.leave();
    await until(() => server.mp.geckos?.peers() === 0, 5000, 'the WebRTC peers to go');
  }, 60000);

  it('datagram loss, delay and jitter (?mploss, ?mplatency, ?mpjitter) do not lose a build', async () => {
    const a = await join('Dee', 'mplatency=30&mpjitter=20&mploss=0.15');
    expect(a.session.transportKind).toBe('WebRTC');
    const b = await join('Eli', 'mptransport=ws');
    const size = a.client.state.size;
    const y = Math.floor(size / 2) + 5;
    const road: number[] = [];
    for (let x = 12; x < 40; x++) road.push(y * size + x);
    const built = await a.client.exec(TransportCommands.Build, { kind: 'road', tiles: road });
    expect(built.ok, built.ok ? '' : built.error).toBe(true);
    await until(() => same(a.client, b.client), 15000, 'both players to see the road');
    const surface = layerOf(b.client, 'surface');
    expect(road.every((i) => (surface[i] ?? 0) !== 0)).toBe(true);
    a.session.leave();
    b.session.leave();
    await until(() => server.mp.geckos?.peers() === 0, 5000, 'the WebRTC peer to go');
  }, 60000);

  it('malformed datagrams close only that peer; the others play on', async () => {
    const a = await join('Fay');
    const before = server.mp.geckos?.peers() ?? 0;
    const origin = pageOrigin;

    // A raw channel that sends garbage: unknown kinds, truncated reliable datagrams.
    const raw = await GeckosLink.connect(origin, { timeoutMs: 8000 });
    await until(() => (server.mp.geckos?.peers() ?? 0) === before + 1, 5000, 'the raw peer');
    const channel = (raw as unknown as { channel: { raw: { emit(d: Uint8Array): void } } }).channel;
    for (let i = 0; i < 40; i++) channel.raw.emit(new Uint8Array([200 + (i % 50), 1, 2, 3]));
    await until(() => (server.mp.geckos?.peers() ?? 0) === before, 5000, 'the garbage peer to be closed');

    // A frame over the client limit (64 KB) in valid reliable chunks: closed too.
    const big = await GeckosLink.connect(origin, { timeoutMs: 8000 });
    await until(() => (server.mp.geckos?.peers() ?? 0) === before + 1, 5000, 'the second raw peer');
    const sender = new DatagramLink({
      sendDatagram: (d) => (big as unknown as { channel: { raw: { emit(d: Uint8Array): void } } }).channel.raw.emit(d),
    });
    sender.send(new Uint8Array(200_000), true);
    await until(() => (server.mp.geckos?.peers() ?? 0) === before, 5000, 'the oversize peer to be closed');
    sender.end('done', false);
    raw.close();
    big.close();

    // The honest player is untouched.
    expect(a.session.status).toBe('joined');
    const size = a.client.state.size;
    const zone: number[] = [];
    for (let x = 10; x < 14; x++) zone.push((Math.floor(size / 2) + 10) * size + x);
    const r = await a.client.exec(ZoningCommands.Zone, { zone: 1, tiles: zone });
    expect(typeof r.ok).toBe('boolean');
    a.session.leave();
    await until(() => server.mp.geckos?.peers() === 0, 5000, 'all peers to go');
  }, 60000);

  it('with UDP blocked the client falls back to the WebSocket within 7 seconds, with a toast', async () => {
    // UDP blocked as the page sees it: the data channel never opens. (A real node-datachannel client
    // with its candidates cut aborts vitest's test process natively; the server's side of abandoned
    // handshakes is tested in a plain Node process below.)
    const t0 = performance.now();
    const p = await join('Gus', '', { geckos: neverConnects });
    const took = performance.now() - t0;
    expect(p.session.transportKind).toBe('WebSocket');
    expect(p.links[0]?.kind).toBe('ws');
    expect(p.toasts).toHaveLength(1);
    expect(p.toasts[0]).toMatch(/WebRTC/);
    expect(took).toBeLessThan(7000);
    expect(took).toBeGreaterThan(1000);
    // It plays: a command round-trips over the fallback.
    const size = p.client.state.size;
    const r = await p.client.exec(ZoningCommands.Zone, { zone: 1, tiles: [(Math.floor(size / 2) + 12) * size + 20] });
    expect(typeof r.ok).toBe('boolean');
    console.log(`[fallback] WebSocket after ${Math.round(took)} ms with UDP blocked`);
    p.session.leave();
    // The half-made WebRTC connection of the blocked client does not hold a place on the server.
    expect(server.mp.geckos?.peers()).toBe(0);
  }, 30000);

  it('?mptransport=webrtc does not fall back', async () => {
    await expect(join('Hal', 'mptransport=webrtc', { timeoutMs: 1500, geckos: neverConnects })).rejects.toThrow(/WebRTC/);
  }, 30000);

  it('abandoned real WebRTC handshakes (UDP blocked, the page gives up) never take the server down', async () => {
    const script = fileURLToPath(new URL('./fixtures/abandonedHandshakes.mjs', import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [script, '25'], { cwd: process.cwd(), timeout: 120000 });
    expect(stdout).toMatch(/survived 25 abandoned handshakes; peers 0/);
  }, 130000);
});

describe('a server without WebRTC', () => {
  it('is joined over the WebSocket at once, with no toast and no wait for a data channel', async () => {
    const plain = await startServer();
    try {
      expect(plain.mp.geckos).toBeNull();
      const toasts: string[] = [];
      const t0 = performance.now();
      const link = await openServerLink({ base: plain.base, notify: (t) => toasts.push(t), socket: socketFactory(plain.base.slice(0, -1)) });
      expect(link.kind).toBe('ws');
      expect(toasts).toEqual([]);
      expect(performance.now() - t0).toBeLessThan(2000);
      link.close();
    } finally {
      await plain.close();
    }
  }, 30000);
});
