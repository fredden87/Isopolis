/**
 * The city server over a WebRTC data channel (docs/MULTIPLAYER_SERVER_PLAN.md step 3.5), ported from
 * gta2-web `GeckosTransport`. The signalling is HTTP on the page's own origin (`/.wrtc/v2/...`,
 * server/geckos.ts); the data goes over UDP to the server's ICE candidates. geckos.io's channel is
 * unordered and has no retransmissions, so the frames go through the reliable layer of `datagram.ts`:
 * reliable ones arrive once and in order, cursors and pings (`reliable = false`) are sent as they are.
 */
import type { ClientChannel } from '@geckos.io/client';
import { DatagramLink, type LinkOptions } from './datagram';
import type { ServerLink } from './link';

/** How long a WebRTC connection may take to open before the page falls back to the WebSocket. */
export const GECKOS_OPEN_MS = 6000;
/** How long leaving waits for the server to acknowledge the last reliable frames (LEAVE). */
export const LEAVE_FLUSH_MS = 1000;
/** Unreliable frames are dropped rather than queued while this many bytes wait in the channel. */
const MAX_BUFFERED = 256 * 1024;

/** A simulated network under the reliable layer (`?mplatency`, `?mpjitter`, `?mploss`; the tests). */
export interface DatagramSim {
  /** Delay of every datagram, each way (ms). */
  latencyMs?: number;
  /** Up to this much more delay (ms) for each datagram, at random: jitter reorders datagrams, as a real network may. */
  jitterMs?: number;
  /** The chance (0..1) of each datagram, each way, being lost. */
  loss?: number;
  random?: () => number;
}

export type GeckosFactory = (o: { url: string; port: null; iceServers: RTCIceServer[]; iceTransportPolicy?: RTCIceTransportPolicy }) => ClientChannel;

export interface GeckosLinkOptions {
  /** The geckos.io client (default: the package, loaded when first needed). */
  geckos?: GeckosFactory;
  timeoutMs?: number;
  iceServers?: RTCIceServer[];
  /** Tuning of the reliable layer. */
  link?: LinkOptions;
}

/** The parts of geckos.io's client channel this link reaches into (they are private in its typings). */
interface ChannelInternals {
  bridge?: { removeAllListeners?: () => void };
  connectionsManager?: {
    dataChannel?: { readyState?: string; bufferedAmount?: number; addEventListener?: (type: string, fn: () => void, o?: { once?: boolean }) => void };
    localPeerConnection?: { close(): void } | null;
    remotePeerConnection?: { id?: string };
  };
}

type Connected = (err?: Error | null) => void;

export class GeckosLink implements ServerLink {
  readonly kind = 'webrtc' as const;
  onMessage: ((bytes: Uint8Array) => void) | null = null;
  onClose: ((reason: string) => void) | null = null;
  /** Bytes on the wire, both ways (datagrams, headers and acknowledgements included). */
  sent = 0;
  received = 0;
  private closed = false;
  private channel: ClientChannel | null;
  private link: DatagramLink | null = null;
  private sim: Required<DatagramSim> | null = null;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  private constructor(
    ch: ClientChannel,
    private readonly url: string,
    private readonly linkOptions: LinkOptions,
  ) {
    this.channel = ch;
  }

  get open(): boolean {
    return !this.closed;
  }

  /** The reliable layer, for its numbers (round trip timeout, resent datagrams). */
  get datagrams(): DatagramLink | null {
    return this.link;
  }

  /** Bytes sent reliably and not yet acknowledged. */
  get buffered(): number {
    return this.link?.buffered() ?? 0;
  }

