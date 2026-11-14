/**
 * Opening a link to the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 3.5, ported from gta2-web's
 * `FallbackTransport` and `DelayedTransport`): WebRTC first (`geckosTransport.ts`, UDP, so cursors and pings
 * do not wait behind a lost TCP segment), then the WebSocket on `/mp` when WebRTC cannot open, with a toast.
 * The page URL's parameters steer it:
 *
 *   ?mptransport=ws       the WebSocket only
 *   ?mptransport=webrtc   WebRTC only (no fallback: the failure is the error)
 *   ?mplatency=80         every frame is delayed this many milliseconds, each way
 *   ?mpjitter=40          up to this much more delay for each frame, at random
 *   ?mploss=0.1           the chance of each frame (datagram) being lost, each way
 *
 * The three simulate a bad network for tests and manual checks. Over WebRTC they act on the datagrams
 * below the reliable layer, so a lost datagram is sent again and every reliable frame still arrives
 * (late); over the WebSocket only unreliable frames (cursors, pings) are lost, because TCP would send
 * the others again.
 */
import { GeckosLink, type GeckosLinkOptions } from './geckosTransport';
import { serverSocketUrl, WebSocketLink, type ServerLink, type SocketFactory } from './link';
import { MSG } from './wire';

export interface OpenLinkOptions {
  /** The page address (the server is on its origin). */
  base: string;
  /** The page's URL parameters (`?mptransport=ws` and friends). */
  params?: URLSearchParams;
  /** Tells the player something about the connection (the fallback to WebSocket). */
  notify?(text: string): void;
  /** WebSocket factory (tests: `ws` with an Origin). */
  socket?: SocketFactory;
  /** geckos.io client and reliable-layer tuning (tests). */
  webrtc?: GeckosLinkOptions;
  /** fetch for `/mp/health` (default the global one). */
  fetch?: typeof fetch;
}

/** The WebRTC attempt gives up after this long (geckosTransport.ts GECKOS_OPEN_MS). */
export const WEBRTC_MS = 6000;
/** WebRTC and the WebSocket after it open within this long in all. */
export const OPEN_BUDGET_MS = 7000;
/** The WebSocket always gets at least this long. */
const MIN_WS_MS = 1500;
/** The health check that tells whether the server offers WebRTC at all. */
const HEALTH_MS = 1200;

export interface NetworkSim {
  latencyMs: number;
  jitterMs: number;
  /** 0..1 */
  loss: number;
  random?: () => number;
}

