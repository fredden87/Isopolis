/**
 * Transports carry session messages between players (docs/MULTIPLAYER_PLAN.md step 2.1). The
 * session only needs reliable, ordered delivery per peer and join / leave notices; it does
 * not care whether that is WebRTC (Trystero), a WebSocket relay or a BroadcastChannel.
 *
 * Messages are encoded once with `encodeMessage` and sent as text.
 */
import { decodeMessage, encodeMessage, type NetMessage } from './protocol';

export type PeerId = string;

export interface Transport {
  /** This peer's id in the room. */
  readonly self: PeerId;
  /** Human-readable kind, shown in the connection badge ("peer-to-peer", "relay", "local"). */
  readonly kind: string;
  /** Sends to one peer or to every peer. Reliable and ordered unless `lossy` (cursors). */
  send(to: PeerId | 'all', msg: NetMessage, opts?: { lossy?: boolean }): void;
  onMessage: ((from: PeerId, msg: NetMessage) => void) | null;
  onPeerJoin: ((peer: PeerId) => void) | null;
  onPeerLeave: ((peer: PeerId) => void) | null;
  /** Round-trip time to a peer in ms, when the transport can measure it. */
  ping?(peer: PeerId): Promise<number>;
  close(): void;
}

let counter = 0;
/** A random peer id (not secret). */
export function randomPeerId(): PeerId {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  counter++;
  return `${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}${counter.toString(36)}`;
}

/** A random 128-bit room id, hex. */
export function randomRoomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A random room password for invite links (kept in the URL fragment, never sent to a server). */
export function randomPassword(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
}

// ---------------------------------------------------------------- in memory (tests)

/**
 * In-process hub for tests: every transport joined to it sees the others. Delivery is
 * asynchronous (a macrotask per message) and ordered per sender, like a real data channel.
 * `latency` delays delivery; `drop(peer)` simulates a killed tab.
 */
export class MemoryHub {
  latency = 0;
  private peers = new Map<PeerId, MemoryTransport>();

  join(id: PeerId = randomPeerId()): MemoryTransport {
    const t = new MemoryTransport(this, id);
    for (const other of this.peers.values()) {
      this.deliver(() => other.onPeerJoin?.(id));
      this.deliver(() => t.onPeerJoin?.(other.self));
    }
    this.peers.set(id, t);
    return t;
  }

  /** @internal */
  leave(t: MemoryTransport): void {
    if (!this.peers.delete(t.self)) return;
    for (const other of this.peers.values()) this.deliver(() => other.onPeerLeave?.(t.self));
  }

  /** @internal */
  route(from: MemoryTransport, to: PeerId | 'all', text: string): void {
    const targets = to === 'all' ? [...this.peers.values()].filter((p) => p !== from) : [this.peers.get(to)].filter((p) => p !== undefined);
    for (const t of targets) {
      this.deliver(() => {
        if (!this.peers.has(t.self) || !this.peers.has(from.self)) return;
        t.onMessage?.(from.self, decodeMessage(text));
      });
    }
  }

  private deliver(fn: () => void): void {
    setTimeout(fn, this.latency);
  }
}

export class MemoryTransport implements Transport {
  readonly kind = 'memory';
  onMessage: ((from: PeerId, msg: NetMessage) => void) | null = null;
  onPeerJoin: ((peer: PeerId) => void) | null = null;
  onPeerLeave: ((peer: PeerId) => void) | null = null;
  /** Messages sent, by type (tests check traffic). */
  readonly sent = new Map<string, number>();

  constructor(
    private readonly hub: MemoryHub,
    readonly self: PeerId,
  ) {}

  send(to: PeerId | 'all', msg: NetMessage): void {
    this.sent.set(msg.t, (this.sent.get(msg.t) ?? 0) + 1);
    this.hub.route(this, to, encodeMessage(msg));
  }

  async ping(): Promise<number> {
    return this.hub.latency * 2;
  }

  close(): void {
    this.hub.leave(this);
  }
}

// ---------------------------------------------------------------- BroadcastChannel (same browser)

interface Envelope {
  from: PeerId;
  to: PeerId | 'all';
  kind: 'msg' | 'here' | 'hello' | 'bye';
  text?: string;
}

const HEARTBEAT_MS = 1000;
const GONE_AFTER_MS = 4000;

/**
 * Transport between tabs of the same browser (end-to-end tests, and trying multiplayer alone).
 * Peers announce themselves, answer announcements and send a heartbeat; a peer that stops
 * (a closed or crashed tab) is reported as gone after a few seconds.
 */
export class BroadcastTransport implements Transport {
  readonly kind = 'local';
  readonly self: PeerId = randomPeerId();
  onMessage: ((from: PeerId, msg: NetMessage) => void) | null = null;
  onPeerJoin: ((peer: PeerId) => void) | null = null;
  onPeerLeave: ((peer: PeerId) => void) | null = null;
  private readonly channel: BroadcastChannel;
  private readonly seen = new Map<PeerId, number>();
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly onUnload = (): void => this.close();

  constructor(room: string) {
    this.channel = new BroadcastChannel(`isopolis:${room}`);
    this.channel.onmessage = (ev: MessageEvent) => this.receive(ev.data as Envelope);
    this.post({ from: this.self, to: 'all', kind: 'hello' });
    this.timer = setInterval(() => this.heartbeat(), HEARTBEAT_MS);
    if (typeof addEventListener === 'function') addEventListener('pagehide', this.onUnload);
  }

  send(to: PeerId | 'all', msg: NetMessage): void {
    this.post({ from: this.self, to, kind: 'msg', text: encodeMessage(msg) });
  }

  close(): void {
    clearInterval(this.timer);
    if (typeof removeEventListener === 'function') removeEventListener('pagehide', this.onUnload);
    try {
      this.post({ from: this.self, to: 'all', kind: 'bye' });
      this.channel.close();
    } catch {
      // already closed
    }
  }

  private post(e: Envelope): void {
    this.channel.postMessage(e);
  }

  private touch(peer: PeerId): void {
    const known = this.seen.has(peer);
    this.seen.set(peer, Date.now());
    if (!known) this.onPeerJoin?.(peer);
  }

  private receive(e: Envelope): void {
    if (!e || e.from === this.self) return;
    if (e.to !== 'all' && e.to !== this.self) return;
    if (e.kind === 'bye') {
      if (this.seen.delete(e.from)) this.onPeerLeave?.(e.from);
      return;
    }
    if (e.kind === 'hello') this.post({ from: this.self, to: e.from, kind: 'here' });
    this.touch(e.from);
    if (e.kind === 'msg' && e.text !== undefined) {
      let msg: NetMessage;
      try {
        msg = decodeMessage(e.text);
      } catch {
        return;
      }
      this.onMessage?.(e.from, msg);
    }
  }

  private heartbeat(): void {
    this.post({ from: this.self, to: 'all', kind: 'here' });
    const now = Date.now();
    for (const [peer, at] of this.seen) {
      if (now - at > GONE_AFTER_MS) {
        this.seen.delete(peer);
        this.onPeerLeave?.(peer);
      }
    }
  }
}