  /**
   * Opens a data channel to the server at `url` (its origin; the signalling routes are under it) and
   * resolves once it is open. Rejects when it fails or takes longer than `timeoutMs` (UDP blocked),
   * with the peer connection closed again.
   */
  static async connect(url: string, opts: GeckosLinkOptions = {}): Promise<GeckosLink> {
    // Loaded when first needed: a page that never opens WebRTC does not carry the client library.
    const make: GeckosFactory = opts.geckos ?? ((await import('@geckos.io/client')).default as unknown as GeckosFactory);
    const timeoutMs = opts.timeoutMs ?? GECKOS_OPEN_MS;
    return new Promise<GeckosLink>((resolve, reject) => {
      let settled = false;
      let ch: ClientChannel | null = null;
      let self: GeckosLink | null = null;
      const fail = (e: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ch) (self ?? new GeckosLink(ch, url, {})).teardown();
        reject(new Error(`cannot connect to ${url} over WebRTC: ${e instanceof Error ? e.message : String(e)}`));
      };
      const timer = setTimeout(() => fail(new Error(`no data channel within ${timeoutMs} ms (UDP blocked?)`)), timeoutMs);
      try {
        ch = make({ url, port: null, iceServers: opts.iceServers ?? [] });
      } catch (e) {
        fail(e);
        return;
      }
      const channel = ch;
      self = new GeckosLink(channel, url, opts.link ?? {});
      const ready = (): void => {
        // Opened after the timeout: nobody uses it, it is closed (its server half too).
        if (settled) {
          self?.teardown();
          return;
        }
        settled = true;
        clearTimeout(timer);
        self?.start();
        resolve(self as GeckosLink);
      };
      const connected: Connected = (err) => {
        if (settled) {
          self?.teardown();
          return;
        }
        if (err) {
          fail(err);
          return;
        }
        const dc = (channel as unknown as ChannelInternals).connectionsManager?.dataChannel;
        if (!dc || dc.readyState === 'open') ready();
        else dc.addEventListener?.('open', ready, { once: true });
      };
      Promise.resolve(channel.onConnect(connected as never)).catch((e: unknown) => {
        if (settled) self?.teardown();
        else fail(e);
      });
    });
  }

  /** Simulates latency, jitter and loss under the reliable layer: a lost datagram is sent again, so every reliable frame still arrives. */
  simulate(sim: DatagramSim): void {
    this.sim = { latencyMs: sim.latencyMs ?? 0, jitterMs: sim.jitterMs ?? 0, loss: sim.loss ?? 0, random: sim.random ?? Math.random };
  }

  /** The channel is open: the reliable layer on it, the datagrams in and out (through the simulation, if any). */
  private start(): void {
    const ch = this.channel;
    if (!ch) return;
    const internals = ch as unknown as ChannelInternals;
    const out = (d: Uint8Array): void => {
      if (!this.channel) return;
      this.sent += d.length;
      ch.raw.emit(d);
    };
    const later = (fn: () => void, s: Required<DatagramSim>): void => {
      const t = setTimeout(() => {
        this.timers.delete(t);
        fn();
      }, s.latencyMs + (s.jitterMs ? s.random() * s.jitterMs : 0));
      this.timers.add(t);
    };
    this.link = new DatagramLink({
      sendDatagram: (d) => {
        const s = this.sim;
        if (!s) return out(d);
        if (s.loss > 0 && s.random() < s.loss) return;
        later(() => out(d), s);
      },
      canSendUnreliable: () => Number(internals.connectionsManager?.dataChannel?.bufferedAmount ?? 0) < MAX_BUFFERED,
      onFrame: (f) => this.onMessage?.(f),
      onClose: (reason) => this.finish(reason),
      options: this.linkOptions,
    });
    ch.onRaw((m) => {
      if (typeof m === 'string') return;
      const b = m instanceof Uint8Array ? m : new Uint8Array(m as ArrayBuffer);
      this.received += b.length;
      const s = this.sim;
      if (!s) {
        this.link?.receive(b);
        return;
      }
      if (s.loss > 0 && s.random() < s.loss) return;
      later(() => this.link?.receive(b), s);
    });
    ch.onDisconnect(() => this.finish('The connection to the city server closed'));
    internals.connectionsManager?.dataChannel?.addEventListener?.('close', () => this.finish('The connection to the city server closed'));
  }

  send(bytes: Uint8Array, reliable: boolean): void {
    if (!this.link || this.closed) return;
    this.link.send(bytes, reliable);
  }

  /**
   * Leaves: the reliable frames sent so far (LEAVE) are acknowledged first, at most LEAVE_FLUSH_MS (a LEAVE
   * lost or behind the CLOSE would leave the place held for a return); then CLOSE (why), then the channel.
   */
  close(reason = 'left'): void {
    if (this.closed) return;
    this.closed = true;
    const link = this.link;
    const t0 = Date.now();
    const done = (): void => {
      // A page that is going away has no time to wait: the CLOSE goes at once.
      if (reason !== 'pagehide' && link && !link.closed && !link.flushed && this.channel && Date.now() - t0 < LEAVE_FLUSH_MS) {
        setTimeout(done, 20);
        return;
      }
      link?.close(reason);
      this.clearTimers();
      setTimeout(() => this.teardown(), 0);
      this.onClose?.(reason);
    };
    done();
  }

  /** The connection is over (once): the channel closed, `onClose` told. */
  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.link?.end(reason, false);
    this.clearTimers();
    this.teardown();
    this.onClose?.(reason);
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  /**
   * Closes the channel, also when it never opened: the peer connection, and the server's half by geckos.io's
   * close request (as its own close() does, without leaving a rejected request uncaught when the server is gone).
   */
  teardown(): void {
    const ch = this.channel;
    if (!ch) return;
    this.channel = null;
    const internals = ch as unknown as ChannelInternals;
    const cm = internals.connectionsManager;
    try {
      internals.bridge?.removeAllListeners?.();
    } catch {
      // closing anyway
    }
    if (cm && !cm.localPeerConnection) {
      // Still signalling: geckos.io makes the peer connection when the server answers, then may wait for a data
      // channel for ever (UDP blocked), its onConnect never called: the peer connection is closed as it is made.
      let pc: { close(): void } | null = null;
      Object.defineProperty(cm, 'localPeerConnection', {
        configurable: true,
        get: () => pc,
        set: (v: { close(): void } | null) => {
          pc = v;
          this.closePeer(cm);
        },
      });
      return;
    }
    this.closePeer(cm);
  }

  /** The peer connection of a geckos.io connections manager closed, and the server's half (its close request). */
  private closePeer(cm: ChannelInternals['connectionsManager']): void {
    try {
      cm?.localPeerConnection?.close();
    } catch {
      // closing anyway
    }
    const id = cm?.remotePeerConnection?.id;
    if (id) {
      fetch(`${this.url}/.wrtc/v2/connections/${id}/close`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }).catch(() => undefined);
    }
  }
}
