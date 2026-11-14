/**
 * The WebRTC endpoint's options (server/geckos.ts, no game files): the UDP port range, the bind address,
 * the announced addresses and the ICE servers from the environment (malformed values refused at start),
 * the announced addresses added to the candidates a page is given, and the signalling's limits
 * (connections at once, abandoned connections, request bodies, hosts) on a bare HTTP server.
 */
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { attachGeckos, attachGeckosWith, geckosAvailable, geckosOptions, withAnnounced, type GeckosEndpoint, type GeckosTuning } from '../../server/geckos';

describe("the WebRTC endpoint's environment (server/geckos.ts)", () => {
  it('reads the UDP port range, bind address, announced addresses and ICE servers', () => {
    expect(geckosOptions({})).toEqual({});
    expect(
      geckosOptions({
        ISOPOLIS_MP_UDP_PORT_MIN: '40100',
        ISOPOLIS_MP_UDP_PORT_MAX: '40110',
        ISOPOLIS_MP_UDP_BIND: '0.0.0.0',
        ISOPOLIS_MP_UDP_ANNOUNCE: '192.168.1.64, 100.93.204.122',
        ISOPOLIS_MP_ICE_SERVERS: '["stun:stun.l.google.com:19302", {"urls":["stun:a.example:3478","turn:t.example:3478"],"username":"u","credential":"p w"}]',
      }),
    ).toEqual({
      portRange: { min: 40100, max: 40110 },
      bindAddress: '0.0.0.0',
      announce: ['192.168.1.64', '100.93.204.122'],
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:a.example:3478' }, { urls: 'turn:u:p%20w@t.example:3478' }],
    });
  });

  it('refuses malformed values (the server does not start half-configured)', () => {
    for (const env of [
      { ISOPOLIS_MP_UDP_PORT_MIN: '40100' },
      { ISOPOLIS_MP_UDP_PORT_MAX: '40100' },
      { ISOPOLIS_MP_UDP_PORT_MIN: '80', ISOPOLIS_MP_UDP_PORT_MAX: '90' },
      { ISOPOLIS_MP_UDP_PORT_MIN: '40110', ISOPOLIS_MP_UDP_PORT_MAX: '40100' },
      { ISOPOLIS_MP_UDP_PORT_MIN: '40100', ISOPOLIS_MP_UDP_PORT_MAX: '70000' },
      { ISOPOLIS_MP_UDP_PORT_MIN: 'a', ISOPOLIS_MP_UDP_PORT_MAX: 'b' },
      { ISOPOLIS_MP_UDP_ANNOUNCE: '300.1.1.1' },
      { ISOPOLIS_MP_UDP_ANNOUNCE: 'lan.example' },
      { ISOPOLIS_MP_ICE_SERVERS: 'stun:stun.example' },
      { ISOPOLIS_MP_ICE_SERVERS: '{"urls":"stun:x"}' },
      { ISOPOLIS_MP_ICE_SERVERS: '["http://stun.example"]' },
      { ISOPOLIS_MP_ICE_SERVERS: '[{"urls":5}]' },
    ]) {
      expect(() => geckosOptions(env), JSON.stringify(env)).toThrow();
    }
  });

  it('is available here (node-datachannel loads) unless switched off', async () => {
    expect(await geckosAvailable({})).toEqual({ ok: true, reason: null });
    expect((await geckosAvailable({ ISOPOLIS_MP_GECKOS: '0' })).ok).toBe(false);
  });

  it('attaches nothing with ISOPOLIS_MP_GECKOS=0', async () => {
    const server = http.createServer();
    expect(await attachGeckos(server, { allow: () => true, onPeer: () => undefined, env: { ISOPOLIS_MP_GECKOS: '0' } })).toBeNull();
    expect(server.listeners('request')).toHaveLength(0);
  });

  it('adds the announced addresses once, on the shared port of the gathered candidates', () => {
    const gathered = [{ candidate: 'a=candidate:1 1 UDP 2114977791 100.93.204.122 40103 typ host', sdpMid: '0' }];
    const r = withAnnounced(gathered, ['192.168.1.64', '100.93.204.122'], false);
    expect(r.added).toBe(true);
    expect(r.list.map((c) => c.candidate)).toEqual([
      'a=candidate:1 1 UDP 2114977791 100.93.204.122 40103 typ host',
      'a=candidate:a1 1 UDP 2113955071 192.168.1.64 40103 typ host',
    ]);
    expect(r.list[1]?.sdpMid).toBe('0');
    expect(withAnnounced(gathered, ['192.168.1.64'], true)).toEqual({ list: gathered, added: false });
    expect(withAnnounced([], ['192.168.1.64'], false)).toEqual({ list: [], added: false });
  });
});

