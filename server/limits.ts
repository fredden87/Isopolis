/**
 * A client's limits (docs/MULTIPLAYER_SERVER_PLAN.md step 2.6, after gta2-web's LIMITS): token
 * buckets per connection. A frame over a limit is dropped and counts as a strike; a client with
 * too many strikes within the window is disconnected.
 */
export interface Rate {
  /** Tokens per second. */
  rate: number;
  burst: number;
}

export interface Limits {
  frames: Rate;
  bytes: Rate;
  commands: Rate;
  chat: Rate;
  /** JOIN and RESUME. */
  requests: Rate;
  cursors: Rate;
  strikes: number;
  strikeWindowMs: number;
}

export const LIMITS: Readonly<Limits> = Object.freeze({
  frames: { rate: 60, burst: 120 },
  bytes: { rate: 32 * 1024, burst: 128 * 1024 },
  commands: { rate: 20, burst: 60 },
  chat: { rate: 0.5, burst: 3 },
  requests: { rate: 1, burst: 3 },
  cursors: { rate: 20, burst: 40 },
  strikes: 40,
  strikeWindowMs: 10000,
});

/** Players per city (builders and viewers with a place). */
export const MAX_PLAYERS = 16;
/** Places one address may hold in one city. */
export const MAX_PER_ADDRESS = 4;
/** WebSocket connections at once (WebRTC has its own: server/geckos.ts). */
export const MAX_SOCKETS = 64;
/** People waiting for a place, watching meanwhile (step 4.3). */
export const MAX_QUEUE = 8;
/** A connection that has not said hello within this long is closed. */
export const HELLO_TIMEOUT_MS = 10000;
/** A lost player's place is held this long for a RESUME (step 2.2). */
export const HOLD_MS = 60000;
/** An empty city stops its worker after this long (gta2-web WORLD_IDLE_MS). */
export const IDLE_MS = 5 * 60000;
/** A client with this many bytes queued is too slow: it gets a fresh snapshot once it drains. */
export const SLOW_BYTES = 4 * 1024 * 1024;

/** A token bucket: `take(n)` is false when the bucket has not `n` left. */
export class Bucket {
  private level: number;
  private at: number;

  constructor(
    private readonly r: Rate,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.level = r.burst;
    this.at = now();
  }

  take(n = 1): boolean {
    const t = this.now();
    this.level = Math.min(this.r.burst, this.level + ((t - this.at) / 1000) * this.r.rate);
    this.at = t;
    if (this.level < n) return false;
    this.level -= n;
    return true;
  }
}
