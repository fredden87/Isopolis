/**
 * Transport to a self-hosted relay over a WebSocket (docs/MULTIPLAYER_PLAN.md step 4.4). The relay
 * is the only peer this transport knows, under the id `relay`: every message goes to it, and it
 * answers as the room's host would. A WebSocket is reliable and ordered, which is all a session
 * needs.
 *
 * Uses the global `WebSocket` (every browser, and Node 22 or later, so the tests run it too).
 */
import { decodeMessage, encodeMessage, type NetMessage } from './protocol';
import { randomPeerId, type PeerId, type Transport } from './transport';

/** The peer id of the relay in a session. */
export const RELAY_PEER: PeerId = 'relay';

export class WebSocketTransport implements Transport {
  readonly kind = 'relay';
  readonly self: PeerId = randomPeerId();
  onPeerLeave: ((peer: PeerId) => void) | null = null;
  private join: ((peer: PeerId) => void) | null = null;
  private handler: ((from: PeerId, msg: NetMessage) => void) | null = null;
  /** Messages that arrived before a session took the transport (the relay speaks first). */
  private early: NetMessage[] = [];
  private open = false;
  private closed = false;
  private readonly ws: WebSocket;

  /** Opens a connection; resolves once it is open, rejects when the relay cannot be reached. */
  static connect(url: string, timeoutMs = 10000): Promise<WebSocketTransport> {
    return new Promise((resolve, reject) => {
      let t: WebSocketTransport;
      try {
        t = new WebSocketTransport(url);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      const timer = setTimeout(() => {
        t.close();
        reject(new Error('The relay server did not answer'));
      }, timeoutMs);
      t.ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(t);
      });
      t.ws.addEventListener('error', () => {
        clearTimeout(timer);
        if (!t.open) reject(new Error('Could not reach the relay server'));
      });
    });
  }

  private constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.addEventListener('open', () => {
      this.open = true;
      this.join?.(RELAY_PEER);
    });
    this.ws.addEventListener('message', (ev: MessageEvent) => {
      if (typeof ev.data !== 'string') return;
      let msg: NetMessage;
      try {
        msg = decodeMessage(ev.data);
      } catch {
        return;
      }
      // Behind messages still waiting for delivery, keep the order.
      if (this.handler && !this.early.length) this.handler(RELAY_PEER, msg);
      else this.early.push(msg);
    });
    this.ws.addEventListener('close', () => {
      const was = this.open;
      this.open = false;
      this.closed = true;
      if (was) this.onPeerLeave?.(RELAY_PEER);
    });
  }

  /** The relay counts as joined once the socket is open; a handler set later still hears of it. */
  get onPeerJoin(): ((peer: PeerId) => void) | null {
    return this.join;
  }
  set onPeerJoin(fn: ((peer: PeerId) => void) | null) {
    this.join = fn;
    if (fn && this.open) queueMicrotask(() => this.open && fn(RELAY_PEER));
  }

  /** Messages that came before the handler was set are delivered to it, in order, in a later task. */
  get onMessage(): ((from: PeerId, msg: NetMessage) => void) | null {
    return this.handler;
  }
  set onMessage(fn: ((from: PeerId, msg: NetMessage) => void) | null) {
    this.handler = fn;
    if (!fn || !this.early.length) return;
    setTimeout(() => {
      while (this.handler && this.early.length) this.handler(RELAY_PEER, this.early.shift()!);
    }, 0);
  }

  /** True while the socket is open. */
  get connected(): boolean {
    return this.open;
  }

  send(_to: PeerId | 'all', msg: NetMessage): void {
    if (!this.open || this.closed) return;
    this.ws.send(encodeMessage(msg));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws.close(1000, 'bye');
    } catch {
      // already closing
    }
  }
}
