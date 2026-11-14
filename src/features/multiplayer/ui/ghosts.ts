/**
 * The optimistic ghost of the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 2.8): while a
 * placement waits for the server's result, its spot is drawn as a translucent mark in the
 * player's colour. It disappears when the result arrives, whether it succeeded or was refused
 * (a refusal shows its own toast). Nothing is simulated here; this is only drawing: a plain DOM
 * layer over the canvas, one flat diamond per tile, moved every frame like the cursors.
 */
import type { ClientCore } from '@core/client';
import type { PendingCommand } from '@core/client/simClient';
import type { ServerSession } from '@core/net/serverSession';

/** Most tiles drawn at once, so a full-map drag stays cheap. */
export const MAX_GHOST_TILES = 600;

/** The footprint of a structure def, or undefined for an unknown key. */
export type FootprintOf = (key: string) => { w: number; h: number } | undefined;

/** Commands whose payload names one tile, and the field that holds it. */
const SINGLE_TILE: Readonly<Record<string, string>> = {
  'bulldozer.blast': 'i',
  'disasters.dispatch': 'tile',
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * The tiles a waiting command will change, in order and without duplicates, at most `cap` of
 * them. Unknown commands, malformed payloads and tiles outside the map give nothing.
 */
export function ghostTiles(
  pending: readonly Pick<PendingCommand, 'name' | 'payload'>[],
  size: number,
  footprintOf: FootprintOf,
  cap = MAX_GHOST_TILES,
): number[] {
  const out: number[] = [];
  if (!(size > 0) || cap <= 0) return out;
  const count = size * size;
  const seen = new Set<number>();
  const add = (tile: number): boolean => {
    if (Number.isInteger(tile) && tile >= 0 && tile < count && !seen.has(tile)) {
      seen.add(tile);
      out.push(tile);
    }
    return out.length < cap;
  };

  for (const { name, payload } of pending) {
    if (!isRecord(payload)) continue;
    if (name === 'core.placeStructure') {
      const { key, x, y } = payload;
      if (typeof key !== 'string' || !Number.isInteger(x) || !Number.isInteger(y)) continue;
      const fp = footprintOf(key);
      if (!fp) continue;
      for (let dy = 0; dy < fp.h; dy++) {
        for (let dx = 0; dx < fp.w; dx++) {
          const tx = (x as number) + dx;
          const ty = (y as number) + dy;
          if (tx < 0 || ty < 0 || tx >= size || ty >= size) continue;
          if (!add(ty * size + tx)) return out;
        }
      }
      continue;
    }
    const single = SINGLE_TILE[name];
    if (single) {
      if (!add(payload[single] as number)) return out;
      continue;
    }
    const tiles = payload.tiles;
    if (!Array.isArray(tiles)) continue;
    for (const t of tiles) {
      if (!add(t as number)) return out;
    }
  }
  return out;
}

/** Draws the ghosts of the commands the city server has not answered yet. */
export function registerGhosts(client: ClientCore, session: () => ServerSession | null): void {
  const host = document.createElement('div');
  host.className = 'mp-ghosts';
  client.ui.main.append(host);

  const marks: HTMLElement[] = [];
  let waiting: readonly PendingCommand[] = [];
  let tiles: number[] = [];
  let dirty = false;
  let shown = 0;

  const footprintOf: FootprintOf = (key) => {
    const def = client.world.defs.get(key);
    return def ? { w: def.w, h: def.h } : undefined;
  };

  client.sim.onPending((list) => {
    waiting = list;
    dirty = true;
  });

  const hide = (): void => {
    for (let k = 0; k < shown; k++) marks[k]!.style.display = 'none';
    shown = 0;
  };

  client.render.onFrame(() => {
    const s = session();
    if (!s || s.status !== 'joined' || waiting.length === 0) {
      if (shown > 0) hide();
      dirty = true;
      return;
    }
    if (dirty) {
      tiles = ghostTiles(waiting, client.world.size, footprintOf);
      dirty = false;
    }
    if (tiles.length === 0) {
      if (shown > 0) hide();
      return;
    }
    host.style.setProperty('--mp-ghost', s.color);

    const render = client.render;
    const size = client.world.size;
    // One tile is the same flat diamond everywhere: take its two edge vectors from the first tile.
    const ref = tiles[0]!;
    const sx = (ref % size) + 1 < size ? 1 : -1;
    const sy = ((ref / size) | 0) + 1 < size ? 1 : -1;
    const c0 = render.camera.project(render.tileCenter(ref));
    const px = render.camera.project(render.tileCenter(ref + sx));
    const py = render.camera.project(render.tileCenter(ref + sy * size));
    const ax = (px.x - c0.x) * sx;
    const ay = (px.y - c0.y) * sx;
    const bx = (py.x - c0.x) * sy;
    const by = (py.y - c0.y) * sy;

    for (let k = 0; k < tiles.length; k++) {
      let el = marks[k];
      if (!el) {
        el = document.createElement('div');
        el.className = 'mp-ghost';
        host.append(el);
        marks.push(el);
      }
      const c = render.camera.project(render.tileCenter(tiles[k]!));
      const ox = c.x - (ax + bx) / 2;
      const oy = c.y - (ay + by) / 2;
      el.style.transform = `matrix(${ax},${ay},${bx},${by},${ox},${oy})`;
      el.style.display = '';
    }
    for (let k = tiles.length; k < shown; k++) marks[k]!.style.display = 'none';
    shown = tiles.length;
  });
}
