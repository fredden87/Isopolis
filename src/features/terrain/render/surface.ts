/**
 * Terrain chunk layers (SPEC 6.2): ground coloured by height and slope with cliffs, animated
 * water with shoreline foam, waterfalls with spray, low-poly trees of several species and
 * rubble debris.
 */
import type { Material } from 'three';
import type { ClientCore } from '@core/client';
import type { ClientWorld } from '@core/client';
import { SURFACE_RUBBLE, WATER_FRESH, WATER_NONE, WATER_SALT } from '@core/grid';
import { HEIGHT_STEP, mixColor, shade, terrainDiagonal, type ChunkContext, type Emitter, type GeoBuilder, type V3 } from '@core/render';
import { hash01 } from '@core/tick';

type Geometry = ReturnType<GeoBuilder['build']>;

const GRASS_LUSH = 0x67a64c;
const GRASS_MID = 0x8db35b;
const GRASS_DRY = 0xa9a66f;
const ALPINE = 0x948d7d;
const SNOW = 0xeef2f4;
const ROCK = 0x847a6b;
const CLIFF = 0x6f6558;
const SAND = 0xdcc893;
const WET_SAND = 0xbfae7e;
const BED_DEEP = 0x3f5e5c;
const RUBBLE_GROUND = 0x7b7266;
const FOREST_FLOOR = 0x4f7a39;
const SKIRT = 0x5b4b3a;

function groundColor(world: ClientWorld, x: number, y: number): number {
  const i = world.idx(x, y);
  const lo = world.tileMinH(i);
  const slope = world.tileMaxH(i) - lo;
  const jitter = 0.95 + hash01(x, y, 3) * 0.1;
  if (world.isWater(i)) {
    const depth = (world.waterLevel.data[i] ?? 0) - lo;
    return shade(mixColor(WET_SAND, BED_DEEP, Math.max(0, Math.min(1, (depth - 1) / 3))), jitter);
  }
  if ((world.surface.data[i] ?? 0) === SURFACE_RUBBLE) return shade(RUBBLE_GROUND, jitter);
  const above = lo - world.seaLevel;
  let c: number;
  if (above < 8) c = mixColor(GRASS_LUSH, GRASS_MID, Math.max(0, above) / 8);
  else if (above < 15) c = mixColor(GRASS_MID, GRASS_DRY, (above - 8) / 7);
  else if (above < 20) c = mixColor(GRASS_DRY, ALPINE, (above - 15) / 5);
  else c = mixColor(ALPINE, SNOW, Math.min(1, (above - 20) / 4));
  if (above <= 0 || (above <= 1 && world.nearWater(x, y, 1, WATER_SALT))) c = SAND;
  else if (above <= 1 && world.nearWater(x, y, 1, WATER_FRESH)) c = mixColor(c, SAND, 0.45);
  if ((world.trees.data[i] ?? 0) > 0) c = mixColor(c, FOREST_FLOOR, 0.2 + (world.trees.data[i] ?? 0) * 0.08);
  if (slope >= 2) c = mixColor(c, CLIFF, 0.85);
  else if (slope === 1) c = mixColor(c, ROCK, above > 12 ? 0.35 : 0.08);
  return shade(c, jitter);
}