function param(params: URLSearchParams, key: string): number {
  const n = Number(params.get(key));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The simulated network the page's parameters ask for, or null. */
export function networkSimFrom(params: URLSearchParams): NetworkSim | null {
  const latencyMs = Math.min(5000, param(params, 'mplatency'));
  const jitterMs = Math.min(5000, param(params, 'mpjitter'));
  const loss = Math.min(0.95, param(params, 'mploss'));
  return latencyMs || jitterMs || loss ? { latencyMs, jitterMs, loss } : null;
}

/** Frames the server sends unreliably (cursors and pongs): the only ones a simulated lossy WebSocket drops. */
function unreliableFromServer(bytes: Uint8Array): boolean {
  return bytes[0] === MSG.S_CURSOR || bytes[0] === MSG.PONG;
}

/**
 * Network latency, jitter and loss injected into a link (testing). A datagram link (WebRTC: it has
 * `simulate`) takes them below its reliable layer. Over a stream (the WebSocket) every frame is delayed
 * in order (jitter delays a frame and everything behind it, as TCP does), and unreliable frames are lost.
 */
export class DelayedLink implements ServerLink {
  onMessage: ((bytes: Uint8Array) => void) | null = null;
  onClose: ((reason: string) => void) | null = null;
  readonly stats = { lost: 0 };
  private readonly random: () => number;
  private readonly down: Pipe;
  private readonly up: Pipe;
  private readonly datagrams: boolean;

  constructor(
    private readonly inner: ServerLink,
    private readonly sim: NetworkSim,
  ) {
    this.random = sim.random ?? Math.random;
    this.down = new Pipe(sim, this.random);
    this.up = new Pipe(sim, this.random);
    const d = inner as ServerLink & { simulate?: (s: NetworkSim) => void };
    this.datagrams = typeof d.simulate === 'function';
    if (this.datagrams) {
      d.simulate?.({ ...sim, random: this.random });
      inner.onMessage = (b) => this.onMessage?.(b);
      inner.onClose = (r) => this.onClose?.(r);
    } else {
      inner.onMessage = (b) => {
        if (sim.loss > 0 && unreliableFromServer(b) && this.random() < sim.loss) {
          this.stats.lost++;
          return;
        }
        this.down.push(() => this.onMessage?.(b));
      };
      inner.onClose = (r) => this.down.push(() => this.onClose?.(r));
    }
  }

  get kind(): ServerLink['kind'] {
    return this.inner.kind;
  }

  get open(): boolean {
    return this.inner.open;
  }

  send(bytes: Uint8Array, reliable: boolean): void {
    if (this.datagrams) {
      this.inner.send(bytes, reliable);
      return;
    }
    if (!reliable && this.sim.loss > 0 && this.random() < this.sim.loss) {
      this.stats.lost++;
      return;
    }
    this.up.push(() => this.inner.send(bytes, reliable));
  }

  close(reason?: string): void {
    this.inner.close(reason);
  }
}

/** The tests and the docs call it a transport. */
export const DelayedTransport = DelayedLink;

/** One direction of a stream: in order, each frame after its latency (and jitter). */
class Pipe {
  private readonly queue: Array<{ at: number; fn: () => void }> = [];
  private last = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly sim: NetworkSim,
    private readonly random: () => number,
  ) {}

  push(fn: () => void): void {
    const jitter = this.sim.jitterMs ? this.random() * this.sim.jitterMs : 0;
    // A stream delivers in order: jitter delays a frame and everything behind it.
    const at = Math.max(this.last, performance.now() + this.sim.latencyMs + jitter);
    this.last = at;
    this.queue.push({ at, fn });
    this.timer ??= setTimeout(() => this.pump(), Math.max(0, at - performance.now()));
  }

  private pump(): void {
    this.timer = null;
    const t = performance.now();
    while (this.queue.length > 0 && this.queue[0]!.at <= t) this.queue.shift()!.fn();
    const next = this.queue[0];
    if (next) this.timer = setTimeout(() => this.pump(), Math.max(0, next.at - performance.now()));
  }
}

/** Does the server offer WebRTC? Unknown (the check failed): try it anyway. */
async function webrtcOffered(o: OpenLinkOptions): Promise<boolean> {
  const get = o.fetch ?? (typeof fetch === 'function' ? fetch : null);
  if (!get) return true;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), HEALTH_MS);
  try {
    const res = await get(new URL('/mp/health', o.base).toString(), { signal: ctl.signal, cache: 'no-store' });
    if (!res.ok) return true;
    const body = (await res.json()) as { transports?: unknown };
    return !Array.isArray(body.transports) || body.transports.includes('webrtc');
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A link to the city server: WebRTC when the server offers it and a data channel opens within 6 s,
 * otherwise the WebSocket on `/mp` (all within 7 s). `o.notify` tells the player about the fallback.
 */
export async function openServerLink(o: OpenLinkOptions): Promise<ServerLink> {
  const params = o.params ?? new URLSearchParams();
  const sim = networkSimFrom(params);
  const mode = params.get('mptransport');
  const wrap = (l: ServerLink): ServerLink => (sim ? new DelayedLink(l, sim) : l);
  const t0 = performance.now();
  const wsUrl = serverSocketUrl(o.base);
  const webSocket = (timeoutMs: number): Promise<WebSocketLink> => WebSocketLink.connect(wsUrl, { timeoutMs, ...(o.socket ? { socket: o.socket } : {}) });

  if (mode === 'ws') return wrap(await webSocket(OPEN_BUDGET_MS));

  let why = '';
  if (mode === 'webrtc' || (await webrtcOffered(o))) {
    try {
      const origin = new URL(o.base).origin;
      const left = Math.max(1000, OPEN_BUDGET_MS - MIN_WS_MS - (performance.now() - t0));
      return wrap(await GeckosLink.connect(origin, { ...o.webrtc, timeoutMs: Math.min(o.webrtc?.timeoutMs ?? WEBRTC_MS, left) }));
    } catch (err) {
      if (mode === 'webrtc') throw err;
      why = err instanceof Error ? err.message : String(err);
      o.notify?.('WebRTC could not connect (is UDP blocked?): using the WebSocket instead');
      console.warn(`City server: ${why}`);
    }
  }
  return wrap(await webSocket(Math.max(MIN_WS_MS, OPEN_BUDGET_MS - (performance.now() - t0))));
}
