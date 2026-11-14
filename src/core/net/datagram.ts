/**
 * The reliable layer under WebRTC (docs/MULTIPLAYER_SERVER_PLAN.md step 3.4), ported from gta2-web's
 * `src/net/datagram.js`. A geckos.io data channel is unordered and has no retransmissions (its own
 * "reliable" option resends a fixed number of times, unordered), so this layer numbers, acknowledges and
 * resends the frames that must arrive (SNAPSHOT, DIFF, RESULT, ROSTER, CHAT, CMD, ...) and delivers them
 * in order, and passes cursors and pings (`reliable = false`) through as they are: a lost one is never
 * sent again, the next one replaces it. It runs the same in the browser and in Node (no Node-only APIs).
 *
 * Every datagram starts with its kind (u8), little-endian:
 *
 *   UNRELIABLE  frame
 *   RELIABLE    u32 seq, u8 more, chunk            (seq counts up from 1)
 *   ACK         u32 cumulative, u32 mask           (every seq <= cumulative arrived; bit i: cumulative + 2 + i arrived)
 *   CLOSE       UTF-8 reason                       (the sender closes the connection, why)
 *
 * A frame larger than one datagram (a SNAPSHOT may be a megabyte) is cut into chunks of the reliable
 * stream: every chunk but the last has `more = 1`, and the receiver puts the frame together once the
 * last one has come in order. The reassembly is bounded by `maxFrame`.
 *
 * The sender never has more than `window` datagrams or `aheadBytes` bytes unacknowledged, so the
 * receiver's buffers of frames waiting behind a gap stay bounded as well (what is past that waits in the
 * sender's queue, which `buffered()` reports and a caller may use as back-pressure). An ACK is sent for
 * every reliable datagram received, and as a keepalive when nothing else went out for `keepaliveMs`; a
 * link that hears nothing for `deadMs`, or whose oldest reliable datagram stays unacknowledged that long,
 * is dead. The timeout follows RFC 6298 with Karn's rule: only datagrams sent once give round trip samples.
 */
import { MAX_SERVER_FRAME } from './wire';

export const DGRAM = Object.freeze({ UNRELIABLE: 0, RELIABLE: 1, ACK: 2, CLOSE: 3 });

export const LINK = Object.freeze({
  /** The first retransmission timeout, before there is a round trip sample. */
  rtoMs: 200,
  minRtoMs: 30,
  maxRtoMs: 2000,
  keepaliveMs: 1000,
  deadMs: 30000,
  /** Datagrams in flight (and so, at the receiver, seqs held ahead of a gap) at most. */
  window: 256,
  /** Bytes in flight (and held ahead of a gap) at most. */
  aheadBytes: 256 * 1024,
  tickMs: 20,
  /** Frame bytes per datagram: under the 1200 byte path MTU of WebRTC, header included. */
  chunkBytes: 1100,
  /** Largest frame this end accepts (the reassembly bound). */
  maxFrame: MAX_SERVER_FRAME,
  /** Bytes waiting to be sent (queued and in flight) before the link gives up on a client that does not read. */
  maxQueueBytes: 3 * MAX_SERVER_FRAME,
  /** Malformed datagrams tolerated before the link is closed. */
  maxBad: 32,
});

export type LinkOptions = { -readonly [K in keyof typeof LINK]?: number };

export interface DatagramLinkOptions {
  /** Hands one datagram to the channel. */
  sendDatagram(bytes: Uint8Array): void;
  /** One whole frame from the other end (reliable ones in order, each exactly once). */
  onFrame?(frame: Uint8Array): void;
  /** The link ended (the other end's CLOSE, a dead link, a protocol error): `reason`, once. */
  onClose?(reason: string): void;
  /** Is there room on the channel for an unreliable datagram? Default always. */
  canSendUnreliable?(): boolean;
  now?(): number;
  setInterval?(fn: () => void, ms: number): unknown;
  clearInterval?(timer: unknown): void;
  options?: LinkOptions;
}