function buildSurface(ctx: ChunkContext): Geometry | null {
  const g = ctx.geo();
  const world = ctx.world;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const hNW = ctx.cornerY(x, y);
      const hNE = ctx.cornerY(x + 1, y);
      const hSW = ctx.cornerY(x, y + 1);
      const hSE = ctx.cornerY(x + 1, y + 1);
      const a: V3 = [x, hNW, y];
      const b: V3 = [x + 1, hNE, y];
      const c: V3 = [x + 1, hSE, y + 1];
      const d: V3 = [x, hSW, y + 1];
      const color = groundColor(world, x, y);
      // Two slightly different tones per tile give the ground a faceted, hand-painted look.
      const second = shade(color, 0.97);
      if (terrainDiagonal(hNW, hNE, hSW, hSE)) {
        g.tri(a, d, c, color);
        g.tri(a, c, b, second);
      } else {
        g.tri(a, d, b, color);
        g.tri(b, d, c, second);
      }
    }
  }
  // Earth skirt along the map edge so the world reads as a solid block.
  const size = world.size;
  const base = -1.4;
  const band = (top: number, bottom: number): number => mixColor(SKIRT, 0x3e3328, Math.max(0, Math.min(1, (top - bottom) / 4)));
  for (let x = ctx.x0; x < ctx.x1; x++) {
    if (ctx.y0 === 0) {
      const l = ctx.cornerY(x, 0);
      const r = ctx.cornerY(x + 1, 0);
      g.quad([x + 1, base, 0], [x, base, 0], [x, l, 0], [x + 1, r, 0], band(Math.max(l, r), base));
    }
    if (ctx.y1 === size) {
      const l = ctx.cornerY(x, size);
      const r = ctx.cornerY(x + 1, size);
      g.quad([x, base, size], [x + 1, base, size], [x + 1, r, size], [x, l, size], band(Math.max(l, r), base));
    }
  }
  for (let y = ctx.y0; y < ctx.y1; y++) {
    if (ctx.x0 === 0) {
      const t = ctx.cornerY(0, y);
      const b = ctx.cornerY(0, y + 1);
      g.quad([0, base, y], [0, base, y + 1], [0, b, y + 1], [0, t, y], shade(band(Math.max(t, b), base), 0.85));
    }
    if (ctx.x1 === size) {
      const t = ctx.cornerY(size, y);
      const b = ctx.cornerY(size, y + 1);
      g.quad([size, base, y + 1], [size, base, y], [size, t, y], [size, b, y + 1], shade(band(Math.max(t, b), base), 0.85));
    }
  }
  return g.isEmpty ? null : g.build();
}

// ------------------------------------------------------------------ water

const SEA_DEEP = 0x245c97;
const SEA_SHALLOW = 0x3f92bd;
const FRESH_DEEP = 0x2f7fb0;
const FRESH_SHALLOW = 0x5aaec9;
const FOAM = 0xeaf6fa;
const FALL = 0xd2ecf7;

const waterY = (world: ClientWorld, i: number): number => (world.waterLevel.data[i] ?? 0) * HEIGHT_STEP - 0.05;

function buildWater(ctx: ChunkContext): Geometry | null {
  const g = ctx.geo();
  const world = ctx.world;
  const size = world.size;
  const foamW = 0.16;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = world.idx(x, y);
      const w = world.water.data[i] ?? WATER_NONE;
      if (w === WATER_NONE) continue;
      const h = waterY(world, i);
      const depth = (world.waterLevel.data[i] ?? 0) - world.tileMinH(i);
      const t = Math.max(0, Math.min(1, (depth - 1) / 3));
      const base = w === WATER_SALT ? mixColor(SEA_SHALLOW, SEA_DEEP, t) : mixColor(FRESH_SHALLOW, FRESH_DEEP, t);
      g.quad([x, h, y], [x, h, y + 1], [x + 1, h, y + 1], [x + 1, h, y], shade(base, 0.96 + hash01(x, y, 9) * 0.08));
      // Shoreline foam: a bright strip along each edge that meets dry land.
      const f = h + 0.006;
      if (y > 0 && !world.isWater(i - size)) g.quad([x, f, y], [x, f, y + foamW], [x + 1, f, y + foamW], [x + 1, f, y], FOAM);
      if (y < size - 1 && !world.isWater(i + size)) g.quad([x, f, y + 1 - foamW], [x, f, y + 1], [x + 1, f, y + 1], [x + 1, f, y + 1 - foamW], FOAM);
      if (x > 0 && !world.isWater(i - 1)) g.quad([x, f, y], [x, f, y + 1], [x + foamW, f, y + 1], [x + foamW, f, y], FOAM);
      if (x < size - 1 && !world.isWater(i + 1)) g.quad([x + 1 - foamW, f, y], [x + 1 - foamW, f, y + 1], [x + 1, f, y + 1], [x + 1, f, y], FOAM);
      // Water face on the map edge, so the sea reads as a volume.
      const deep = shade(base, 0.7);
      if (y === 0) g.quad([x + 1, -1.4, 0], [x, -1.4, 0], [x, h, 0], [x + 1, h, 0], deep);
      if (y === size - 1) g.quad([x, -1.4, size], [x + 1, -1.4, size], [x + 1, h, size], [x, h, size], deep);
      if (x === 0) g.quad([0, -1.4, y], [0, -1.4, y + 1], [0, h, y + 1], [0, h, y], shade(deep, 0.9));
      if (x === size - 1) g.quad([size, -1.4, y + 1], [size, -1.4, y], [size, h, y], [size, h, y + 1], shade(deep, 0.9));
    }
  }
  return g.isEmpty ? null : g.build();
}

