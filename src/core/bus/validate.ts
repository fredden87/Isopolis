/**
 * Building blocks for command payload validators (docs/MULTIPLAYER_SERVER_PLAN.md step 2.4). A
 * validator sits next to its command's `defineCommand` (`validate:` option) and runs on the city
 * server before a client's command reaches the simulation, so a hand-made frame cannot crash or
 * corrupt the city. Every check returns the reason a value is refused, or null.
 *
 *   Zone: defineCommand<{ zone: number; tiles: number[] }, ...>('zoning.zone', {
 *     validate: object({ zone: int(0, 9), tiles: tileList() }),
 *   })
 */
import type { PayloadValidator, ValidateContext } from './commands';

export type Check = (value: unknown, ctx: ValidateContext) => string | null;

/** Most tiles one command may name (a 64 x 64 drag, the tools' largest). */
export const MAX_TILES = 4096;

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/**
 * An object with exactly these fields (unknown fields are refused). Fields whose check accepts
 * `undefined` (see `optional`) may be missing.
 */
export function object(fields: Record<string, Check>): PayloadValidator {
  return (v, ctx) => {
    if (!isPlainObject(v)) return 'payload must be an object';
    for (const k of Object.keys(v)) if (!Object.prototype.hasOwnProperty.call(fields, k)) return `unknown field ${k.slice(0, 32)}`;
    for (const [k, check] of Object.entries(fields)) {
      const why = check(v[k], ctx);
      if (why) return `${k}: ${why}`;
    }
    return null;
  };
}

/** A command without a payload (the client sends null). */
export const none: PayloadValidator = (v) => (v === undefined || v === null ? null : 'this command takes no payload');

/** The value may be missing (undefined or null); otherwise `check` applies. */
export const optional =
  (check: Check): Check =>
  (v, ctx) =>
    v === undefined || v === null ? null : check(v, ctx);

/** An integer in [min, max]. */
export const int =
  (min: number, max: number): Check =>
  (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? null : `must be an integer from ${min} to ${max}`;

/** A finite number in [min, max]. */
export const num =
  (min: number, max: number): Check =>
  (v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? null : `must be a number from ${min} to ${max}`;

export const bool: Check = (v) => (typeof v === 'boolean' ? null : 'must be true or false');

/** One of these exact values. */
export const oneOf =
  (...values: ReadonlyArray<string | number | boolean>): Check =>
  (v) =>
    values.includes(v as string | number | boolean) ? null : 'is not an allowed value';

/** A string of at most `max` characters (no control characters). */
export const str =
  (max: number): Check =>
  (v) => {
    if (typeof v !== 'string') return 'must be text';
    if (v.length > max) return `is longer than ${max} characters`;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(v)) return 'contains control characters';
    return null;
  };

/** A tile index on this map. */
export const tile: Check = (v, ctx) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < ctx.size * ctx.size ? null : 'is not a tile of this map');

/** A tile coordinate (x or y) on this map. */
export const coord: Check = (v, ctx) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < ctx.size ? null : 'is not a coordinate on this map');

/** A corner coordinate (0 .. size inclusive: heights live on tile corners). */
export const cornerCoord: Check = (v, ctx) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= ctx.size ? null : 'is not a corner on this map');

/** A non-empty list of at most `max` tiles of this map. */
export const tileList =
  (max = MAX_TILES): Check =>
  (v, ctx) => {
    if (!Array.isArray(v)) return 'must be a list of tiles';
    if (v.length === 0) return 'names no tile';
    if (v.length > max) return `names more than ${max} tiles`;
    const n = ctx.size * ctx.size;
    for (const t of v) if (typeof t !== 'number' || !Number.isInteger(t) || t < 0 || t >= n) return 'names a tile outside the map';
    return null;
  };

/** All of these checks. */
export const all =
  (...checks: Check[]): Check =>
  (v, ctx) => {
    for (const c of checks) {
      const why = c(v, ctx);
      if (why) return why;
    }
    return null;
  };