describe("the WebRTC signalling's limits (server/geckos.ts attachGeckos)", () => {
  let server: Server | null = null;
  let endpoint: GeckosEndpoint | null = null;
  afterEach(async () => {
    endpoint?.close();
    endpoint = null;
    if (server) {
      const s = server;
      await new Promise<void>((r) => s.close(() => r()));
      s.closeAllConnections?.();
    }
    server = null;
  });

  /** An HTTP server with only the WebRTC endpoint (every Origin allowed unless `allow` says otherwise). */
  const start = async (o: { allow?: (req: http.IncomingMessage) => boolean; env?: Record<string, string> } & GeckosTuning = {}): Promise<{ io: GeckosEndpoint['io']; url: string; port: number }> => {
    const s = http.createServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    server = s;
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const ep = await attachGeckosWith(s, { allow: o.allow ?? (() => true), onPeer: () => undefined, env: o.env ?? {} }, { ...(o.maxPeers ? { maxPeers: o.maxPeers } : {}), ...(o.signalTimeoutMs ? { signalTimeoutMs: o.signalTimeoutMs } : {}) });
    if (!ep) throw new Error('geckos.io did not attach');
    endpoint = ep;
    const port = (s.address() as AddressInfo).port;
    return { io: ep.io, url: `http://127.0.0.1:${port}/.wrtc/v2`, port };
  };
  const post = (url: string, init: RequestInit = {}): Promise<Response> => fetch(url, { method: 'POST', ...init, headers: { Origin: 'http://page', ...(init.headers as Record<string, string> | undefined) } });
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  it('at most maxPeers connections, also when their requests come at once (the check is not raced)', async () => {
    const { io, url } = await start({ maxPeers: 2 });
    const res = await Promise.all(Array.from({ length: 6 }, () => post(`${url}/connections`)));
    expect(res.filter((r) => r.status === 200)).toHaveLength(2);
    expect(res.filter((r) => r.status === 503)).toHaveLength(4);
    expect(io.connections.size).toBe(2);
  });

  it('a request that disconnects while its connection is being made keeps its place until it is made, then closes it', async () => {
    const { io, url } = await start({ maxPeers: 2 });
    // geckos.io's connection making held until the test lets it go (it takes a while: native setup, pauses).
    const cm = io.connectionsManager;
    const create = cm.createConnection.bind(cm);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    let made = 0;
    cm.createConnection = async (...a: unknown[]) => {
      calls++;
      await gate;
      try {
        return await create(...a);
      } finally {
        made++;
      }
    };
    // Two pages ask, then go (their requests aborted) while their connections are still being made.
    const aborted = [new AbortController(), new AbortController()];
    const gone = aborted.map((c) => post(`${url}/connections`, { signal: c.signal }).catch(() => null));
    for (const end = Date.now() + 3000; calls < 2 && Date.now() < end; ) await wait(10);
    expect(calls).toBe(2);
    for (const c of aborted) c.abort();
    await Promise.all(gone);
    await wait(50);
    // Their places are still taken: no more connections than maxPeers.
    const more = Promise.all(Array.from({ length: 3 }, () => post(`${url}/connections`)));
    await wait(100);
    release();
    expect((await more).map((r) => r.status)).toEqual([503, 503, 503]);
    // The connections made for nobody are closed (not left to the signalling timeout).
    for (const end = Date.now() + 5000; (made < 2 || io.connections.size) && Date.now() < end; ) await wait(25);
    expect(made).toBe(2);
    expect(io.connections.size).toBe(0);
    await wait(50);
    expect((await post(`${url}/connections`)).status).toBe(200);
  });

  it('a connection whose page never opens its data channel is closed (it does not hold a place for ever)', async () => {
    const { io, url } = await start({ maxPeers: 1, signalTimeoutMs: 300 });
    expect((await post(`${url}/connections`)).status).toBe(200);
    expect(io.connections.size).toBe(1);
    // The place is taken while it may still open ...
    expect((await post(`${url}/connections`)).status).toBe(503);
    // ... and free again once it was abandoned.
    for (const end = Date.now() + 5000; io.connections.size && Date.now() < end; ) await wait(25);
    expect(io.connections.size).toBe(0);
    expect((await post(`${url}/connections`)).status).toBe(200);
  });

  it("every path geckos.io takes for its routes (its pattern's unescaped '.': /xwrtc/v2/...) gets the same checks", async () => {
    const { io, url } = await start({ maxPeers: 1, allow: (req) => req.headers.origin === 'http://page' });
    const alias = url.replace('/.wrtc/', '/xwrtc/');
    expect((await post(`${alias}/connections`, { headers: { Origin: 'http://elsewhere' } })).status).toBe(403);
    expect((await post(`${url}/connections`)).status).toBe(200);
    expect((await post(`${alias}/connections`)).status).toBe(503);
    expect(io.connections.size).toBe(1);
  });

  it('a request body without a length (chunked) is refused like one over the limit, not buffered', async () => {
    const { url } = await start();
    const status = await new Promise<number>((resolve) => {
      const req = http.request(`${url}/connections/abcdefghijklmnopqrstuvwx/remote-description`, { method: 'POST', headers: { Origin: 'http://page', 'Content-Type': 'application/json' } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      });
      req.on('error', () => resolve(0));
      // No Content-Length: Node sends it chunked; 1 MB, far over the 64 KB limit.
      for (let i = 0; i < 16; i++) req.write('x'.repeat(64 * 1024));
      req.end();
    });
    expect([411, 413]).toContain(status);
  });

  it('a same-origin GET (no Origin header) is checked on its host only; a foreign host is refused', async () => {
    const { port } = await start({ allow: (req) => !!req.headers.origin && !!req.headers.host && new URL(req.headers.origin).host === req.headers.host && req.headers.host.startsWith('127.0.0.1') });
    const get = (host: string): Promise<number> =>
      new Promise((resolve) => {
        const req = http.request({ host: '127.0.0.1', port, path: '/.wrtc/v2/connections/abcdefghijklmnopqrstuvwx/additional-candidates', headers: { Host: host } }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        });
        req.on('error', () => resolve(0));
        req.end();
      });
    // Allowed host: geckos.io's own answer for an unknown connection (not a 403).
    expect(await get(`127.0.0.1:${port}`)).not.toBe(403);
    expect(await get('evil.example')).toBe(403);
  });

  it('with an announced address the additional candidates of a connection carry it', async () => {
    const { url } = await start({ env: { ISOPOLIS_MP_UDP_ANNOUNCE: '192.168.1.64' } });
    const made = (await (await post(`${url}/connections`)).json()) as { id: string };
    expect(made.id).toMatch(/^[0-9a-zA-Z]+$/);
    // libjuice gathers its candidates in the background: ask until there are some.
    let list: Array<{ candidate: string }> = [];
    for (const end = Date.now() + 5000; list.length === 0 && Date.now() < end; ) {
      const res = await fetch(`${url}/connections/${made.id}/additional-candidates`);
      list = res.ok ? ((await res.json()) as Array<{ candidate: string }>) : [];
      if (list.length === 0) await wait(50);
    }
    expect(list.length).toBeGreaterThan(0);
    const mine = list.filter((c) => c.candidate.includes('192.168.1.64'));
    expect(mine).toHaveLength(1);
    expect(mine[0]?.candidate).toMatch(/ typ host$/);
    // Asked again, it is not added a second time.
    const again = (await (await fetch(`${url}/connections/${made.id}/additional-candidates`)).json()) as Array<{ candidate: string }>;
    expect(again.filter((c) => c.candidate.includes('192.168.1.64')).length).toBeLessThanOrEqual(1);
  });
});