/** Calls fn for every waterfall edge: fresh tile i flows over its edge `dir` into lower water. */
function forEachFall(world: ClientWorld, x0: number, y0: number, x1: number, y1: number, fn: (x: number, y: number, dir: number, top: number, bottom: number) => void): void {
  const size = world.size;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = world.idx(x, y);
      if ((world.water.data[i] ?? 0) === WATER_NONE) continue;
      const top = waterY(world, i);
      const check = (n: number, dir: number): void => {
        if ((world.water.data[n] ?? 0) === WATER_NONE) return;
        const bottom = waterY(world, n);
        if (bottom < top - 0.01) fn(x, y, dir, top, bottom);
      };
      if (y > 0) check(i - size, 0);
      if (x < size - 1) check(i + 1, 1);
      if (y < size - 1) check(i + size, 2);
      if (x > 0) check(i - 1, 3);
    }
  }
}

function buildFalls(ctx: ChunkContext): Geometry | null {
  const g = ctx.geo();
  forEachFall(ctx.world, ctx.x0, ctx.y0, ctx.x1, ctx.y1, (x, y, dir, top, bottom) => {
    const f = 0.18;
    if (dir === 0) {
      g.quad([x, bottom, y], [x + 1, bottom, y], [x + 1, top, y], [x, top, y], FALL);
      g.quad([x, bottom + 0.01, y - f], [x, bottom + 0.01, y], [x + 1, bottom + 0.01, y], [x + 1, bottom + 0.01, y - f], FOAM);
    } else if (dir === 2) {
      g.quad([x + 1, bottom, y + 1], [x, bottom, y + 1], [x, top, y + 1], [x + 1, top, y + 1], FALL);
      g.quad([x, bottom + 0.01, y + 1], [x, bottom + 0.01, y + 1 + f], [x + 1, bottom + 0.01, y + 1 + f], [x + 1, bottom + 0.01, y + 1], FOAM);
    } else if (dir === 1) {
      g.quad([x + 1, bottom, y], [x + 1, bottom, y + 1], [x + 1, top, y + 1], [x + 1, top, y], FALL);
      g.quad([x + 1, bottom + 0.01, y], [x + 1, bottom + 0.01, y + 1], [x + 1 + f, bottom + 0.01, y + 1], [x + 1 + f, bottom + 0.01, y], FOAM);
    } else {
      g.quad([x, bottom, y + 1], [x, bottom, y], [x, top, y], [x, top, y + 1], FALL);
      g.quad([x - f, bottom + 0.01, y], [x - f, bottom + 0.01, y + 1], [x, bottom + 0.01, y + 1], [x, bottom + 0.01, y], FOAM);
    }
  });
  return g.isEmpty ? null : g.build();
}

// ------------------------------------------------------------------ trees

type Species = 'pine' | 'fir' | 'oak' | 'birch' | 'poplar';

