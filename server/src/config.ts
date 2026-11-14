/** Relay settings from environment variables (docs/SELF_HOSTING.md lists them). */

export interface RelayConfig {
  port: number;
  host: string;
  /** Rooms are stored in `<dataDir>/rooms/`. */
  dataDir: string;
  /** Most rooms stored at once (new rooms are refused beyond it). */
  maxRooms: number;
  /** Largest message accepted (a snapshot of a big city is a few megabytes). */
  maxMessageBytes: number;
  /** Messages per second per connection, on average, and the burst allowed. */
  ratePerSecond: number;
  rateBurst: number;
  /** Rooms without activity for this long are deleted at startup. */
  staleMs: number;
  /** Shortest time between two writes of a room file. */
  persistDebounceMs: number;
  /** Interval of WebSocket pings; a connection that misses one is closed. Runs only while someone is connected. */
  heartbeatMs: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULTS: RelayConfig = {
  port: 8787,
  host: '0.0.0.0',
  dataDir: './data',
  maxRooms: 200,
  maxMessageBytes: 8 * 1024 * 1024,
  ratePerSecond: 300,
  rateBurst: 600,
  staleMs: 30 * DAY_MS,
  persistDebounceMs: 2000,
  heartbeatMs: 30000,
};

function int(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number (got "${value}")`);
  return n;
}

/** Reads PORT, HOST, DATA_DIR, MAX_ROOMS and MAX_MESSAGE_BYTES; everything else keeps its default. */
export function configFromEnv(env: Record<string, string | undefined> = process.env): RelayConfig {
  return {
    ...DEFAULTS,
    port: int(env.PORT, DEFAULTS.port, 'PORT'),
    host: env.HOST?.trim() || DEFAULTS.host,
    dataDir: env.DATA_DIR?.trim() || DEFAULTS.dataDir,
    maxRooms: int(env.MAX_ROOMS, DEFAULTS.maxRooms, 'MAX_ROOMS'),
    maxMessageBytes: int(env.MAX_MESSAGE_BYTES, DEFAULTS.maxMessageBytes, 'MAX_MESSAGE_BYTES'),
  };
}
