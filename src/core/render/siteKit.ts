/**
 * The shared construction site (docs/BLENDER_ASSETS_PLAN.md step 2.9): every family draws its
 * building sites from one kit of crafted pieces (`core/site_*`, tools/blender/assets/core/site.py)
 * assembled here for any footprint. Returns false while the kit is not available (classic
 * models, pack still loading); the caller then draws its own procedural site.
 */
import type { AssetStore } from './assets';
import type { GeoBuilder } from './geo';
import { MATERIAL } from './palette';

export interface SiteOptions {
  /** Height of the finished building in tiles: the frame and scaffold rise to about half of it. */
  height?: number;
  /** Seed for where the clutter goes. */
  seed?: number;
}

/** Height of one scaffold bay and of one frame level in the kit. */
const BAY = 0.3;
const LEVEL = 0.315;
/** Top of the site's ground slab. */
const GROUND = 0.03;

/** Names of the kit's pieces. */
export const SITE_PIECES = ['core/site_scaffold', 'core/site_frame', 'core/site_crane', 'core/site_hut', 'core/site_clutter', 'core/site_fence'] as const;

/**
 * Builds a construction site for a w x d footprint centred on the origin (model space).
 * The site is a frame of one to three levels wrapped in scaffolding, with a crane on lots of
 * two tiles and more, a site hut, materials and a hoarding along the street side (+Z).
 */
export function buildSite(g: GeoBuilder, assets: AssetStore, w: number, d: number, opts: SiteOptions = {}): boolean {
  const [scaffold, frame, crane, hut, clutter, fence] = SITE_PIECES.map((name) => assets.get(name));
  if (!scaffold || !frame || !crane || !hut || !clutter || !fence) return false;
  const height = opts.height ?? 0.6;
  const seed = opts.seed ?? 1;
  g.box(-w / 2 + 0.03, 0, -d / 2 + 0.03, w - 0.06, GROUND, d - 0.06, MATERIAL.siteGround);
  // The frame: a block of cells set back from the lot edge, toward the back of the lot.
  const small = Math.min(w, d);
  const bw = Math.max(0.5, w * (small > 1 ? 0.62 : 0.6));
  const bd = Math.max(0.5, d * (small > 1 ? 0.56 : 0.6));
  const nx = Math.max(1, Math.min(4, Math.round(bw / 0.9)));
  const nz = Math.max(1, Math.min(4, Math.round(bd / 0.9)));
  const cell = Math.min(bw / nx, bd / nz);
  const fw = cell * nx;
  const fd = cell * nz;
  const cx = small > 1 ? -w * 0.08 : 0;
  const cz = small > 1 ? -d * 0.1 : -d * 0.04;
  const levels = Math.max(1, Math.min(3, Math.round((height * 0.5) / (LEVEL * cell))));
  g.box(cx - fw / 2 - 0.03, GROUND, cz - fd / 2 - 0.03, fw + 0.06, 0.03, fd + 0.06, MATERIAL.siteFill);
  const y0 = GROUND + 0.03;
  for (let l = 0; l < levels; l++) {
    // The top level is only partly poured.
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        if (l > 0 && l === levels - 1 && (ix + iz + seed) % 3 === 0 && nx * nz > 1) continue;
        g.asset(frame, { at: [cx - fw / 2 + (ix + 0.5) * cell, y0 + l * LEVEL * cell, cz - fd / 2 + (iz + 0.5) * cell], scale: cell });
      }
    }
  }
  // Scaffolding around the frame, one row of bays per level.
  const sides: Array<[number, number, number, number]> = [
    // turn, centre x, centre z, length
    [0, cx, cz + fd / 2 + 0.05, fw],
    [1, cx + fw / 2 + 0.05, cz, fd],
    [2, cx, cz - fd / 2 - 0.05, fw],
    [3, cx - fw / 2 - 0.05, cz, fd],
  ];
  const rows = Math.max(1, Math.round((levels * LEVEL * cell) / (BAY * cell)));
  for (const [turn, sx, sz, length] of sides) {
    const bays = Math.max(1, Math.round(length / cell));
    const s = length / bays;
    for (let b = 0; b < bays; b++) {
      const along = -length / 2 + (b + 0.5) * s;
      const x = turn % 2 === 0 ? sx + (turn === 0 ? along : -along) : sx;
      const z = turn % 2 === 1 ? sz + (turn === 1 ? -along : along) : sz;
      for (let r = 0; r < rows; r++) g.asset(scaffold, { at: [x, y0 + r * BAY * s, z], turn, scale: s });
    }
  }
  // Crane, hut, materials and the hoarding on the street side.
  if (small >= 2) g.asset(crane, { at: [w / 2 - 0.34, GROUND, -d / 2 + 0.34], turn: 2 + (seed & 1), scale: Math.min(1.5, 0.75 + small * 0.12 + height * 0.08) });
  g.asset(hut, { at: [-w / 2 + 0.36, GROUND, d / 2 - 0.26], scale: small > 1 ? 1 : 0.7 });
  if (small > 1) {
    g.asset(clutter, { at: [w / 2 - 0.5, GROUND, d / 2 - 0.5], turn: seed & 3 });
    if (small > 2) g.asset(clutter, { at: [-w / 2 + 0.5, GROUND, -d / 2 + 0.5], turn: (seed + 1) & 3 });
    const panels = Math.max(1, Math.round(w - 1));
    for (let k = 0; k < panels; k++) g.asset(fence, { at: [-w / 2 + 1.46 + k * ((w - 1) / panels) - 0.5 + 0.5 * ((w - 1) / panels), GROUND, d / 2 - 0.05], scale: (w - 1) / panels });
  }
  return true;
}
