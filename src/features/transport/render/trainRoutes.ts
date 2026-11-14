/**
 * Train logic of the vehicle layer, free of rendering so it can be tested.
 *
 * Which rail routes get a train: Trains are visual shuttles with no signalling, so two trains
 * must never share track: a route that touches a rail tile already used by a picked route gets
 * no train of its own (the two stations of one line both find that line, and only one of them
 * runs it).
 */

/** Identity of a route: the same tiles in the same order. */
export function routeKey(tiles: readonly number[]): string {
  return tiles.join(',');
}

/** Indices of the routes that get a train, in order, at most `max`, none sharing a tile. */
export function pickTrainRoutes(routes: readonly (readonly number[])[], max: number): number[] {
  const used = new Set<number>();
  const picked: number[] = [];
  for (let r = 0; r < routes.length && picked.length < max; r++) {
    const tiles = routes[r]!;
    if (tiles.some((t) => used.has(t))) continue;
    for (const t of tiles) used.add(t);
    picked.push(r);
  }
  return picked;
}

/** A shuttle's place on its route: arc length, heading (+1 / -1) and seconds left at a stop. */
export interface Shuttle {
  pos: number;
  dir: number;
  wait: number;
}

/** Train speed in tiles per second. */
export const SHUTTLE_SPEED = 1.6;
/** Seconds a train stands at either end of its route. */
export const SHUTTLE_STOP = 2.5;
/** Distance kept from either end of the route (half a train). */
const SHUTTLE_MARGIN = 0.55;

/**
 * Advances a shuttle by `dt` seconds on a route `length` long: it runs to one end, stands there,
 * then heads back. It turns only when it arrives at the end it was heading for, so a train that
 * has finished its stop leaves instead of turning around on the spot again.
 */
export function stepShuttle(t: Shuttle, dt: number, length: number): void {
  if (t.wait > 0) {
    t.wait -= dt;
    return;
  }
  t.pos += t.dir * dt * SHUTTLE_SPEED;
  const lo = SHUTTLE_MARGIN;
  const hi = length - SHUTTLE_MARGIN;
  if ((t.dir > 0 && t.pos >= hi) || (t.dir < 0 && t.pos <= lo)) {
    t.pos = t.dir > 0 ? hi : lo;
    t.dir = -t.dir;
    t.wait = SHUTTLE_STOP;
  } else if (t.pos > hi || t.pos < lo) {
    // Off the route while heading inwards (the route got shorter): back onto it.
    t.pos = Math.max(lo, Math.min(hi, t.pos));
  }
}
