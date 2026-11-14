/**
 * Abuse limits of one connection (docs/MULTIPLAYER_PLAN.md step 4.5) and the room-access check.
 * Message size is limited by the WebSocket server itself (`maxPayload`).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** A token bucket: `rate` messages per second on average, bursts of up to `burst`. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly rate: number,
    private readonly burst: number,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.tokens = burst;
    this.last = now();
  }

  /** Takes one token; false when the bucket is empty (the connection sends too fast). */
  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) * this.rate) / 1000);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** A random challenge nonce, hex. */
export function newNonce(): string {
  return randomBytes(16).toString('hex');
}

/** The expected answer to a challenge: HMAC-SHA256 of the nonce, keyed with the room verifier (as src/core/net/relay.ts). */
export function expectedMac(verifier: string, nonce: string): string {
  return createHmac('sha256', verifier).update(nonce).digest('hex');
}

/** Checks a client's answer in constant time. */
export function macMatches(verifier: string, nonce: string, mac: unknown): boolean {
  if (typeof mac !== 'string' || !/^[0-9a-f]{64}$/.test(mac)) return false;
  return timingSafeEqual(Buffer.from(expectedMac(verifier, nonce), 'hex'), Buffer.from(mac, 'hex'));
}
