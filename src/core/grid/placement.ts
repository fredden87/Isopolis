/** Generic footprint rules shared by the simulation (authoritative) and the client (live preview). */
import type { Grid } from './grid';
import type { StructureDef } from './structures';
import { SURFACE_NONE, SURFACE_RUBBLE } from './surface';

/** Returns why `def` cannot stand with its top-left tile at (x, y), or null when the site is fine. */
export function checkFootprint(world: Grid, def: StructureDef, x: number, y: number, w = def.w, h = def.h): string | null {
  if (x < 0 || y < 0 || x + w > world.size || y + h > world.size) return 'Outside the city limits';
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      const i = yy * world.size + xx;
      if (world.isWater(i)) return 'Cannot build on water';
      const s = world.surface.data[i] ?? 0;
      if (s !== SURFACE_NONE && s !== SURFACE_RUBBLE) return 'The site is occupied';
    }
  }
  if (def.needsFlat !== false && world.rectFlatHeight(x, y, w, h) < 0) return 'Needs level ground';
  if (def.placement === 'coast') {
    let touches = false;
    for (let yy = y - 1; yy <= y + h && !touches; yy++) {
      for (let xx = x - 1; xx <= x + w && !touches; xx++) {
        if (world.inBounds(xx, yy) && world.isWater(yy * world.size + xx)) touches = true;
      }
    }
    if (!touches) return 'Must be built on the waterfront';
  }
  return null;
}

/** Top-left tile of a w x h footprint centred on the tile under the cursor. */
export function footprintOrigin(tx: number, ty: number, w: number, h: number): { x: number; y: number } {
  return { x: tx - Math.floor((w - 1) / 2), y: ty - Math.floor((h - 1) / 2) };
}
