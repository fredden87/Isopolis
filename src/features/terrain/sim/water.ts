/** Water classification and re-derivation after terrain edits (SPEC 6.1, 6.3). Pure functions over a Grid. */
import { HEIGHT_MAX, WATER_FRESH, WATER_NONE, WATER_SALT, type Grid } from '@core/grid';

/**
 * A tile holds water at surface level `level` when no corner rises above the surface and at
 * least one corner lies below it (core convention, see the `waterLevel` layer).
 */
export function isWetAt(world: Grid, i: number, level: number): boolean {
  return world.tileMaxH(i) <= level && world.tileMinH(i) < level;
}

/** Tile index of the k-th tile along a map edge (0 north, 1 east, 2 south, 3 west). */
export function edgeTile(size: number, edge: number, k: number): number {
  if (edge === 0) return k;
  if (edge === 1) return k * size + size - 1;
  if (edge === 2) return (size - 1) * size + k;
  return k * size;
}

/**
 * Recomputes every water tile. Tiles with `own[i] > 0` keep fresh water at that level
 * (rivers and lakes above the sea); every other tile is water when it lies below the sea
 * level. Sea-level water connected to the open sea edge (`coastEdge` 0..3, -1 = none) is salt,
 * the rest is fresh. Bulk scan: writes the layer data and marks the layers dirty.
 */
export function classifyWater(world: Grid, coastEdge: number, own: Uint8Array | null): void {
  const size = world.size;
  const n = size * size;
  const water = world.water.data;
  const level = world.waterLevel.data;
  const sea = world.seaLevel;
  for (let i = 0; i < n; i++) {
    const o = own ? (own[i] ?? 0) : 0;
    if (o > 0) {
      water[i] = WATER_FRESH;
      level[i] = o;
    } else if (isWetAt(world, i, sea)) {
      water[i] = WATER_FRESH;
      level[i] = sea;
    } else {
      water[i] = WATER_NONE;
      level[i] = 0;
    }
  }
  if (coastEdge >= 0 && coastEdge <= 3) {
    const stack: number[] = [];
    const seaLike = (i: number): boolean => water[i] === WATER_FRESH && level[i] === sea && !(own && (own[i] ?? 0) > 0);
    for (let k = 0; k < size; k++) {
      const i = edgeTile(size, coastEdge, k);
      if (seaLike(i)) {
        water[i] = WATER_SALT;
        stack.push(i);
      }
    }
    while (stack.length > 0) {
      const i = stack.pop()!;
      world.forNeighbors4(i, (nb) => {
        if (seaLike(nb)) {
          water[nb] = WATER_SALT;
          stack.push(nb);
        }
      });
    }
  }
  world.water.touchAll();
  world.waterLevel.touchAll();
}

/**
 * SPEC 6.3: re-derives water inside the tile rectangle (inclusive) after heights changed there.
 * Water tiles that no longer lie below their surface dry up; dry tiles below the sea level
 * that touch salt water become salt water (and the sea keeps flowing into connected low land).
 * Uses journaled writes. Returns the bounding box of changed tiles, or null.
 */
export function rederiveWater(
  world: Grid,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { x0: number; y0: number; x1: number; y1: number } | null {
  const size = world.size;
  const sea = world.seaLevel;
  const water = world.water;
  const level = world.waterLevel;
  let bx0 = size;
  let by0 = size;
  let bx1 = -1;
  let by1 = -1;
  const grow = (i: number): void => {
    const x = i % size;
    const y = (i / size) | 0;
    if (x < bx0) bx0 = x;
    if (y < by0) by0 = y;
    if (x > bx1) bx1 = x;
    if (y > by1) by1 = y;
  };
  const ax0 = Math.max(0, x0);
  const ay0 = Math.max(0, y0);
  const ax1 = Math.min(size - 1, x1);
  const ay1 = Math.min(size - 1, y1);
  const stack: number[] = [];
  for (let y = ay0; y <= ay1; y++) {
    for (let x = ax0; x <= ax1; x++) {
      const i = y * size + x;
      const w = water.data[i] ?? WATER_NONE;
      if (w !== WATER_NONE) {
        if (!isWetAt(world, i, level.data[i] ?? 0)) {
          water.set(i, WATER_NONE);
          level.set(i, 0);
          grow(i);
        }
      } else if (isWetAt(world, i, sea)) {
        stack.push(i);
      }
    }
  }
  const touchesSalt = (i: number): boolean => {
    let salt = false;
    world.forNeighbors4(i, (nb) => {
      if ((water.data[nb] ?? 0) === WATER_SALT) salt = true;
    });
    return salt;
  };
  // Seeds that touch the sea turn salt; the sea then spreads over connected low dry land.
  const queue: number[] = [];
  for (const i of stack) {
    if ((water.data[i] ?? 0) === WATER_NONE && touchesSalt(i)) {
      water.set(i, WATER_SALT);
      level.set(i, sea);
      world.trees.set(i, 0);
      grow(i);
      queue.push(i);
    }
  }
  while (queue.length > 0) {
    const i = queue.pop()!;
    world.forNeighbors4(i, (nb) => {
      if ((water.data[nb] ?? 0) === WATER_NONE && isWetAt(world, nb, sea)) {
        water.set(nb, WATER_SALT);
        level.set(nb, sea);
        world.trees.set(nb, 0);
        grow(nb);
        queue.push(nb);
      }
    });
  }
  return bx1 < 0 ? null : { x0: bx0, y0: by0, x1: bx1, y1: by1 };
}

/**
 * Lowers corners (never raises) until no two neighbouring corners (8-neighbourhood) differ by
 * more than one level, so every tile is flat, a ramp or a corner slope (SPEC 6.1).
 */
export function limitSlopes(h: Uint8Array, size: number): void {
  const s1 = size + 1;
  for (let pass = 0; pass < 16; pass++) {
    let changed = false;
    for (let y = 0; y <= size; y++) {
      for (let x = 0; x <= size; x++) {
        const k = y * s1 + x;
        let v = h[k] ?? 0;
        if (x > 0) v = Math.min(v, (h[k - 1] ?? HEIGHT_MAX) + 1);
        if (y > 0) {
          v = Math.min(v, (h[k - s1] ?? HEIGHT_MAX) + 1);
          if (x > 0) v = Math.min(v, (h[k - s1 - 1] ?? HEIGHT_MAX) + 1);
          if (x < size) v = Math.min(v, (h[k - s1 + 1] ?? HEIGHT_MAX) + 1);
        }
        if (v !== h[k]) {
          h[k] = v;
          changed = true;
        }
      }
    }
    for (let y = size; y >= 0; y--) {
      for (let x = size; x >= 0; x--) {
        const k = y * s1 + x;
        let v = h[k] ?? 0;
        if (x < size) v = Math.min(v, (h[k + 1] ?? HEIGHT_MAX) + 1);
        if (y < size) {
          v = Math.min(v, (h[k + s1] ?? HEIGHT_MAX) + 1);
          if (x > 0) v = Math.min(v, (h[k + s1 - 1] ?? HEIGHT_MAX) + 1);
          if (x < size) v = Math.min(v, (h[k + s1 + 1] ?? HEIGHT_MAX) + 1);
        }
        if (v !== h[k]) {
          h[k] = v;
          changed = true;
        }
      }
    }
    if (!changed) return;
  }
}
