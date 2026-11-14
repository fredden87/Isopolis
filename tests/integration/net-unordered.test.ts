/**
 * Unordered, lossy delivery (docs/MULTIPLAYER_SERVER_PLAN.md step 3.6, no server): the reliable layer
 * delivers every reliable frame exactly once and in order through 30 % loss, duplicates and reordering
 * (real DIFF frames, some far larger than a datagram), its unreliable frames are never sent again, its
 * buffers stay bounded, and the test network of `DelayedLink` (`?mplatency`, `?mpjitter`, `?mploss`)
 * behaves as documented over a stream and over datagrams.
 */
import { describe, expect, it } from 'vitest';
import { DatagramLink, DGRAM, LINK, type LinkOptions } from '@core/net/datagram';
import type { ServerLink } from '@core/net/link';
import { DelayedLink, networkSimFrom } from '@core/net/serverTransport';
import { decodeServer, encodeServer, MSG } from '@core/net/wire';
import type { SimState } from '@core/worker/protocol';

/** A seeded random (LCG). */
const rng = (seed: number) => {
  let r = seed >>> 0;
  return (): number => {
    r = (r * 1664525 + 1013904223) >>> 0;
    return r / 2 ** 32;
  };
};

interface Chaos {
  drop?: boolean;
  dup?: boolean;
  /** In steps of 10 ms. */
  delay?: number;
}

/**
 * Two links joined by a network the test drives: every datagram is held until run() delivers it;
 * `chaos` decides per datagram (drop, duplicate, delay); due datagrams are delivered shuffled.
 */
function pair(o: { chaos?: (d: Uint8Array) => Chaos; options?: LinkOptions } = {}) {
  let now = 0;
  const wire: Array<{ to: 'a' | 'b'; at: number; d: Uint8Array }> = [];
  const got: Record<'a' | 'b', Uint8Array[]> = { a: [], b: [] };
  const closed: Record<'a' | 'b', string | null> = { a: null, b: null };
  const chaos = o.chaos ?? ((): Chaos => ({}));
  const make = (me: 'a' | 'b', other: 'a' | 'b'): DatagramLink =>
    new DatagramLink({
      sendDatagram: (d) => {
        const c = chaos(d);
        if (c.drop) return;
        for (let i = 0; i < (c.dup ? 2 : 1); i++) wire.push({ to: other, at: now + 10 * (c.delay ?? 0), d: d.slice() });
      },
      onFrame: (f) => got[me].push(f.slice()),
      onClose: (r) => {
        closed[me] = r;
      },
      now: () => now,
      setInterval: () => null,
      clearInterval: () => undefined,
      ...(o.options ? { options: o.options } : {}),
    });
  const links = { a: make('a', 'b'), b: make('b', 'a') };
  const run = (ms: number, shuffle = rng(1)): void => {
    for (let t = 0; t < ms; t += 10) {
      now += 10;
      const due = wire.filter((w) => w.at <= now);
      for (const w of due) wire.splice(wire.indexOf(w), 1);
      due.sort(() => shuffle() - 0.5);
      for (const w of due) links[w.to].receive(w.d);
      links.a.tick();
      links.b.tick();
    }
  };
  return { links, got, closed, run };
}

/** A DIFF frame number `n`, with `pad` bytes of events so that some do not fit in one datagram. */
function diff(n: number, pad = 0): Uint8Array {
  return encodeServer({
    t: 'diff',
    msg: { t: 'diff', state: { tick: n, size: 64 } as unknown as SimState, layers: [], structures: null, models: [], events: pad ? [['pad', 'z'.repeat(pad)]] : [] },
  });
}

function diffTick(f: Uint8Array): number {
  const m = decodeServer(f);
  if (m.t !== 'diff') throw new Error(`not a diff: ${m.t}`);
  return m.msg.state.tick;
}