function species(above: number, r: number): Species {
  if (above > 13) return r < 0.6 ? 'pine' : 'fir';
  if (above > 7) return r < 0.35 ? 'fir' : r < 0.55 ? 'pine' : r < 0.85 ? 'oak' : 'birch';
  return r < 0.45 ? 'oak' : r < 0.65 ? 'birch' : r < 0.85 ? 'poplar' : 'fir';
}

function tree(g: GeoBuilder, px: number, ground: number, pz: number, kind: Species, s: number, tone: number): void {
  switch (kind) {
    case 'pine': {
      const green = mixColor(0x24523a, 0x356b45, tone);
      g.cylinder(px, ground, pz, 0.03 * s, 0.2 * s, 0x5e4330, { segments: 4 });
      g.cylinder(px, ground + 0.12 * s, pz, 0.16 * s, 0.3 * s, green, { segments: 6, rTop: 0 });
      g.cylinder(px, ground + 0.3 * s, pz, 0.12 * s, 0.28 * s, shade(green, 1.08), { segments: 6, rTop: 0 });
      g.cylinder(px, ground + 0.47 * s, pz, 0.08 * s, 0.24 * s, shade(green, 1.16), { segments: 5, rTop: 0 });
      break;
    }
    case 'fir': {
      const green = mixColor(0x2f6340, 0x44804a, tone);
      g.cylinder(px, ground, pz, 0.035 * s, 0.14 * s, 0x6b4a2f, { segments: 4 });
      g.cylinder(px, ground + 0.1 * s, pz, 0.22 * s, 0.34 * s, green, { segments: 7, rTop: 0 });
      g.cylinder(px, ground + 0.3 * s, pz, 0.15 * s, 0.3 * s, shade(green, 1.1), { segments: 6, rTop: 0 });
      break;
    }
    case 'oak': {
      const green = mixColor(0x4f8a3c, 0x75a347, tone);
      g.cylinder(px, ground, pz, 0.045 * s, 0.2 * s, 0x6e4c30, { segments: 4 });
      g.cylinder(px, ground + 0.16 * s, pz, 0.2 * s, 0.14 * s, shade(green, 0.92), { segments: 6, rTop: 0.24 * s });
      g.cylinder(px, ground + 0.3 * s, pz, 0.24 * s, 0.1 * s, green, { segments: 6, rTop: 0.17 * s });
      g.cylinder(px, ground + 0.4 * s, pz, 0.17 * s, 0.09 * s, shade(green, 1.1), { segments: 6, rTop: 0 });
      break;
    }
    case 'birch': {
      const green = mixColor(0x86b85a, 0xa3c766, tone);
      g.cylinder(px, ground, pz, 0.025 * s, 0.32 * s, 0xe6e1d4, { segments: 4 });
      g.cylinder(px, ground + 0.22 * s, pz, 0.12 * s, 0.2 * s, green, { segments: 5, rTop: 0.1 * s });
      g.cylinder(px, ground + 0.42 * s, pz, 0.1 * s, 0.14 * s, shade(green, 1.08), { segments: 5, rTop: 0 });
      break;
    }
    default: {
      const green = mixColor(0x4a8a3e, 0x62a04a, tone);
      g.cylinder(px, ground, pz, 0.03 * s, 0.12 * s, 0x6b4a2f, { segments: 4 });
      g.cylinder(px, ground + 0.1 * s, pz, 0.09 * s, 0.5 * s, green, { segments: 5, rTop: 0.04 * s });
      break;
    }
  }
}

