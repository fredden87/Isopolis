/**
 * Who may use the multiplayer endpoint (ported from gta2-web server/hosts.js): the hosts the server
 * answers (Vite's allowedHosts plus ISOPOLIS_ALLOWED_HOSTS; the WebSocket upgrade and the WebRTC
 * signalling bypass Vite's own check) and a client's address for the per-address limit.
 */
import net from 'node:net';
import type { IncomingMessage } from 'node:http';

export type AllowedHosts = readonly string[] | true;

/**
 * Is `host` (a Host header) one the server answers, as Vite's own host check decides for its HTTP
 * requests: localhost and its subdomains, an IP address, or an entry of `allowedHosts` (a leading
 * '.' allows the domain and its subdomains; `true` allows any)? A DNS-rebinding page names its own
 * domain, so it is refused.
 */
export function hostAllowed(host: unknown, allowedHosts: AllowedHosts = []): boolean {
  if (allowedHosts === true) return true;
  if (typeof host !== 'string' || !/^[A-Za-z0-9.:[\]-]+$/.test(host)) return false;
  let hostname: string;
  try {
    hostname = new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;
  if (net.isIP(hostname.replace(/^\[(.*)\]$/, '$1'))) return true;
  return allowedHosts.some((h) => {
    const a = String(h).toLowerCase();
    return a.startsWith('.') ? hostname === a.slice(1) || hostname.endsWith(a) : hostname === a;
  });
}

/**
 * Is the request (a WebSocket upgrade, a signalling request, a city upload) from a page of this
 * server? Its Origin must name the request's own Host, and that host must be one the server
 * answers. A missing Origin is refused.
 */
export function sameOrigin(req: Pick<IncomingMessage, 'headers'>, allowedHosts: AllowedHosts = []): boolean {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !host || !hostAllowed(host, allowedHosts)) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Is `address` this machine (a loopback address, also IPv4-mapped)? */
export const isLoopback = (address: unknown): boolean => typeof address === 'string' && (/^(::ffff:)?127\./.test(address) || address === '::1');

/**
 * The client's address for the per-address limit: the connection's peer; behind a proxy on this
 * machine (tailscale serve) the address that proxy appended to X-Forwarded-For. Only a loopback
 * peer's X-Forwarded-For is believed (anyone else could write any).
 */
export function clientAddress(req: Pick<IncomingMessage, 'headers' | 'socket'>): string | null {
  const peer = req.socket?.remoteAddress ?? null;
  if (!isLoopback(peer)) return peer;
  const fwd = req.headers?.['x-forwarded-for'];
  const last = typeof fwd === 'string' ? fwd.split(',').map((s) => s.trim()).filter(Boolean).at(-1) : null;
  return last && net.isIP(last) ? last : peer;
}

/** Extra allowed hosts from ISOPOLIS_ALLOWED_HOSTS (comma separated; `*` allows any). */
export function allowedHostsFromEnv(env: Record<string, string | undefined>, base: AllowedHosts = []): AllowedHosts {
  if (base === true) return true;
  const raw = env['ISOPOLIS_ALLOWED_HOSTS']?.trim();
  if (!raw) return base;
  if (raw === '*') return true;
  return [...base, ...raw.split(',').map((s) => s.trim()).filter(Boolean)];
}