describe('the reliable layer under loss and reordering', () => {
  it('30 % loss, duplicates and reordering: every DIFF arrives once and in order', () => {
    const r = rng(2024);
    const net = pair({ chaos: () => ({ drop: r() < 0.3, dup: r() < 0.15, delay: Math.floor(r() * 10) }) });
    const sent: number[] = [];
    for (let i = 1; i <= 300; i++) {
      // Every seventh DIFF is a big one (a snapshot-sized burst after a build).
      net.links.a.send(diff(i, i % 7 === 0 ? 20000 : i % 3 === 0 ? 900 : 0), true);
      sent.push(i);
      // Cursors beside them: unreliable, may drop, never resent.
      net.links.a.send(new Uint8Array([MSG.S_CURSOR, i & 0xff, 0, 0, 0, 0, 0, 0, 0]), false);
      if (i % 4 === 0) net.run(10, r);
    }
    net.run(120_000, r);
    const diffs = net.got.b.filter((f) => f[0] === MSG.DIFF).map(diffTick);
    expect(diffs).toEqual(sent);
    expect(net.links.a.flushed).toBe(true);
    expect(net.links.a.stats.resent).toBeGreaterThan(50);
    expect(net.links.b.stats.duplicates).toBeGreaterThan(0);
    expect(net.links.b.stats.reordered).toBeGreaterThan(0);
    // Unreliable ones: fewer than sent (some lost), never retransmitted.
    const cursors = net.got.b.filter((f) => f[0] === MSG.S_CURSOR).length;
    expect(cursors).toBeLessThan(300);
    expect(cursors).toBeGreaterThan(100);
    expect(net.closed).toEqual({ a: null, b: null });
  });

  it('both directions at once keep their own order', () => {
    const r = rng(77);
    const net = pair({ chaos: () => ({ drop: r() < 0.3, delay: Math.floor(r() * 6) }) });
    for (let i = 1; i <= 120; i++) {
      net.links.a.send(diff(i, i % 5 === 0 ? 5000 : 0));
      net.links.b.send(diff(1000 + i));
      if (i % 3 === 0) net.run(10, r);
    }
    net.run(60_000, r);
    expect(net.got.b.map(diffTick)).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
    expect(net.got.a.map(diffTick)).toEqual(Array.from({ length: 120 }, (_, i) => 1001 + i));
  });

  it('a 1 MB snapshot through 30 % loss arrives whole, with the buffers bounded', () => {
    const r = rng(9);
    const net = pair({ chaos: () => ({ drop: r() < 0.3, delay: Math.floor(r() * 5) }) });
    const big = new Uint8Array(1024 * 1024);
    for (let i = 0; i < big.length; i++) big[i] = (i * 13 + (i >> 9)) & 0xff;
    net.links.a.send(new Uint8Array([MSG.SNAPSHOT]), true);
    net.links.a.send(big, true);
    net.links.a.send(diff(1), true);
    // The sender holds what does not fit the window: its queue, not the receiver's memory.
    expect(net.links.a.buffered()).toBeGreaterThan(1024 * 1024);
    net.run(300_000, r);
    expect(net.got.b).toHaveLength(3);
    expect(net.got.b[1]).toEqual(big);
    expect(diffTick(net.got.b[2]!)).toBe(1);
    expect(net.links.a.stats.maxInFlight).toBeLessThanOrEqual(LINK.window);
    expect(net.links.b.stats.maxAheadBytes).toBeLessThanOrEqual(LINK.aheadBytes);
    expect(net.links.b.stats.dropped).toBe(0);
    expect(net.links.a.buffered()).toBe(0);
  });

  it('a flood of far-ahead datagrams is dropped and holds no memory', () => {
    const net = pair();
    const flood = (seq: number): Uint8Array => {
      const d = new Uint8Array(6 + 1000);
      d[0] = DGRAM.RELIABLE;
      new DataView(d.buffer).setUint32(1, seq, true);
      return d;
    };
    // Seq 2..N while seq 1 is missing: only `window` of them are kept (and at most `aheadBytes`).
    for (let seq = 2; seq < 5000; seq++) net.links.b.receive(flood(seq));
    expect(net.links.b.stats.maxAheadBytes).toBeLessThanOrEqual(LINK.aheadBytes);
    expect(net.links.b.stats.dropped).toBeGreaterThan(4000);
    expect(net.got.b).toEqual([]);
  });

  it('with real timers: latency, jitter and 30 % loss still deliver every frame in order', async () => {
    const r = rng(5);
    const got: number[] = [];
    let a: DatagramLink | null = null;
    let b: DatagramLink | null = null;
    const net = (to: () => DatagramLink | null) => (d: Uint8Array): void => {
      if (r() < 0.3) return;
      const copy = d.slice();
      setTimeout(() => to()?.receive(copy), 2 + r() * 12);
    };
    a = new DatagramLink({ sendDatagram: net(() => b), options: { tickMs: 10 } });
    b = new DatagramLink({
      sendDatagram: net(() => a),
      onFrame: (f) => got.push(diffTick(f)),
      options: { tickMs: 10 },
    });
    for (let i = 1; i <= 60; i++) a.send(diff(i, i % 10 === 0 ? 8000 : 0));
    for (const end = Date.now() + 20_000; (got.length < 60 || !a.flushed) && Date.now() < end; ) await new Promise((res) => setTimeout(res, 20));
    a.end('done', false);
    b.end('done', false);
    expect(got).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
  }, 30_000);
});

