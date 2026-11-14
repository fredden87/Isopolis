/**
 * Peer-to-peer transport over WebRTC data channels (Trystero, Nostr signalling), the default
 * for friends (docs/MULTIPLAYER_PLAN.md phase 2). Signalling goes through public Nostr relays;
 * the room password encrypts the connection offers, so the relays never see who connects to
 * whom in readable form. Game messages flow directly between the browsers.
 *
 * NAT: STUN only by default. A TURN server is added with build variables (docs/MULTIPLAYER.md):
 *   VITE_TURN_URLS="turn:turn.example.org:3478,turns:turn.example.org:5349"
 *   VITE_TURN_USERNAME=…  VITE_TURN_CREDENTIAL=…
 * No credentials are built in.
 */
import type { NetMessage } from './protocol';
import { decodeMessage, encodeMessage } from './protocol';
import type { PeerId, Transport } from './transport';

export const APP_ID = 'isopolis-coop-v1';

/** Public STUN servers (no credentials; they only tell a browser its public address). */
export const STUN_SERVERS: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:global.stun.twilio.com:3478'] }];

export interface TurnSettings {
  urls: string[];
  username?: string;
  credential?: string;
}

/** TURN servers from the VITE_TURN_* build variables, if any. */
export function turnFromEnv(env: Record<string, string | undefined>): TurnSettings | null {
  const urls = (env['VITE_TURN_URLS'] ?? '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^turns?:/.test(u));
  if (urls.length === 0) return null;
  return { urls, username: env['VITE_TURN_USERNAME'] || undefined, credential: env['VITE_TURN_CREDENTIAL'] || undefined };
}

/** The ICE servers a connection uses: STUN, plus the TURN server when the build has one. */
export function iceServers(turn: TurnSettings | null): RTCIceServer[] {
  return turn ? [...STUN_SERVERS, { urls: turn.urls, username: turn.username, credential: turn.credential }] : STUN_SERVERS;
}

interface TrysteroRoom {
  makeAction: (ns: string) => { send: (data: string, opts?: { target?: string | null }) => Promise<void>; onMessage: ((data: string, ctx: { peerId: string }) => void) | null };
  ping: (id: string) => Promise<number>;
  leave: () => Promise<void>;
  onPeerJoin: ((peerId: string) => void) | null;
  onPeerLeave: ((peerId: string) => void) | null;
}

export class TrysteroTransport implements Transport {
  readonly kind = 'peer-to-peer';
  onMessage: ((from: PeerId, msg: NetMessage) => void) | null = null;
  onPeerJoin: ((peer: PeerId) => void) | null = null;
  onPeerLeave: ((peer: PeerId) => void) | null = null;
  private reliable!: { send: (data: string, opts?: { target?: string | null }) => Promise<void> };
  private lossy!: { send: (data: string, opts?: { target?: string | null }) => Promise<void> };

  private constructor(
    readonly self: PeerId,
    private readonly room: TrysteroRoom,
  ) {}

  /** Joins (or opens) a room. The module is loaded on first use, so single player never downloads it. */
  static async join(roomId: string, password: string, turn: TurnSettings | null): Promise<TrysteroTransport> {
    const lib = (await import('trystero')) as unknown as {
      joinRoom: (cfg: Record<string, unknown>, roomId: string) => TrysteroRoom;
      selfId: string;
    };
    const room = lib.joinRoom(
      {
        appId: APP_ID,
        password,
        // One list: Trystero spreads rtcConfig over its own servers, so a separate turnConfig
        // would be overwritten by the STUN-only list.
        rtcConfig: { iceServers: iceServers(turn) },
      },
      roomId,
    );
    const t = new TrysteroTransport(lib.selfId, room);
    // Both channels are ordered data channels; the second one only carries cursors, so a burst of
    // cursor updates never queues in front of a frame.
    const main = room.makeAction('m');
    const side = room.makeAction('c');
    t.reliable = main;
    t.lossy = side;
    const receive = (data: string, ctx: { peerId: string }): void => {
      let msg: NetMessage;
      try {
        msg = decodeMessage(data);
      } catch {
        return;
      }
      t.onMessage?.(ctx.peerId, msg);
    };
    main.onMessage = receive;
    side.onMessage = receive;
    room.onPeerJoin = (peer) => t.onPeerJoin?.(peer);
    room.onPeerLeave = (peer) => t.onPeerLeave?.(peer);
    return t;
  }

  send(to: PeerId | 'all', msg: NetMessage, opts: { lossy?: boolean } = {}): void {
    const channel = opts.lossy ? this.lossy : this.reliable;
    void channel.send(encodeMessage(msg), { target: to === 'all' ? null : to }).catch(() => undefined);
  }

  ping(peer: PeerId): Promise<number> {
    return this.room.ping(peer);
  }

  close(): void {
    void this.room.leave();
  }
}
