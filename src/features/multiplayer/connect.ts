/**
 * Opening a city on the city server (docs/MULTIPLAYER_SERVER_PLAN.md steps 1.5, 2.7 and 4.1): invite
 * links (`/?city=<id>`), what the server says about a city before joining, uploading the current
 * city as a new one, and the player's name.
 */
import { CITY_ID } from '@core/net/wire';
import { ServerSession } from '@core/net/serverSession';
import { openServerLink } from '@core/net/serverTransport';
import { saveToJson } from '@core/persistence';

/** The default city of the server. */
export const MAIN_CITY = 'main';

/** The city of an invite link (`/?city=<id>`; `main` is the server's shared city), or null. */
export function cityFromLocation(loc: Pick<Location, 'search'> = location): string | null {
  const city = new URLSearchParams(loc.search).get('city');
  return city !== null && CITY_ID.test(city) ? city : null;
}

/** The invite link of a city, based on the current page address. */
export function cityInviteUrl(city: string, base: string = location.href): string {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('city', city);
  return url.toString();
}

export interface CityInfo {
  id: string;
  status: string;
  name: string;
  players: number;
  slots: number;
  queue: number;
  year: number | null;
}

/** What the city server says about a city, or null when the server is unreachable. */
export async function fetchCityInfo(city: string, base: string = location.href): Promise<{ city: CityInfo | null; transports: string[] } | null> {
  try {
    const res = await fetch(new URL(`mp/health?city=${encodeURIComponent(city)}`, new URL('/', base)), { cache: 'no-store' });
    const type = res.headers.get('content-type') ?? '';
    // A static host answers with its index page or a 404 page: no server there.
    if (!type.includes('application/json')) return null;
    const body = (await res.json()) as { city?: CityInfo | null; transports?: string[] };
    return { city: body.city ?? null, transports: body.transports ?? [] };
  } catch {
    return null;
  }
}

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}

/** A session for a city on this page's server (not connected yet). */
export function citySession(city: string, name: string): ServerSession {
  const params = new URLSearchParams(location.search);
  return new ServerSession({
    city,
    name,
    local: storage('local'),
    session: storage('session'),
    encodeSave: saveToJson,
    open: () => openServerLink({ base: location.href, params }),
  });
}

/** Uploads a save as a new city (this player is its owner). Resolves with the city's id. */
export async function createCity(save: unknown): Promise<string> {
  const res = await fetch(new URL('/mp/cities', location.href), { method: 'POST', body: saveToJson(save), headers: { 'Content-Type': 'application/json' } });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; owner?: string; error?: string };
  if (!res.ok || !body.ok || !body.id || !body.owner) throw new Error(body.error ?? `The city server refused the city (${res.status})`);
  ServerSession.rememberOwner(storage('local'), body.id, body.owner);
  return body.id;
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
