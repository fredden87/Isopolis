/**
 * Opening a multiplayer connection: transports and sessions for hosting and joining
 * (docs/MULTIPLAYER_PLAN.md steps 2.4 and 2.7).
 *
 * Invite links: `/?join=<roomId>#<password>`. The password stays in the URL fragment, which the
 * browser never sends to a server; Trystero uses it to encrypt the connection offers. A link may
 * carry `&transport=local` (tabs of one browser, tests) or `&transport=relay` (the self-hosted
 * relay of phase 4, offered only when the build sets VITE_RELAY_URL; the relay sees a verifier
 * derived from the password, never the password itself).
 */
import {
  BroadcastTransport,
  GuestSession,
  HostSession,
  randomPassword,
  randomRoomId,
  RelaySession,
  TrysteroTransport,
  turnFromEnv,
  WebSocketTransport,
  type LoopbackSession,
  type Transport,
} from '@core/net';

export type TransportKind = 'p2p' | 'local' | 'relay';

/** Build-time settings (Vite replaces import.meta.env at build time). */
const ENV = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

/** URL of the self-hosted relay, or null when the build has none. */
export function relayUrl(): string | null {
  const url = ENV['VITE_RELAY_URL']?.trim();
  return url ? url : null;
}

/** Transports this build offers, best first. */
export function availableTransports(): TransportKind[] {
  return relayUrl() ? ['p2p', 'relay', 'local'] : ['p2p', 'local'];
}

export const TRANSPORT_LABELS: Record<TransportKind, string> = {
  p2p: 'Peer-to-peer (direct between browsers)',
  local: 'This browser only (tabs)',
  relay: 'Relay server (the city stays online without you)',
};

export async function openTransport(kind: TransportKind, room: string, password: string): Promise<Transport> {
  if (kind === 'local') return new BroadcastTransport(room);
  if (kind === 'relay') {
    const url = relayUrl();
    if (!url) throw new Error('This build has no relay server (VITE_RELAY_URL)');
    return WebSocketTransport.connect(url);
  }
  return TrysteroTransport.join(room, password, turnFromEnv(ENV));
}

export interface Invite {
  room: string;
  password: string;
  transport: TransportKind;
}

/** The invite link for a room, based on the current page address. */
export function inviteUrl(invite: Invite, base: string = location.href): string {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('join', invite.room);
  if (invite.transport !== 'p2p') url.searchParams.set('transport', invite.transport);
  return `${url.toString()}#${encodeURIComponent(invite.password)}`;
}

/** Reads an invite from the page address, or null. */
export function inviteFromLocation(loc: Pick<Location, 'search' | 'hash'> = location): Invite | null {
  const params = new URLSearchParams(loc.search);
  const room = params.get('join');
  if (!room || !/^[0-9a-f]{8,64}$/i.test(room)) return null;
  const t = params.get('transport');
  const transport: TransportKind = t === 'local' || t === 'relay' ? t : 'p2p';
  let password = loc.hash.replace(/^#/, '');
  try {
    password = decodeURIComponent(password);
  } catch {
    // a damaged fragment: use it as it is (joining then fails with a clear message)
  }
  return { room: room.toLowerCase(), password, transport };
}

/**
 * Starts hosting the city that is being played. Over the relay, this creates the room on the
 * server and uploads the city as its first snapshot; this player is the room's host (player 0).
 */
export async function startHosting(solo: LoopbackSession, name: string, transport: TransportKind): Promise<{ session: HostSession | RelaySession; invite: Invite }> {
  const invite: Invite = { room: randomRoomId(), password: randomPassword(), transport };
  const t = await openTransport(transport, invite.room, invite.password);
  if (transport === 'relay') {
    const session = new RelaySession(t, { name, room: invite.room, password: invite.password, create: solo, remember: rememberer(invite.room) });
    return { session, invite };
  }
  return { session: new HostSession(t, solo, name), invite };
}

const STORAGE_PREFIX = 'isopolis.room.';

function roomStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Joins a room from an invite. The player id from an earlier visit (kept per room in
 * localStorage, step 3.4: sessionStorage would not survive a closed tab) is sent along, so a
 * reopened link gets its colour and undo slot back. The host only hands the id back while that
 * player is offline, so two tabs of one browser still get two players.
 */
export async function joinRoom(invite: Invite, name: string): Promise<GuestSession> {
  const store = roomStore();
  const stored = store?.getItem(STORAGE_PREFIX + invite.room) ?? '';
  const m = /^(\d+):([0-9a-z]+)$/.exec(stored);
  const playerId = m ? Number(m[1]) : undefined;
  const token = m ? m[2] : undefined;
  const t = await openTransport(invite.transport, invite.room, invite.password);
  const opts = { name, playerId, token, remember: rememberer(invite.room) };
  if (invite.transport === 'relay') return new RelaySession(t, { ...opts, room: invite.room, password: invite.password });
  return new GuestSession(t, opts);
}

/** Keeps the player id and rejoin token a room gave us, for a reconnect. */
function rememberer(room: string): (id: number, token: string) => void {
  return (id, token) => {
    try {
      roomStore()?.setItem(STORAGE_PREFIX + room, `${id}:${token}`);
    } catch {
      // storage full or blocked: a reconnect then gets a new id
    }
  };
}

const NAME_KEY = 'isopolis.playerName';

/** The player's name from earlier games, or a friendly default. */
export function storedName(): string {
  try {
    const n = localStorage.getItem(NAME_KEY);
    if (n) return n;
  } catch {
    // no storage
  }
  return `Mayor ${Math.floor(100 + Math.random() * 900)}`;
}

export function storeName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // no storage
  }
}