/** One end of an in-memory stream link (a WebSocket's behaviour: everything reliable and in order). */
class MemoryLink implements ServerLink {
  readonly kind = 'ws' as const;
  open = true;
  onMessage: ((bytes: Uint8Array) => void) | null = null;
  onClose: ((reason: string) => void) | null = null;
  peer: MemoryLink | null = null;

  send(bytes: Uint8Array, _reliable?: boolean): void {
    queueMicrotask(() => this.peer?.onMessage?.(bytes));
  }

  close(): void {
    this.open = false;
  }
}

function streamPair(): { a: MemoryLink; b: MemoryLink } {
  const a = new MemoryLink();
  const b = new MemoryLink();
  a.peer = b;
  b.peer = a;
  return { a, b };
}

describe('DelayedLink, the test network of ?mplatency, ?mpjitter and ?mploss', () => {
  it('reads the page parameters', () => {
    expect(networkSimFrom(new URLSearchParams(''))).toBeNull();
    expect(networkSimFrom(new URLSearchParams('mplatency=80&mpjitter=30&mploss=0.1'))).toEqual({ latencyMs: 80, jitterMs: 30, loss: 0.1 });
    expect(networkSimFrom(new URLSearchParams('mplatency=-5&mploss=banana'))).toBeNull();
    expect(networkSimFrom(new URLSearchParams('mploss=7'))?.loss).toBeLessThan(1);
  });

  it('over a stream only the unreliable frames are lost; all frames are delayed and stay in order', async () => {
    const { a, b } = streamPair();
    // Frames of `a`'s side go through the simulated network on their way out and in.
    const delayed = new DelayedLink(a, { latencyMs: 40, jitterMs: 30, loss: 0.5, random: rng(4) });
    const heard: number[] = [];
    const t0 = performance.now();
    let firstAt = 0;
    b.onMessage = () => undefined;
    delayed.onMessage = (f) => {
      if (!firstAt) firstAt = performance.now() - t0;
      heard.push(f[1] ?? 0);
    };
    const reliable: number[] = [];
    for (let i = 0; i < 40; i++) {
      // Both kinds from the far end, to the delayed end.
      b.send(new Uint8Array([i % 2 === 0 ? MSG.DIFF : MSG.S_CURSOR, i]), i % 2 === 0);
      reliable.push(i);
    }
    await new Promise((r) => setTimeout(r, 400));
    const reliableHeard = heard.filter((i) => i % 2 === 0);
    expect(reliableHeard).toEqual(reliable.filter((i) => i % 2 === 0));
    expect(heard.filter((i) => i % 2 === 1).length).toBeLessThan(20);
    expect(delayed.stats.lost).toBeGreaterThan(3);
    expect(firstAt).toBeGreaterThanOrEqual(35);
    // Out: reliable frames all go out, in order; unreliable ones are lost with the same chance.
    const got: number[] = [];
    b.onMessage = (f) => got.push(f[1] ?? 0);
    for (let i = 0; i < 40; i++) delayed.send(new Uint8Array([MSG.CURSOR, i]), i % 2 === 0);
    await new Promise((r) => setTimeout(r, 400));
    expect(got.filter((i) => i % 2 === 0)).toEqual(Array.from({ length: 20 }, (_, i) => i * 2));
    expect(got.filter((i) => i % 2 === 1).length).toBeLessThan(20);
  });

  it('over datagrams the simulation goes below the reliable layer (the link simulates, the frames pass straight through)', () => {
    const calls: unknown[] = [];
    const sent: boolean[] = [];
    const inner = {
      kind: 'webrtc' as const,
      open: true,
      onMessage: null as ServerLink['onMessage'],
      onClose: null as ServerLink['onClose'],
      simulate: (s: unknown) => calls.push(s),
      send: (_b: Uint8Array, reliable: boolean) => void sent.push(reliable),
      close: () => undefined,
    };
    const delayed = new DelayedLink(inner, { latencyMs: 25, jitterMs: 5, loss: 0.3 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ latencyMs: 25, jitterMs: 5, loss: 0.3 });
    expect(delayed.kind).toBe('webrtc');
    delayed.send(new Uint8Array([1]), true);
    delayed.send(new Uint8Array([2]), false);
    expect(sent).toEqual([true, false]);
    const heard: number[] = [];
    delayed.onMessage = (f) => heard.push(f[0] ?? 0);
    inner.onMessage?.(new Uint8Array([9]));
    expect(heard).toEqual([9]);
  });
});
