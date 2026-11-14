import { describe, expect, it } from 'vitest';
import { DatagramLink, DGRAM, LINK, type LinkOptions } from './datagram';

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
 * `chaos` decides per datagram.
 */
function pair(o: { chaos?: (d: Uint8Array) => Chaos; options?: LinkOptions; maxFrameB?: number } = {}) {
  let now = 0;
  const wire: Array<{ to: 'a' | 'b'; at: number; d: Uint8Array }> = [];
  const got: Record<'a' | 'b', Uint8Array[]> = { a: [], b: [] };
  const closed: Record<'a' | 'b', string | null> = { a: null, b: null };
  const chaos = o.chaos ?? ((): Chaos => ({}));
  const make = (me: 'a' | 'b', other: 'a' | 'b', options: LinkOptions | undefined): DatagramLink =>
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
      ...(options ? { options } : {}),
    });
  const links = { a: make('a', 'b', o.options), b: make('b', 'a', o.options) };
  /** Advances the clock by `ms` in steps of 10 ms: delivers what is due (shuffled), ticks both links. */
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
  return { links, got, closed, run, wire };
}

const frame = (i: number, size = 12): Uint8Array => {
  const f = new Uint8Array(size);
  new DataView(f.buffer).setUint32(0, i, true);
  for (let k = 4; k < size; k++) f[k] = (i + k) & 0xff;
  return f;
};
const idOf = (f: Uint8Array): number => new DataView(f.buffer, f.byteOffset).getUint32(0, true);