export interface LinkStats {
  sent: number;
  received: number;
  reliable: number;
  unreliable: number;
  resent: number;
  acks: number;
  duplicates: number;
  reordered: number;
  dropped: number;
  bad: number;
  /** Most datagrams in flight, and most bytes held ahead of a gap, ever (the bounds a test checks). */
  maxInFlight: number;
  maxAheadBytes: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const RELIABLE_HEADER = 6;
/** The largest seq: the link ends before the counter wraps. */
const MAX_SEQ = 0xfffffff0;
/** A split frame may have at most maxFrame / MIN_PART_BYTES parts (real chunks are ~1,100 bytes). */
const MIN_PART_BYTES = 256;

interface Sent {
  bytes: Uint8Array;
  firstAt: number;
  lastAt: number;
  tries: number;
  /** The receiver holds it (selectively acknowledged) but a gap before it is still open: it keeps its place in the window. */
  sacked: boolean;
}

interface Queued {
  frame: Uint8Array;
  off: number;
}

export class DatagramLink {
  private readonly sendDatagram: (bytes: Uint8Array) => void;
  onFrame: ((frame: Uint8Array) => void) | null;
  onClose: ((reason: string) => void) | null;
  private readonly canSendUnreliable: () => boolean;
  private readonly now: () => number;
  private readonly opt: Required<LinkOptions>;
  private nextSeq = 1;
  /**
   * Sent and not yet acknowledged cumulatively, in seq order. A selectively acknowledged one stays until the gap
   * before it closes: the receiver holds it in its buffer, so it counts against the window as long as it does.
   */
  private readonly unacked = new Map<number, Sent>();
  private unackedBytes = 0;
  /** Frames waiting for room in the window, the first one partly sent. */
  private readonly queue: Queued[] = [];
  private queuedBytes = 0;
  /** The next reliable seq to deliver, and the chunks that arrived ahead of it. */
  private expected = 1;
  private readonly ahead = new Map<number, { more: boolean; chunk: Uint8Array }>();
  private aheadBytes = 0;
  /** The chunks of the frame being put together (the delivered ones with `more`). */
  private parts: Uint8Array[] = [];
  private partBytes = 0;
  private srtt: number | null = null;
  private rttvar = 0;
  private rto: number;
  private lastSent: number;
  private lastHeard: number;
  /** Why the link is over, or null. */
  closed: string | null = null;
  readonly stats: LinkStats = {
    sent: 0,
    received: 0,
    reliable: 0,
    unreliable: 0,
    resent: 0,
    acks: 0,
    duplicates: 0,
    reordered: 0,
    dropped: 0,
    bad: 0,
    maxInFlight: 0,
    maxAheadBytes: 0,
  };
  private readonly timer: unknown;
  private readonly clearTimer: (timer: unknown) => void;

  constructor(o: DatagramLinkOptions) {
    this.sendDatagram = o.sendDatagram;
    this.onFrame = o.onFrame ?? null;
    this.onClose = o.onClose ?? null;
    this.canSendUnreliable = o.canSendUnreliable ?? (() => true);
    this.now = o.now ?? (() => performance.now());
    this.opt = { ...LINK, ...o.options };
    this.rto = this.opt.rtoMs;
    this.lastSent = this.now();
    this.lastHeard = this.now();
    const si = o.setInterval ?? ((fn: () => void, ms: number): unknown => globalThis.setInterval(fn, ms));
    const ci = o.clearInterval ?? ((t: unknown): void => globalThis.clearInterval(t as ReturnType<typeof setInterval>));
    // Called as plain functions: a browser's clearInterval throws "Illegal invocation" as a method of this link.
    this.clearTimer = (t) => ci(t);
    this.timer = si(() => this.tick(), this.opt.tickMs);
    (this.timer as { unref?: () => void } | null)?.unref?.();
  }

  /**
   * Sends a frame: `reliable` ones arrive exactly once and in order (in chunks when larger than a
   * datagram); the others go as one datagram, are never sent again, and are dropped when the channel
   * has no room. The frame must not be changed until it has been sent. False when it was not accepted.
   */
  send(frame: Uint8Array, reliable = true): boolean {
    if (this.closed) return false;
    if (!reliable) {
      if (frame.length + 1 > this.opt.chunkBytes) return this.send(frame, true);
      if (!this.canSendUnreliable()) {
        this.stats.dropped++;
        return false;
      }
      this.stats.unreliable++;
      const d = new Uint8Array(1 + frame.length);
      d[0] = DGRAM.UNRELIABLE;
      d.set(frame, 1);
      this.emit(d);
      return true;
    }
    if (this.queuedBytes + this.unackedBytes + frame.length > this.opt.maxQueueBytes) {
      this.end('the connection is too slow to follow');
      return false;
    }
    this.queue.push({ frame, off: 0 });
    this.queuedBytes += frame.length;
    this.pump();
    return !this.closed;
  }

  /** Bytes sent reliably and not yet acknowledged, including those still waiting to go out. */
  buffered(): number {
    return this.queuedBytes + this.unackedBytes;
  }

  /** Every reliable frame sent so far acknowledged? */
  get flushed(): boolean {
    return this.unacked.size === 0 && this.queue.length === 0;
  }