function buildTrees(ctx: ChunkContext, maxPerTile: number): Geometry | null {
  const g = ctx.geo();
  const world = ctx.world;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = world.idx(x, y);
      const n = Math.min(maxPerTile, world.trees.data[i] ?? 0);
      if (n === 0 || (world.surface.data[i] ?? 0) !== 0 || world.isWater(i)) continue;
      const hNW = ctx.cornerY(x, y);
      const hNE = ctx.cornerY(x + 1, y);
      const hSW = ctx.cornerY(x, y + 1);
      const hSE = ctx.cornerY(x + 1, y + 1);
      const above = world.tileMinH(i) - world.seaLevel;
      for (let k = 0; k < n; k++) {
        const u = 0.18 + hash01(x, y, 20 + k) * 0.64;
        const v = 0.18 + hash01(x, y, 40 + k) * 0.64;
        const ground = hNW * (1 - u) * (1 - v) + hNE * u * (1 - v) + hSW * (1 - u) * v + hSE * u * v - 0.01;
        const s = 0.7 + hash01(x, y, 60 + k) * 0.6;
        tree(g, x + u, ground, y + v, species(above, hash01(x, y, 80 + k)), s, hash01(x, y, 90 + k));
      }
    }
  }
  return g.isEmpty ? null : g.build();
}

// ------------------------------------------------------------------ rubble

const DEBRIS = [0x8b8378, 0x9a8f80, 0x6e655b, 0xa3543c, 0x7a5a3a, 0xb7ada0];

function buildRubble(ctx: ChunkContext): Geometry | null {
  const g = ctx.geo();
  const world = ctx.world;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = world.idx(x, y);
      if ((world.surface.data[i] ?? 0) !== SURFACE_RUBBLE || world.isWater(i)) continue;
      ctx.tileQuad(g, x, y, shade(RUBBLE_GROUND, 0.9), 0.012, 0.06);
      const base = ctx.tileY(x, y);
      const pieces = 5 + Math.floor(hash01(x, y, 101) * 4);
      for (let k = 0; k < pieces; k++) {
        const u = 0.15 + hash01(x, y, 110 + k) * 0.7;
        const v = 0.15 + hash01(x, y, 130 + k) * 0.7;
        const sz = 0.05 + hash01(x, y, 150 + k) * 0.12;
        const col = DEBRIS[Math.floor(hash01(x, y, 170 + k) * DEBRIS.length)] ?? DEBRIS[0]!;
        if (hash01(x, y, 190 + k) < 0.55) g.box(x + u - sz / 2, base, y + v - sz / 2, sz, sz * (0.4 + hash01(x, y, 210 + k)), sz * 0.8, col);
        else g.pyramid(x + u, base, y + v, sz * 1.4, sz * 1.1, sz * 1.2, col);
      }
      // A broken beam lying across the heap.
      if (hash01(x, y, 230) < 0.6) {
        const along = hash01(x, y, 231) < 0.5;
        const len = 0.45 + hash01(x, y, 232) * 0.25;
        if (along) g.box(x + 0.5 - len / 2, base + 0.02, y + 0.35 + hash01(x, y, 233) * 0.3, len, 0.04, 0.05, 0x5d4a37);
        else g.box(x + 0.35 + hash01(x, y, 233) * 0.3, base + 0.02, y + 0.5 - len / 2, 0.05, 0.04, len, 0x5d4a37);
      }
    }
  }
  return g.isEmpty ? null : g.build();
}

// ------------------------------------------------------------------ animated materials

/**
 * Adds a time uniform and shader snippets to a city material (keeping night glow, overlay
 * tinting and the underground fade). `vIsoY` carries the world height to the fragment shader.
 */
function animate(material: Material, time: { value: number }, key: string, vertex: string, fragment: string): void {
  const base = material.onBeforeCompile.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    shader.uniforms['uTime'] = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vIsoY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvIsoY = (modelMatrix * vec4(transformed, 1.0)).y;\n${vertex}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vIsoY;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${fragment}`);
  };
  const baseKey = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${baseKey()}:${key}`;
}