describe('the reliable layer (datagram.ts)', () => {
  it('reliable frames arrive once each and in order through loss, duplicates and reordering', () => {
    const r = rng(7);
    const net = pair({ chaos: () => ({ drop: r() < 0.3, dup: r() < 0.2, delay: Math.floor(r() * 8) }) });
    for (let i = 1; i <= 200; i++) {
      net.links.a.send(frame(i));
      if (i % 5 === 0) net.run(10, r);
    }
    net.run(8000, r);
    expect(net.got.b.map(idOf)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    expect(net.links.a.flushed).toBe(true);
    expect(net.links.a.stats.resent).toBeGreaterThan(20);
    expect(net.links.b.stats.duplicates).toBeGreaterThan(0);
    expect(net.links.b.stats.reordered).toBeGreaterThan(0);
    expect(net.closed).toEqual({ a: null, b: null });
  });

  it('unreliable frames come as they arrive (some lost, some late) and are never sent again', () => {
    const r = rng(3);
    const net = pair({ chaos: () => ({ drop: r() < 0.2, delay: Math.floor(r() * 4) }) });
    for (let i = 1; i <= 100; i++) {
      net.links.b.send(frame(i), false);
      net.run(10, r);
    }
    net.run(1000, r);
    const ids = net.got.a.map(idOf);
    expect(ids.length).toBeGreaterThan(60);
    expect(ids.length).toBeLessThan(100);
    expect(ids.some((s, i) => i > 0 && s < (ids[i - 1] ?? 0))).toBe(true);
    expect(net.links.b.stats.resent).toBe(0);
  });

  it('a reliable frame lost behind later ones holds only the reliable ones back, not the unreliable ones', () => {
    let n = 0;
    const net = pair({ chaos: (d) => ({ drop: d[0] === DGRAM.RELIABLE && n++ === 0 }) });
    net.links.a.send(frame(1));
    net.links.a.send(frame(2));
    net.links.a.send(frame(99), false);
    net.run(10);
    expect(net.got.b.map(idOf)).toEqual([99]);
    net.run(LINK.rtoMs + 50);
    expect(net.got.b.slice(1).map(idOf)).toEqual([1, 2]);
  });

  it('the acknowledgement mask: datagrams that arrived after a gap are not sent again', () => {
    let n = 0;
    const net = pair({ chaos: (d) => ({ drop: d[0] === DGRAM.RELIABLE && n++ === 0 }) });
    for (let i = 1; i <= 10; i++) net.links.a.send(frame(i));
    net.run(LINK.rtoMs + 100);
    expect(net.got.b.map(idOf)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(net.links.a.stats.resent).toBe(1);
  });

  it('keepalives while nothing is sent; a silent other end or a datagram never acknowledged ends the link', () => {
    const net = pair();
    net.run(5000);
    expect(net.links.a.stats.acks).toBeGreaterThan(3);
    expect(net.closed).toEqual({ a: null, b: null });
    const cut = pair({ chaos: () => ({ drop: true }) });
    cut.links.a.send(frame(1));
    cut.run(LINK.deadMs + 100);
    expect(cut.closed.a).toMatch(/connection lost/);
  });

  it('CLOSE: the other end learns why, the closing end is not told its own close', () => {
    const net = pair();
    net.links.a.close('left');
    net.run(20);
    expect(net.closed.b).toBe('left');
    expect(net.closed.a).toBeNull();
    expect(net.links.a.send(frame(1))).toBe(false);
  });

  it('the first RTO is 200 ms; then it follows the round trip between 30 ms and 2 s (Karn: resent frames give no sample)', () => {
    // A 40 ms round trip: the timeout falls below the first 200 ms, so a loss is repaired sooner.
    let drop = false;
    const net = pair({ chaos: (d) => ({ drop: drop && d[0] === DGRAM.RELIABLE, delay: 2 }) });
    for (let i = 1; i <= 10; i++) {
      net.links.a.send(frame(i));
      net.run(100);
    }
    expect(net.links.a.stats.resent).toBe(0);
    drop = true;
    net.links.a.send(frame(11));
    drop = false;
    // Lost once; resent after the (adapted) timeout, well before the initial 200 ms would have fired twice.
    net.run(150);
    expect(net.links.a.stats.resent).toBe(1);
    expect(net.got.b.map(idOf).at(-1)).toBe(11);
    // And the first one is 200 ms: nothing is resent earlier.
    const first = pair({ chaos: (d) => ({ drop: d[0] === DGRAM.RELIABLE }) });
    first.links.a.send(frame(1));
    first.run(190);
    expect(first.links.a.stats.resent).toBe(0);
    first.run(30);
    expect(first.links.a.stats.resent).toBe(1);
  });

  it('a frame larger than one datagram is cut into chunks and put together in order', () => {
    const r = rng(11);
    const net = pair({ chaos: () => ({ drop: r() < 0.25, dup: r() < 0.1, delay: Math.floor(r() * 6) }) });
    const big = new Uint8Array(300_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + (i >> 8)) & 0xff;
    net.links.a.send(frame(1));
    net.links.a.send(big);
    net.links.a.send(frame(2));
    net.run(60000, r);
    expect(net.got.b.length).toBe(3);
    expect(idOf(net.got.b[0]!)).toBe(1);
    expect(net.got.b[1]).toEqual(big);
    expect(idOf(net.got.b[2]!)).toBe(2);
    expect(net.links.a.flushed).toBe(true);
  });

  it('the buffers are bounded: at most `window` datagrams in flight and `aheadBytes` held ahead of a gap', () => {
    const r = rng(5);
    const net = pair({ chaos: () => ({ drop: r() < 0.3, delay: Math.floor(r() * 6) }) });
    const big = new Uint8Array(2_000_000).fill(7);
    net.links.a.send(big);
    expect(net.links.a.buffered()).toBeGreaterThan(1_900_000);
    net.run(200_000, r);
    expect(net.got.b[0]?.length).toBe(big.length);
    expect(net.links.a.stats.maxInFlight).toBeLessThanOrEqual(LINK.window);
    expect(net.links.b.stats.maxAheadBytes).toBeLessThanOrEqual(LINK.aheadBytes);
    expect(net.links.b.stats.dropped).toBe(0);
    expect(net.links.a.buffered()).toBe(0);
  });

  it('a frame over the receiver\'s limit closes the link instead of growing a buffer', () => {
    const net = pair({ options: { maxFrame: 20_000 } });
    net.links.a.send(new Uint8Array(100_000));
    net.run(2000);
    expect(net.closed.b).toBe('frame too large');
    expect(net.got.b).toEqual([]);
  });

  it('a sender that is never acknowledged stops accepting frames at its queue limit', () => {
    const net = pair({ chaos: () => ({ drop: true }), options: { maxQueueBytes: 10_000 } });
    let ok = true;
    for (let i = 0; i < 20 && ok; i++) ok = net.links.a.send(new Uint8Array(1000));
    expect(ok).toBe(false);
    expect(net.closed.a).toMatch(/too slow/);
  });

  it('malformed datagrams are counted and, past a limit, end the link; they never throw', () => {
    const net = pair({ options: { maxBad: 4 } });
    for (let i = 0; i < 10; i++) net.links.b.receive(new Uint8Array([200, 1, 2]));
    net.links.b.receive(new Uint8Array([DGRAM.RELIABLE, 1]));
    net.links.b.receive(new Uint8Array(0));
    expect(net.closed.b).toBe('too many malformed datagrams');
    expect(() => net.links.b.receive(new Uint8Array([DGRAM.ACK]))).not.toThrow();
  });

  it('seqs far ahead of the window are dropped, not buffered', () => {
    const net = pair();
    const d = new Uint8Array(7 + 10);
    d[0] = DGRAM.RELIABLE;
    new DataView(d.buffer).setUint32(1, 100_000, true);
    net.links.b.receive(d);
    expect(net.links.b.stats.dropped).toBe(1);
    expect(net.links.b.stats.maxAheadBytes).toBe(0);
    expect(net.got.b).toEqual([]);
  });

  /** A RELIABLE datagram as a hostile peer would write it: seq, the `more` flag, a payload. */
  const reliable = (seq: number, more: boolean, payload: Uint8Array): Uint8Array => {
    const d = new Uint8Array(6 + payload.length);
    d[0] = DGRAM.RELIABLE;
    new DataView(d.buffer).setUint32(1, seq, true);
    d[5] = more ? 1 : 0;
    d.set(payload, 6);
    return d;
  };

  it('empty continuation chunks are malformed: they never pile up in the reassembly', () => {
    const net = pair();
    for (let seq = 1; seq <= 10_000 && !net.closed.b; seq++) net.links.b.receive(reliable(seq, true, new Uint8Array(0)));
    expect(net.closed.b).toBe('too many malformed datagrams');
    expect(net.got.b).toEqual([]);
  });

  it('a frame split into many tiny chunks ends the link at a bounded number of parts', () => {
    const net = pair({ options: { maxFrame: 2560 } });
    for (let seq = 1; seq <= 10_000 && !net.closed.b; seq++) net.links.b.receive(reliable(seq, true, new Uint8Array(1)));
    expect(net.closed.b).toBe('frame in too many parts');
    expect(net.got.b).toEqual([]);
  });
});