  private emit(bytes: Uint8Array): void {
    this.lastSent = this.now();
    this.stats.sent += bytes.length;
    this.sendDatagram(bytes);
  }

  /** Sends queued chunks while the window has room. */
  private pump(): void {
    while (!this.closed && this.queue.length > 0) {
      if (this.unacked.size >= this.opt.window) return;
      const first = this.unacked.keys().next().value;
      if (first !== undefined && this.nextSeq - first >= this.opt.window) return;
      const q = this.queue[0]!;
      const n = Math.min(q.frame.length - q.off, this.opt.chunkBytes - RELIABLE_HEADER);
      // Always at least one datagram in flight; more only within the byte window.
      if (this.unacked.size > 0 && this.unackedBytes + n > this.opt.aheadBytes) return;
      if (this.nextSeq >= MAX_SEQ) {
        this.end('connection exhausted its sequence numbers');
        return;
      }
      const seq = this.nextSeq++;
      const more = q.off + n < q.frame.length;
      const d = new Uint8Array(RELIABLE_HEADER + n);
      d[0] = DGRAM.RELIABLE;
      new DataView(d.buffer).setUint32(1, seq, true);
      d[5] = more ? 1 : 0;
      d.set(q.frame.subarray(q.off, q.off + n), RELIABLE_HEADER);
      q.off += n;
      this.queuedBytes -= n;
      if (!more) this.queue.shift();
      const t = this.now();
      this.unacked.set(seq, { bytes: d, firstAt: t, lastAt: t, tries: 1, sacked: false });
      this.unackedBytes += n;
      this.stats.reliable++;
      if (this.unacked.size > this.stats.maxInFlight) this.stats.maxInFlight = this.unacked.size;
      this.emit(d);
    }
  }

  /** A datagram from the other end. */
  receive(data: Uint8Array | ArrayBuffer): void {
    if (this.closed) return;
    const d = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.lastHeard = this.now();
    this.stats.received += d.length;
    if (d.length < 1) {
      this.bad();
      return;
    }
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    switch (d[0]) {
      case DGRAM.UNRELIABLE:
        this.onFrame?.(d.subarray(1));
        break;
      case DGRAM.RELIABLE: {
        if (d.length < RELIABLE_HEADER || (d[5]! > 1)) {
          this.bad();
          return;
        }
        this.takeReliable(dv.getUint32(1, true), d[5] === 1, d.subarray(RELIABLE_HEADER));
        break;
      }
      case DGRAM.ACK: {
        if (d.length < 9) {
          this.bad();
          return;
        }
        this.acked(dv.getUint32(1, true), dv.getUint32(5, true));
        break;
      }
      case DGRAM.CLOSE:
        this.end(decoder.decode(d.subarray(1)) || 'connection closed');
        break;
      default:
        this.bad();
    }
    // Keepalive from the receiving side too (a hidden page's timers may be slowed down; its events are not).
    if (!this.closed && this.now() - this.lastSent >= this.opt.keepaliveMs) this.ack();
  }

  private bad(): void {
    this.stats.bad++;
    if (this.stats.bad > this.opt.maxBad) this.end('too many malformed datagrams');
  }

  private takeReliable(seq: number, more: boolean, chunk: Uint8Array): void {
    if (seq < this.expected || this.ahead.has(seq)) this.stats.duplicates++;
    else if (seq === this.expected) {
      this.ahead.set(seq, { more, chunk });
    } else if (seq - this.expected < this.opt.window && this.aheadBytes + chunk.length <= this.opt.aheadBytes) {
      this.stats.reordered++;
      this.aheadBytes += chunk.length;
      if (this.aheadBytes > this.stats.maxAheadBytes) this.stats.maxAheadBytes = this.aheadBytes;
      // Kept past this call: its own copy (the channel may reuse the buffer it came in).
      this.ahead.set(seq, { more, chunk: chunk.slice() });
    } else this.stats.dropped++;
    // In order: whatever is now next (a frame may close the link from its handler); then the ACK of it all.
    while (this.ahead.has(this.expected) && !this.closed) {
      const c = this.ahead.get(this.expected)!;
      this.ahead.delete(this.expected);
      if (this.expected !== seq) this.aheadBytes -= c.chunk.length;
      this.expected++;
      this.assemble(c.more, c.chunk);
    }
    if (!this.closed) this.ack();
  }