const WATER_VERTEX = `transformed.y += (sin(transformed.x * 1.9 + uTime * 1.4) + cos(transformed.z * 2.3 + uTime * 1.1)) * 0.012;`;
const WATER_FRAGMENT = `{
  float shimmer = sin(vWorldXZ.x * 4.1 + uTime * 1.6) * sin(vWorldXZ.y * 3.3 - uTime * 1.25);
  diffuseColor.rgb += vec3(0.03, 0.035, 0.04) * shimmer;
  float lum = dot(diffuseColor.rgb, vec3(0.333));
  float foam = smoothstep(0.45, 0.8, lum);
  diffuseColor.rgb += foam * 0.09 * sin(uTime * 2.6 + vWorldXZ.x * 2.2 + vWorldXZ.y * 1.7);
}`;
const FALLS_FRAGMENT = `{
  float stripe = 0.5 + 0.5 * sin(vIsoY * 30.0 + uTime * 11.0 + (vWorldXZ.x + vWorldXZ.y) * 5.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), stripe * 0.4);
}`;

/** Registers the terrain chunk layers and the waterfall spray. */
export function registerTerrainRender(client: ClientCore): void {
  const render = client.render;
  const world = client.world;
  render.chunks.register({
    id: 'terrain.surface',
    pass: 'surface',
    deps: ['heights', 'water', 'waterLevel', 'surface', 'trees'],
    build: buildSurface,
    receiveShadow: true,
  });
  const waterMaterial = render.makeMaterial({ transparent: true, opacity: 0.84, depthWrite: false });
  animate(waterMaterial, render.uniforms.uTime, 'water', WATER_VERTEX, WATER_FRAGMENT);
  render.chunks.register({
    id: 'terrain.water',
    pass: 'surface',
    deps: ['heights', 'water', 'waterLevel'],
    build: buildWater,
    material: waterMaterial,
    receiveShadow: true,
    renderOrder: 2,
  });
  const fallsMaterial = render.makeMaterial({ transparent: true, opacity: 0.9, doubleSide: true, depthWrite: false });
  animate(fallsMaterial, render.uniforms.uTime, 'falls', '', FALLS_FRAGMENT);
  render.chunks.register({
    id: 'terrain.falls',
    pass: 'surface',
    deps: ['water', 'waterLevel'],
    build: buildFalls,
    material: fallsMaterial,
    renderOrder: 3,
  });
  let maxTrees = render.quality === 'low' ? 1 : 3;
  render.chunks.register({
    id: 'terrain.trees',
    pass: 'surface',
    deps: ['heights', 'trees', 'surface', 'water'],
    build: (ctx) => buildTrees(ctx, maxTrees),
    castShadow: true,
  });
  render.onQuality((q) => {
    const next = q === 'low' ? 1 : 3;
    if (next === maxTrees) return;
    maxTrees = next;
    render.chunks.invalidate('terrain.trees');
  });
  render.chunks.register({
    id: 'terrain.rubble',
    pass: 'surface',
    deps: ['heights', 'surface'],
    build: buildRubble,
    castShadow: true,
  });

  // Waterfall spray: emitters at the foot of each fall, rebuilt when the water changes.
  let spray: Emitter[] = [];
  let sprayDirty = true;
  let sinceCheck = 0;
  const rebuildSpray = (): void => {
    for (const e of spray) render.particles.removeEmitter(e);
    spray = [];
    if (world.size === 0) return;
    forEachFall(world, 0, 0, world.size, world.size, (x, y, dir, _top, bottom) => {
      if (spray.length >= 80) return;
      const ex = dir === 1 ? x + 1.05 : dir === 3 ? x - 0.05 : x + 0.5;
      const ez = dir === 2 ? y + 1.05 : dir === 0 ? y - 0.05 : y + 0.5;
      spray.push(render.particles.addEmitter({ x: ex, y: bottom + 0.05, z: ez, kind: 'spray', rate: 4, radius: 0.35 }));
    });
  };
  world.onReset(() => {
    // The renderer drops every emitter on a reset; forget ours and rebuild.
    spray = [];
    sprayDirty = true;
  });
  world.onLayer((id) => {
    if (id === 'water' || id === 'waterLevel') sprayDirty = true;
  });
  render.onFrame((dt) => {
    sinceCheck += dt;
    if (!sprayDirty || sinceCheck < 0.5) return;
    sinceCheck = 0;
    sprayDirty = false;
    rebuildSpray();
  });
}
