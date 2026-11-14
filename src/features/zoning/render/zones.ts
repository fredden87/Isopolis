/** Zone buildings on screen, empty-zone tint and borders, industrial smoke and the zones / density overlays. */
import type { ClientCore, ClientWorld } from '@core/client';
import type { Structure } from '@core/grid';
import { RAMPS, assetUrls, buildSite, ramp, shade, type ChunkContext, type Emitter, type GeoBuilder, type V3 } from '@core/render';
import { hash3 } from '@core/tick';
import { ZONING_LAYERS, zoneIsDense } from '../contracts';
import { ZONE_COLORS, ZONE_LABELS, classOfKey } from '../config';
import { buildModel, chimneyTops, modelKey, specOf } from './buildings';
import { isStartupModel } from './packs';

/** Quarter turns of a zone building model: stable per lot, for variety. */
export function rotationOf(s: Structure): number {
  return hash3(s.x, s.y, 7) & 3;
}

/** Zone id of a tile in the client mirror (0 before the layer arrives). */
export function zoneOf(world: ClientWorld, i: number): number {
  return world.layers.get(ZONING_LAYERS.zone)?.data[i] ?? 0;
}

function css(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/** A terrain-following patch of tile (x, y) covering u0..u1 × v0..v1 (tile units), lifted by `lift`. */
function patch(g: GeoBuilder, ctx: ChunkContext, x: number, y: number, u0: number, v0: number, u1: number, v1: number, color: number, lift: number): void {
  const hNW = ctx.cornerY(x, y);
  const hNE = ctx.cornerY(x + 1, y);
  const hSW = ctx.cornerY(x, y + 1);
  const hSE = ctx.cornerY(x + 1, y + 1);
  const at = (u: number, v: number): V3 => [
    x + u,
    hNW * (1 - u) * (1 - v) + hNE * u * (1 - v) + hSW * (1 - u) * v + hSE * u * v + lift,
    y + v,
  ];
  g.quad(at(u0, v0), at(u0, v1), at(u1, v1), at(u1, v0), color);
}

/** An empty zoned lot: zoned, no structure and no network on it. */
function emptyZone(world: ClientWorld, zone: Uint8Array, i: number): number {
  const z = zone[i] ?? 0;
  if (z === 0) return 0;
  if ((world.structure.data[i] ?? 0) !== 0) return 0;
  const surf = world.surface.data[i] ?? 0;
  return surf <= 2 ? z : 0;
}

/** Built models of this slice (tools/blender/assets/zoning), by file. */
const MODEL_FILES = import.meta.glob('./models/*.glb', { query: '?gz', import: 'default', eager: true });

export function registerZoneRendering(client: ClientCore): void {
  const { render, world } = client;

  // ------------------------------------------------------------------ buildings
  // Crafted models: the one-tile stages and the lot dressing are needed by a young city and load
  // before the first frame; the larger stages follow in the background.
  render.assets.register({ id: 'zoning.start', urls: assetUrls('zoning', MODEL_FILES, isStartupModel), startup: true, pools: ['zb:'] });
  render.assets.register({ id: 'zoning.tall', urls: assetUrls('zoning', MODEL_FILES, (f) => !isStartupModel(f)), pools: ['zb:'] });
  const assets = (name: string) => render.assets.get(name);
  const site = (g: GeoBuilder, w: number, d: number, height: number, seed: number): boolean => buildSite(g, render.assets, w, d, { height, seed });
  render.structures.register('zoning.', (s) => {
    const spec = specOf(s);
    if (!spec) return null;
    return { key: modelKey(spec), rotation: rotationOf(s), castShadow: true, build: (g) => buildModel(g, spec, null, assets, site) };
  });

  // ------------------------------------------------------------------ empty zones
  const deps = [ZONING_LAYERS.zone, 'heights', 'surface', 'structure'];
  const tint = render.makeMaterial({ transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: 2 });
  render.chunks.register({
    id: 'zoning.tint',
    pass: 'surface',
    deps,
    material: tint,
    renderOrder: 2,
    build: (ctx) => {
      const layer = ctx.world.layers.get(ZONING_LAYERS.zone);
      if (!layer) return null;
      const zone = layer.data as Uint8Array;
      const g = ctx.geo();
      for (let y = ctx.y0; y < ctx.y1; y++) {
        for (let x = ctx.x0; x < ctx.x1; x++) {
          const z = emptyZone(ctx.world, zone, ctx.world.idx(x, y));
          if (z) ctx.tileQuad(g, x, y, ZONE_COLORS[z] ?? 0xffffff, 0.012, 0.02);
        }
      }
      return g.isEmpty ? null : g.build();
    },
  });
  render.chunks.register({
    id: 'zoning.borders',
    pass: 'surface',
    deps,
    receiveShadow: true,
    build: (ctx) => {
      const layer = ctx.world.layers.get(ZONING_LAYERS.zone);
      if (!layer) return null;
      const zone = layer.data as Uint8Array;
      const w = ctx.world;
      const g = ctx.geo();
      const same = (x: number, y: number, z: number): boolean => w.inBounds(x, y) && emptyZone(w, zone, w.idx(x, y)) === z;
      for (let y = ctx.y0; y < ctx.y1; y++) {
        for (let x = ctx.x0; x < ctx.x1; x++) {
          const z = emptyZone(w, zone, w.idx(x, y));
          if (!z) continue;
          const dense = zoneIsDense(z);
          const t = dense ? 0.085 : 0.05;
          const c = shade(ZONE_COLORS[z] ?? 0xffffff, dense ? 0.78 : 0.95);
          const lift = 0.02;
          if (!same(x, y - 1, z)) patch(g, ctx, x, y, 0, 0, 1, t, c, lift);
          if (!same(x, y + 1, z)) patch(g, ctx, x, y, 0, 1 - t, 1, 1, c, lift);
          if (!same(x - 1, y, z)) patch(g, ctx, x, y, 0, t, t, 1 - t, c, lift);
          if (!same(x + 1, y, z)) patch(g, ctx, x, y, 1 - t, t, 1, 1 - t, c, lift);
          // Survey pegs mark every lot; dense zones get a pair.
          patch(g, ctx, x, y, 0.46, 0.46, 0.54, 0.54, c, lift);
          if (dense) patch(g, ctx, x, y, 0.2, 0.2, 0.28, 0.28, c, lift);
        }
      }
      return g.isEmpty ? null : g.build();
    },
  });

  // ------------------------------------------------------------------ overlays
  render.overlays.register({
    id: 'zones',
    label: 'Zones',
    order: 50,
    deps: [ZONING_LAYERS.zone],
    color: (i, w) => {
      const z = zoneOf(w, i);
      return z ? (((ZONE_COLORS[z] ?? 0) << 8) | 0xd8) >>> 0 : 0;
    },
    legend: [1, 2, 3, 4, 5, 6].map((z) => ({ label: ZONE_LABELS[z] ?? '', color: css(ZONE_COLORS[z] ?? 0) })),
  });
  const DENSITY_FULL = 160;
  render.overlays.register({
    id: 'density',
    label: 'Density',
    order: 51,
    deps: ['structure'],
    structures: true,
    color: (i, w) => {
      const s = w.structureAt(i);
      if (!s) return 0;
      const per = (s.pop + s.jobs) / (s.w * s.h);
      if (per <= 0) return 0;
      return ramp(RAMPS.purple, per / DENSITY_FULL);
    },
    legend: [
      { label: 'Few people', color: css(RAMPS.purple[0]) },
      { label: '40 per tile', color: css(RAMPS.purple[1]) },
      { label: '80 per tile', color: css(RAMPS.purple[2]) },
      { label: '120 per tile', color: css(RAMPS.purple[3]) },
      { label: '160+ per tile', color: css(RAMPS.purple[4]) },
    ],
  });

  // ------------------------------------------------------------------ industrial smoke
  const MAX_EMITTERS = 90;
  const emitters = new Map<number, Emitter[]>();
  const topsByKey = new Map<string, V3[]>();
  let count = 0;
  const removeSmoke = (id: number): void => {
    const list = emitters.get(id);
    if (!list) return;
    for (const e of list) render.particles.removeEmitter(e);
    count -= list.length;
    emitters.delete(id);
  };
  const addSmoke = (s: Structure): void => {
    removeSmoke(s.id);
    const spec = specOf(s);
    if (!spec || spec.cls !== 'i' || spec.stage < 2 || spec.mode !== 'ok') return;
    const key = modelKey(spec);
    let tops = topsByKey.get(key);
    if (!tops) {
      tops = chimneyTops(spec, assets);
      topsByKey.set(key, tops);
    }
    if (tops.length === 0 || count + tops.length > MAX_EMITTERS) return;
    const rot = rotationOf(s);
    const cos = Math.round(Math.cos((rot * Math.PI) / 2));
    const sin = Math.round(Math.sin((rot * Math.PI) / 2));
    const base = render.structures.baseY(s);
    const cx = s.x + s.w / 2;
    const cz = s.y + s.h / 2;
    const rate = (spec.stage >= 4 ? 1.8 : 1.1) * (render.quality === 'low' ? 0.5 : 1);
    const list = tops.map(([x, y, z]) =>
      render.particles.addEmitter({
        x: cx + x * cos + z * sin,
        y: base + y,
        z: cz - x * sin + z * cos,
        kind: spec.stage >= 4 ? 'darkSmoke' : 'smoke',
        rate,
        radius: 0.04,
      }),
    );
    emitters.set(s.id, list);
    count += list.length;
  };
  // Crafted models carry their own chimney anchors: place the smoke again when the models change.
  render.assets.onChange(() => {
    topsByKey.clear();
    for (const id of [...emitters.keys()]) removeSmoke(id);
    for (const s of world.structures.values()) if (classOfKey(s.key) === 'i') addSmoke(s);
  });
  world.onStructures((p) => {
    for (const id of p.del) removeSmoke(id);
    for (const s of p.add) if (classOfKey(s.key) === 'i') addSmoke(s);
    for (const s of p.chg) if (classOfKey(s.key) === 'i' || emitters.has(s.id)) addSmoke(s);
  });
  world.onReset(() => {
    // The renderer already dropped every emitter on reset.
    emitters.clear();
    count = 0;
    for (const s of world.structures.values()) if (classOfKey(s.key) === 'i') addSmoke(s);
  });
}