  /** A chunk in order: the frame it completes goes to `onFrame`. */
  private assemble(more: boolean, chunk: Uint8Array): void {
    // A sender never splits off an empty chunk: one inside a split frame is malformed (and would grow
    // `parts` without growing `partBytes`).
    if (chunk.length === 0 && (more || this.parts.length > 0)) {
      this.bad();
      return;
    }
    if (this.partBytes + chunk.length > this.opt.maxFrame) {
      this.end('frame too large');
      return;
    }
    // Tiny chunks could make many parts out of few bytes: the number of parts is bounded too (a real
    // sender's chunks are about `chunkBytes` long).
    if (more && this.parts.length >= Math.ceil(this.opt.maxFrame / MIN_PART_BYTES) + 1) {
      this.end('frame in too many parts');
      return;
    }
    if (!more && this.parts.length === 0) {
      this.onFrame?.(chunk);
      return;
    }
    this.parts.push(chunk.slice());
    this.partBytes += chunk.length;
    if (more) return;
    const frame = new Uint8Array(this.partBytes);
    let off = 0;
    for (const p of this.parts) {
      frame.set(p, off);
      off += p.length;
    }
    this.parts = [];
    this.partBytes = 0;
    this.onFrame?.(frame);
  }

  /** ACK: the cumulative seq and the mask of the 32 after the first gap. */
  private ack(): void {
    const cum = this.expected - 1;
    let mask = 0;
    for (let i = 0; i < 32; i++) if (this.ahead.has(cum + 2 + i)) mask |= 1 << i;
    const d = new Uint8Array(9);
    const dv = new DataView(d.buffer);
    d[0] = DGRAM.ACK;
    dv.setUint32(1, cum, true);
    dv.setUint32(5, mask >>> 0, true);
    this.stats.acks++;
    this.emit(d);
  }

  private acked(cum: number, mask: number): void {
    const t = this.now();
    const sample = (m: Sent): void => {
      // Round trips of datagrams sent once only (Karn): the retransmission timeout follows them (RFC 6298).
      if (m.tries !== 1) return;
      const r = t - m.firstAt;
      if (this.srtt === null) {
        this.srtt = r;
        this.rttvar = r / 2;
      } else {
        this.rttvar = 0.75 * this.rttvar + 0.25 * Math.abs(this.srtt - r);
        this.srtt = 0.875 * this.srtt + 0.125 * r;
      }
      this.rto = Math.min(this.opt.maxRtoMs, Math.max(this.opt.minRtoMs, this.srtt + 4 * this.rttvar));
    };
    // The map is in seq order: the cumulative part is its head.
    for (const [seq, m] of this.unacked) {
      if (seq > cum) break;
      if (!m.sacked) sample(m);
      this.unackedBytes -= m.bytes.length - RELIABLE_HEADER;
      this.unacked.delete(seq);
    }
    for (let i = 0; i < 32; i++) {
      if (((mask >>> i) & 1) === 0) continue;
      const m = this.unacked.get(cum + 2 + i);
      if (!m || m.sacked) continue;
      m.sacked = true;
      sample(m);
    }
    this.pump();
  }

  /** The timer: resend what waited longer than the timeout (doubling for each try), keepalive, dead link. */
  tick(): void {
    if (this.closed) return;
    const t = this.now();
    for (const m of this.unacked.values()) {
      if (m.sacked) continue;
      if (t - m.firstAt > this.opt.deadMs) {
        this.end('connection lost (nothing acknowledged)');
        return;
      }
      if (t - m.lastAt >= Math.min(this.opt.maxRtoMs, this.rto * 2 ** Math.min(m.tries - 1, 4))) {
        m.lastAt = t;
        m.tries++;
        this.stats.resent++;
        this.emit(m.bytes);
      }
    }
    if (t - this.lastHeard > this.opt.deadMs) {
      this.end('connection lost (nothing heard)');
      return;
    }
    this.pump();
    if (!this.closed && t - this.lastSent >= this.opt.keepaliveMs) this.ack();
  }

  /** Close from this end: the other end is told why (one unreliable datagram; its own timeout covers a loss). */
  close(reason = 'closed'): void {
    if (this.closed) return;
    try {
      this.emit(new Uint8Array([DGRAM.CLOSE, ...encoder.encode(String(reason).slice(0, 200))]));
    } catch {
      // closing anyway
    }
    this.end(reason, false);
  }

  /** The link is over (once): the timer stops, the buffers are freed; `onClose` hears why when `notify`. */
  end(reason: string, notify = true): void {
    if (this.closed) return;
    this.closed = reason;
    this.clearTimer(this.timer);
    this.unacked.clear();
    this.unackedBytes = 0;
    this.queue.length = 0;
    this.queuedBytes = 0;
    this.ahead.clear();
    this.aheadBytes = 0;
    this.parts = [];
    this.partBytes = 0;
    if (notify) this.onClose?.(reason);
  }
}
