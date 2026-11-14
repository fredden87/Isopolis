/**
 * A browser's connection to the city server (docs/MULTIPLAYER_SERVER_PLAN.md steps 1.5 and 3.5):
 * whole binary frames of `core/net/wire.ts` in both directions. `reliable` frames arrive once and in
 * order; unreliable ones (cursors, pings) may be lost. Over the WebSocket every frame is reliable;
 * over WebRTC (`geckosTransport.ts`) the reliable layer of `datagram.ts` provides it.
 */

export type LinkKind = 'webrtc' | 'ws';

export interface ServerLink {
  readonly kind: LinkKind;
  /** True until the link has closed. */
  readonly open: boolean;
  send(bytes: Uint8Array, reliable: boolean): void;
  /** One whole frame from the server. */
  onMessage: ((bytes: Uint8Array) => void) | null;
  /** The link closed (by either side). Fires once. */
  onClose: ((reason: string) => void) | null;
  close(reason?: string): void;
}

/** Path of the multiplayer endpoint on the page's own HTTP server. */
export const MP_PATH = '/mp';

/** The WebSocket URL of the endpoint for a page address (`ws:` or `wss:` like the page). */
export function serverSocketUrl(base: string): string {
  const url = new URL(MP_PATH, base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** The subset of the WebSocket API a link needs (the browser's, or `ws` in Node tests). */
export interface SocketLike {
  binaryType: string;
  readonly readyState: number;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { reason?: string; code?: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export type SocketFactory = (url: string) => SocketLike;

const OPEN = 1;

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

/** A link over a WebSocket on `/mp` (the fallback transport, and the only one in phase 1). */
export class WebSocketLink implements ServerLink {
  readonly kind = 'ws' as const;
  onMessage: ((bytes: Uint8Array) => void) | null = null;
  onClose: ((reason: string) => void) | null = null;
  private closed = false;

  private constructor(private readonly socket: SocketLike) {
    socket.onmessage = (ev) => {
      const b = toBytes(ev.data);
      if (b) this.onMessage?.(b);
    };
    socket.onclose = (ev) => this.finish(ev.reason || 'The connection to the city server closed');
    socket.onerror = () => this.finish('The connection to the city server failed');
  }

  get open(): boolean {
    return !this.closed;
  }

  /** Bytes queued in the socket and not yet sent (0 where the socket does not tell). */
  get buffered(): number {
    return (this.socket as unknown as { bufferedAmount?: number }).bufferedAmount ?? 0;
  }

  /**
   * Opens a WebSocket to `url` and resolves once it is open (rejects when it fails or takes longer
   * than `timeoutMs`).
   */
  static connect(url: string, opts: { timeoutMs?: number; socket?: SocketFactory } = {}): Promise<WebSocketLink> {
    const make: SocketFactory = opts.socket ?? ((u) => new WebSocket(u) as unknown as SocketLike);
    return new Promise((resolve, reject) => {
      let socket: SocketLike;
      try {
        socket = make(url);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      socket.binaryType = 'arraybuffer';
      const timer = setTimeout(() => {
        fail(new Error('The city server did not answer'));
        try {
          socket.close();
        } catch {
          // already closed
        }
      }, opts.timeoutMs ?? 8000);
      let settled = false;
      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      };
      socket.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(new WebSocketLink(socket));
      };
      socket.onerror = () => fail(new Error('The city server is unreachable'));
      socket.onclose = (ev) => fail(new Error(ev.reason || 'The city server is unreachable'));
    });
  }

  send(bytes: Uint8Array): void {
    if (this.closed || this.socket.readyState !== OPEN) return;
    this.socket.send(bytes);
  }

  close(reason = 'left'): void {
    if (this.closed) return;
    try {
      this.socket.close(1000, reason.slice(0, 100));
    } catch {
      // already closing
    }
    this.finish(reason);
  }

  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.onClose?.(reason);
  }
}
