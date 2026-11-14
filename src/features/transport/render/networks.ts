/**
 * Network chunk layers: roads with lane markings and street lights, highways with a
 * median, on-ramps, rail with sleepers, level crossings, the three bridge types and
 * tunnel portals (surface pass); subway tubes, bores and stations (underground pass).
 */
import type { ClientCore, ClientWorld } from '@core/client';
import { GLOW, HEIGHT_STEP, MATERIAL, SIGNAL, TRANSPORT, assetUrls, shade, type ChunkContext, type GeoBuilder, type MeshAsset } from '@core/render';
import { hash01 } from '@core/tick';
import { tunnelAlongY, tunnelNet, TUNNEL_RAIL } from '../config';
import { TRANSPORT_DEFS, TRANSPORT_LAYERS, TRANSPORT_TUNNEL_LAYER } from '../contracts';
import { layerData } from '../rules';
import {
  bridgeDeck,
  connections,
  DX,
  DZ,
  NET_CROSSING,
  NET_HIGHWAY,
  NET_NONE,
  NET_RAIL,
  NET_RAMP,
  NET_ROAD,
  netAt,
  rectOn,
  samplerAt,
  type BridgeInfo,
  type Sampler,
} from './shape';

const ASPHALT = TRANSPORT.asphalt;
const HW_ASPHALT = TRANSPORT.highway;
const SIDEWALK = TRANSPORT.sidewalk;
const CURB = TRANSPORT.curb;
const LINE = TRANSPORT.line;
const WHITE = TRANSPORT.marking;
const MEDIAN = TRANSPORT.median;
const BALLAST = TRANSPORT.ballast;
const SLEEPER = TRANSPORT.sleeper;
const STEEL = TRANSPORT.rail;
const POLE = TRANSPORT.pole;
const LAMP = GLOW.lens;
const LAMP_GLOW = GLOW.lamp;
const POOL_GLOW = GLOW.pool;
const CONCRETE = MATERIAL.concrete;
const DARK = TRANSPORT.tunnel;

const L_WALK = 0.012;
const L_ROAD = 0.022;
const L_MARK = 0.03;

/** A box whose bottom follows the sampler and whose top is `h` higher (for slopes and decks). */
function slab(g: GeoBuilder, S: Sampler, x: number, y: number, u0: number, v0: number, u1: number, v1: number, lift: number, h: number, color: number, glow = 0): void {
  const p = (u: number, v: number, l: number): [number, number, number] => [x + u, S(u, v) + l, y + v];
  const b = lift;
  const t = lift + h;
  rectOn(g, S, x, y, u0, v0, u1, v1, t, shade(color, 1.06), 0);
  g.quad(p(u1, v0, b), p(u0, v0, b), p(u0, v0, t), p(u1, v0, t), shade(color, 0.86), glow);
  g.quad(p(u0, v1, b), p(u1, v1, b), p(u1, v1, t), p(u0, v1, t), color, glow);
  g.quad(p(u1, v1, b), p(u1, v0, b), p(u1, v0, t), p(u1, v1, t), shade(color, 0.92), glow);
  g.quad(p(u0, v0, b), p(u0, v1, b), p(u0, v1, t), p(u0, v0, t), shade(color, 0.8), glow);
}

/** Rectangle covering the arm toward direction d: across [a, b], along [s0, s1] measured from the centre (0) to the edge (0.5). */
function arm(d: number, a: number, b: number, s0: number, s1: number): [number, number, number, number] {
  switch (d) {
    case 0: // north: v decreases
      return [a, 0.5 - s1, b, 0.5 - s0];
    case 1: // east
      return [0.5 + s0, a, 0.5 + s1, b];
    case 2: // south
      return [a, 0.5 + s0, b, 0.5 + s1];
    default: // west
      return [0.5 - s1, a, 0.5 - s0, b];
  }
}

function bits(mask: number): number {
  return (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + ((mask >> 3) & 1);
}

/** Built models of this slice (tools/blender/assets/transport), by file. */
const MODEL_FILES = import.meta.glob('./models/*.glb', { query: '?gz', import: 'default', eager: true });
/** The crafted street furniture of the network layer (tools/blender/assets/transport/furniture.py). */
const FURNITURE = ['streetLight', 'highwayLight', 'crossingGate', 'bridgePier', 'bridgeRail', 'portalRoad', 'portalRail'];

/** Looks up a crafted piece; null = draw the procedural one. Set while the surface layer builds. */
let furniture: ((name: string) => MeshAsset | null) | null = null;
const piece = (name: string): MeshAsset | null => furniture?.(`transport/${name}`) ?? null;

/** Quarter turns that take a model's +X to the direction (dx, dz). */
function turnTo(dx: number, dz: number): number {
  return Math.atan2(-dz, dx) / (Math.PI / 2);
}

function streetLight(g: GeoBuilder, S: Sampler, x: number, y: number, u: number, v: number, du: number, dv: number, tall = 0.42): void {
  const base = S(u, v);
  const px = x + u;
  const pz = y + v;
  const crafted = piece('streetLight');
  if (crafted) {
    // The arm of the model reaches along +X: turn it over the road.
    g.asset(crafted, { at: [px, base, pz], turn: turnTo(du, dv), scale: tall / 0.42 });
    return;
  }
  g.box(px - 0.014, base, pz - 0.014, 0.028, tall, 0.028, POLE);
  // Arm reaching over the road and the lamp head.
  const ax = px + du * 0.1;
  const az = pz + dv * 0.1;
  g.box(Math.min(px, ax) - 0.01, base + tall - 0.02, Math.min(pz, az) - 0.01, Math.abs(ax - px) + 0.02, 0.02, Math.abs(az - pz) + 0.02, POLE);
  g.box(ax - 0.035, base + tall - 0.045, az - 0.035, 0.07, 0.03, 0.07, LAMP, { glow: LAMP_GLOW, top: POLE });
}

function lightPool(g: GeoBuilder, S: Sampler, x: number, y: number, u: number, v: number, color: number): void {
  const r = 0.16;
  rectOn(g, S, x, y, Math.max(0.02, u - r), Math.max(0.02, v - r), Math.min(0.98, u + r), Math.min(0.98, v + r), L_ROAD + 0.003, color, POOL_GLOW);
}

function drawRoad(g: GeoBuilder, S: Sampler, x: number, y: number, mask: number, lights: boolean, ramp: number, curbs = true): void {
  const a = 0.16;
  const b = 0.84;
  rectOn(g, S, x, y, 0, 0, 1, 1, L_WALK, SIDEWALK);
  // Curbs on the open sides.
  for (let d = 0; d < 4 && curbs; d++) {
    if (mask & (1 << d)) continue;
    const [u0, v0, u1, v1] = arm(d, 0.0, 1.0, 0.33, 0.36);
    slab(g, S, x, y, u0, v0, u1, v1, L_WALK, 0.018, CURB);
  }
  rectOn(g, S, x, y, a, a, b, b, L_ROAD, ASPHALT);
  for (let d = 0; d < 4; d++) {
    if (!(mask & (1 << d))) continue;
    const [u0, v0, u1, v1] = arm(d, a, b, 0.34, 0.5);
    rectOn(g, S, x, y, u0, v0, u1, v1, L_ROAD, ASPHALT);
  }
  const n = bits(mask);
  const straightNS = mask === 5;
  const straightEW = mask === 10;
  if (straightNS || straightEW) {
    const d = straightNS ? 0 : 1;
    for (const [s0, s1] of [
      [0.06, 0.22],
      [0.32, 0.44],
    ] as const) {
      for (const dd of [d, d + 2]) {
        const [u0, v0, u1, v1] = arm(dd, 0.49, 0.51, s0, s1);
        rectOn(g, S, x, y, u0, v0, u1, v1, L_MARK, LINE);
      }
    }
  } else if (n === 1 || n === 2) {
    for (let d = 0; d < 4; d++) {
      if (!(mask & (1 << d))) continue;
      const [u0, v0, u1, v1] = arm(d, 0.49, 0.51, 0.04, 0.44);
      rectOn(g, S, x, y, u0, v0, u1, v1, L_MARK, LINE);
    }
  } else if (n >= 3) {
    // Zebra crossings on every arm of a junction.
    for (let d = 0; d < 4; d++) {
      if (!(mask & (1 << d))) continue;
      for (let k = 0; k < 5; k++) {
        const c0 = a + 0.04 + k * 0.13;
        const [u0, v0, u1, v1] = arm(d, c0, c0 + 0.07, 0.36, 0.47);
        rectOn(g, S, x, y, u0, v0, u1, v1, L_MARK, WHITE);
      }
    }
  }
  if (ramp >= 0) {
    // Chevron pointing toward the highway.
    const tipD = ramp;
    for (const off of [0.0, 0.16]) {
      const [u0, v0, u1, v1] = arm(tipD, 0.3, 0.7, 0.06 + off, 0.1 + off);
      rectOn(g, S, x, y, u0, v0, u1, v1, L_MARK, WHITE);
    }
  }
  if (lights && n <= 2 && ramp < 0 && hash01(x, y, 7) < 0.55) {
    if (straightNS) {
      streetLight(g, S, x, y, 0.07, 0.5, 1, 0);
      lightPool(g, S, x, y, 0.32, 0.5, ASPHALT);
    } else if (straightEW) {
      streetLight(g, S, x, y, 0.5, 0.07, 0, 1);
      lightPool(g, S, x, y, 0.5, 0.32, ASPHALT);
    } else {
      streetLight(g, S, x, y, 0.07, 0.07, 1, 1);
      lightPool(g, S, x, y, 0.3, 0.3, ASPHALT);
    }
  }
}

function drawHighway(g: GeoBuilder, S: Sampler, x: number, y: number, mask: number, lights: boolean): void {
  rectOn(g, S, x, y, 0, 0, 1, 1, L_ROAD, HW_ASPHALT);
  const straightNS = mask === 5 || mask === 1 || mask === 4;
  const straightEW = mask === 10 || mask === 2 || mask === 8 || mask === 0;
  // Shoulders and solid edge lines on the open sides.
  for (let d = 0; d < 4; d++) {
    if (mask & (1 << d)) continue;
    const [u0, v0, u1, v1] = arm(d, 0, 1, 0.44, 0.5);
    rectOn(g, S, x, y, u0, v0, u1, v1, L_ROAD + 0.002, TRANSPORT.shoulder);
    const [a0, b0, a1, b1] = arm(d, 0.04, 0.96, 0.415, 0.43);
    rectOn(g, S, x, y, a0, b0, a1, b1, L_MARK, WHITE);
  }
  if (straightNS || straightEW) {
    const d = straightNS ? 0 : 1;
    for (const lane of [0.27, 0.73]) {
      for (const [s0, s1] of [
        [0.05, 0.2],
        [0.32, 0.47],
      ] as const) {
        for (const dd of [d, d + 2]) {
          const [u0, v0, u1, v1] = arm(dd, lane - 0.012, lane + 0.012, s0, s1);
          rectOn(g, S, x, y, u0, v0, u1, v1, L_MARK, WHITE);
        }
      }
    }
  }
  // Median barrier toward every connected side.
  const used = mask === 0 ? 10 : mask;
  slab(g, S, x, y, 0.47, 0.47, 0.53, 0.53, L_ROAD, 0.07, MEDIAN);
  for (let d = 0; d < 4; d++) {
    if (!(used & (1 << d))) continue;
    const [u0, v0, u1, v1] = arm(d, 0.47, 0.53, 0.0, 0.5);
    slab(g, S, x, y, u0, v0, u1, v1, L_ROAD, 0.07, MEDIAN);
  }
  if (lights && (straightNS || straightEW) && (x + y) % 2 === 0) {
    const base = S(0.5, 0.5) + L_ROAD + 0.07;
    const mast = piece('highwayLight');
    // The arms of the model reach along X, one over each carriageway.
    if (mast) g.asset(mast, { at: [x + 0.5, base, y + 0.5], turn: straightNS ? 0 : 1 });
    else g.box(x + 0.485, base, y + 0.485, 0.03, 0.55, 0.03, POLE);
    const along = straightNS ? [1, 0] : [0, 1];
    for (const sgn of [-1, 1]) {
      const hx = x + 0.5 + along[0]! * 0.14 * sgn;
      const hz = y + 0.5 + along[1]! * 0.14 * sgn;
      if (!mast) {
        g.box(Math.min(x + 0.5, hx) - 0.01, base + 0.53, Math.min(y + 0.5, hz) - 0.01, Math.abs(hx - x - 0.5) + 0.02, 0.02, Math.abs(hz - y - 0.5) + 0.02, POLE);
        g.box(hx - 0.04, base + 0.5, hz - 0.04, 0.08, 0.03, 0.08, LAMP, { glow: LAMP_GLOW, top: POLE });
      }
      lightPool(g, S, x, y, 0.5 + along[0]! * 0.25 * sgn, 0.5 + along[1]! * 0.25 * sgn, HW_ASPHALT);
    }
  }
}

function drawRail(g: GeoBuilder, S: Sampler, x: number, y: number, mask: number, lift: number): void {
  const used = mask === 0 ? 10 : mask;
  slab(g, S, x, y, 0.27, 0.27, 0.73, 0.73, lift, 0.025, BALLAST);
  for (let d = 0; d < 4; d++) {
    if (!(used & (1 << d))) continue;
    const [u0, v0, u1, v1] = arm(d, 0.27, 0.73, 0.2, 0.5);
    slab(g, S, x, y, u0, v0, u1, v1, lift, 0.025, BALLAST);
    for (const p of [0.06, 0.19, 0.32, 0.45]) {
      const [a0, b0, a1, b1] = arm(d, 0.25, 0.75, p - 0.028, p + 0.028);
      slab(g, S, x, y, a0, b0, a1, b1, lift + 0.025, 0.018, SLEEPER);
    }
    for (const r of [0.37, 0.63]) {
      const [a0, b0, a1, b1] = arm(d, r - 0.014, r + 0.014, 0.0, 0.5);
      slab(g, S, x, y, a0, b0, a1, b1, lift + 0.043, 0.022, STEEL);
    }
  }
  if (bits(used) !== 2 || (used !== 5 && used !== 10)) {
    for (const r of [0.37, 0.63]) {
      slab(g, S, x, y, r - 0.014, 0.35, r + 0.014, 0.65, lift + 0.043, 0.022, STEEL);
      slab(g, S, x, y, 0.35, r - 0.014, 0.65, r + 0.014, lift + 0.043, 0.022, STEEL);
    }
  }
}

function drawCrossing(g: GeoBuilder, S: Sampler, x: number, y: number, roadMask: number, railMask: number): void {
  const roadAlongX = (roadMask & 10) !== 0 || (railMask & 5) !== 0;
  drawRoad(g, S, x, y, roadAlongX ? 10 : 5, false, -1, false);
  // Rails flush with the asphalt.
  for (const r of [0.37, 0.63]) {
    if (roadAlongX) rectOn(g, S, x, y, r - 0.016, 0, r + 0.016, 1, L_MARK, TRANSPORT.crossingBar);
    else rectOn(g, S, x, y, 0, r - 0.016, 1, r + 0.016, L_MARK, TRANSPORT.crossingBar);
  }
  // Barrier posts with warning lamps on two corners.
  const posts: Array<[number, number]> = roadAlongX
    ? [
        [0.16, 0.08],
        [0.84, 0.92],
      ]
    : [
        [0.08, 0.84],
        [0.92, 0.16],
      ];
  const gate = piece('crossingGate');
  for (const [u, v] of posts) {
    const base = S(u, v) + L_WALK;
    if (gate) {
      // The barrier arm of the model points along +X: turn it across the road, toward the tile centre.
      g.asset(gate, { at: [x + u, base, y + v], turn: roadAlongX ? (v < 0.5 ? 3 : 1) : u < 0.5 ? 0 : 2 });
      continue;
    }
    g.box(x + u - 0.02, base, y + v - 0.02, 0.04, 0.24, 0.04, MATERIAL.white);
    g.box(x + u - 0.022, base + 0.08, y + v - 0.022, 0.044, 0.04, 0.044, TRANSPORT.gateBand);
    g.box(x + u - 0.03, base + 0.24, y + v - 0.03, 0.06, 0.04, 0.06, TRANSPORT.gateLamp, { glow: GLOW.red });
  }
}

/** Bridge superstructure for one deck tile. */
function drawBridge(g: GeoBuilder, world: ClientWorld, info: BridgeInfo, x: number, y: number): void {
  const along = info.span.axis;
  const step = along === 'x' ? 1 : world.size;
  const i = world.idx(x, y);
  const k = Math.round((i - info.span.start) / step);
  const len = info.span.length;
  const top = info.y;
  const bed = (world.waterLevel.data[i] ?? 0) * HEIGHT_STEP - 0.9;
  const deckColor = info.type === 1 ? TRANSPORT.deckStone : TRANSPORT.deckSteel;
  // Box in tile-local coordinates where `a` runs along the bridge and `c` across it.
  const box = (a0: number, a1: number, c0: number, c1: number, y0: number, y1: number, color: number, glow = 0): void => {
    if (along === 'x') g.box(x + a0, y0, y + c0, a1 - a0, y1 - y0, c1 - c0, color, glow ? { glow } : {});
    else g.box(x + c0, y0, y + a0, c1 - c0, y1 - y0, a1 - a0, color, glow ? { glow } : {});
  };
  // Double-sided thin strip between two points in the (a, height) plane at cross position c.
  const strip = (a0: number, h0: number, a1: number, h1: number, c: number, w: number, color: number): void => {
    const P = (a: number, h: number, cc: number): [number, number, number] => (along === 'x' ? [x + a, h, y + cc] : [x + cc, h, y + a]);
    const p0 = P(a0, h0 - w / 2, c);
    const p1 = P(a1, h1 - w / 2, c);
    const p2 = P(a1, h1 + w / 2, c);
    const p3 = P(a0, h0 + w / 2, c);
    g.quad(p0, p1, p2, p3, color);
    g.quad(p3, p2, p1, p0, shade(color, 0.85));
  };
  // A pier under the deck at position `a` along the bridge: the crafted pier stretched from the
  // bed to the deck (its cutwaters point up and down stream), else the procedural block.
  const pier = (a: number, y0: number, y1: number, fallback: () => void): void => {
    const crafted = piece('bridgePier');
    if (!crafted || y1 - y0 < 0.05) return fallback();
    g.asset(crafted, { at: along === 'x' ? [x + a, y0, y + 0.5] : [x + 0.5, y0, y + a], turn: along === 'x' ? 0 : 1, stretch: y1 - y0 });
  };
  box(0, 1, 0.02, 0.98, top - 0.13, top - 0.005, deckColor);
  if (info.type === 1) {
    // Causeway: a pier under every tile and low parapets.
    pier(0.5, bed, top - 0.13, () => box(0.38, 0.62, 0.12, 0.88, bed, top - 0.13, CONCRETE));
    const rail = piece('bridgeRail');
    for (const c of [0.04, 0.96]) {
      if (rail) g.asset(rail, { at: along === 'x' ? [x + 0.5, top, y + c] : [x + c, top, y + 0.5], turn: along === 'x' ? 0 : 1 });
      else box(0, 1, c - 0.02, c + 0.02, top, top + 0.07, MATERIAL.concreteLight);
    }
    return;
  }
  if (info.type === 2 || info.type === 0) {
    const steel = info.type === 2 ? TRANSPORT.girderGreen : TRANSPORT.girderBrown;
    const hgt = info.type === 2 ? 0.42 : 0.34;
    if (k === 0 || k === len - 1 || k % 4 === 2) pier(0.5, bed, top - 0.13, () => box(0.35, 0.65, 0.1, 0.9, bed, top - 0.13, CONCRETE));
    for (const c of [0.05, 0.95]) {
      box(0, 1, c - 0.02, c + 0.02, top + hgt - 0.04, top + hgt, steel);
      box(0, 1, c - 0.02, c + 0.02, top, top + 0.04, steel);
      box(0, 0.05, c - 0.02, c + 0.02, top, top + hgt, steel);
      const up = k % 2 === 0;
      strip(0.03, up ? top + 0.02 : top + hgt - 0.02, 0.97, up ? top + hgt - 0.02 : top + 0.02, c, 0.035, steel);
    }
    if (k === len - 1) for (const c of [0.05, 0.95]) box(0.95, 1, c - 0.02, c + 0.02, top, top + hgt, steel);
    box(0, 0.05, 0.05, 0.95, top + hgt - 0.03, top + hgt, steel);
    return;
  }
  // Suspension: two towers and sagging cables.
  const red = TRANSPORT.towerRed;
  const t1 = Math.round((len - 1) / 4);
  const t2 = Math.round((3 * (len - 1)) / 4);
  const towerH = 1.7;
  const cable = (s: number): number => {
    const a = t1 + 0.5;
    const b = t2 + 0.5;
    if (s <= a) return top + 0.12 + ((towerH - 0.12) * s) / Math.max(0.5, a);
    if (s >= b) return top + 0.12 + ((towerH - 0.12) * (len - s)) / Math.max(0.5, len - b);
    const m = (s - a) / Math.max(0.5, b - a);
    return top + towerH - (towerH - 0.35) * 4 * m * (1 - m);
  };
  if (k === t1 || k === t2) {
    pier(0.5, bed, top - 0.13, () => box(0.36, 0.64, 0.1, 0.9, bed, top - 0.13, CONCRETE));
    for (const c of [0.03, 0.97]) box(0.4, 0.6, c - 0.06, c + 0.06, top - 0.13, top + towerH, red);
    box(0.42, 0.58, 0.0, 1.0, top + 1.0, top + 1.1, red);
    box(0.42, 0.58, 0.0, 1.0, top + towerH - 0.1, top + towerH, red);
    for (const c of [0.03, 0.97]) box(0.46, 0.54, c - 0.03, c + 0.03, top + towerH, top + towerH + 0.05, SIGNAL.redBright, GLOW.red);
  }
  for (const c of [0.03, 0.97]) {
    strip(0, cable(k), 1, cable(k + 1), c, 0.03, TRANSPORT.cable);
    const h = cable(k + 0.5);
    if (h > top + 0.1) box(0.49, 0.51, c - 0.008, c + 0.008, top, h, TRANSPORT.cable);
    box(0, 1, c - 0.012, c + 0.012, top, top + 0.06, TRANSPORT.cable);
  }
}

/** Tunnel portal headwall on the side of tile (x, y) that faces direction d. */
function drawPortal(g: GeoBuilder, S: Sampler, x: number, y: number, d: number, hill: number, rail: boolean): void {
  const ground = Math.min(S(0.5, 0.5), S(d === 1 ? 1 : d === 3 ? 0 : 0.5, d === 0 ? 0 : d === 2 ? 1 : 0.5));
  const h = Math.max(0.6, hill - ground + 0.12);
  const open = 0.42;
  const crafted = piece(rail ? 'portalRail' : 'portalRoad');
  if (crafted) {
    // The model's mouth looks along +Z; it stands on the tile edge of direction d (0 north,
    // 1 east, 2 south, 3 west) and looks back into the tile.
    const at: [number, number, number] = d === 0 ? [x + 0.5, ground - 0.05, y] : d === 2 ? [x + 0.5, ground - 0.05, y + 1] : d === 1 ? [x + 1, ground - 0.05, y + 0.5] : [x, ground - 0.05, y + 0.5];
    const turn = d === 0 ? 0 : d === 2 ? 2 : d === 1 ? 3 : 1;
    // The headwall is one unit tall and stretches up the hillside; the mouth keeps its size.
    g.asset(crafted, { at, turn, stretch: h });
    g.asset(crafted, { at: [at[0], ground, at[2]], turn, node: 'mouth' });
    return;
  }
  const color = TRANSPORT.portal;
  const t = 0.16;
  const w0 = rail ? 0.25 : 0.18;
  const w1 = rail ? 0.75 : 0.82;
  switch (d) {
    case 0:
      g.box(x - 0.02, ground - 0.05, y - t / 2, 1.04, h, t, color);
      g.box(x + w0, ground, y + t / 2, w1 - w0, open, 0.012, DARK);
      g.box(x - 0.02, ground + h - 0.06, y + t / 2, 1.04, 0.06, 0.03, shade(color, 0.8));
      break;
    case 2:
      g.box(x - 0.02, ground - 0.05, y + 1 - t / 2, 1.04, h, t, color);
      g.box(x + w0, ground, y + 1 - t / 2 - 0.012, w1 - w0, open, 0.012, DARK);
      g.box(x - 0.02, ground + h - 0.06, y + 1 - t / 2 - 0.03, 1.04, 0.06, 0.03, shade(color, 0.8));
      break;
    case 1:
      g.box(x + 1 - t / 2, ground - 0.05, y - 0.02, t, h, 1.04, color);
      g.box(x + 1 - t / 2 - 0.012, ground, y + w0, 0.012, open, w1 - w0, DARK);
      g.box(x + 1 - t / 2 - 0.03, ground + h - 0.06, y - 0.02, 0.03, 0.06, 1.04, shade(color, 0.8));
      break;
    default:
      g.box(x - t / 2, ground - 0.05, y - 0.02, t, h, 1.04, color);
      g.box(x + t / 2, ground, y + w0, 0.012, open, w1 - w0, DARK);
      g.box(x + t / 2, ground + h - 0.06, y - 0.02, 0.03, 0.06, 1.04, shade(color, 0.8));
  }
}

function buildSurface(ctx: ChunkContext, lights: () => boolean): ReturnType<GeoBuilder['build']> | null {
  const world = ctx.world;
  const g = ctx.geo();
  const cache = new Map<number, BridgeInfo | null>();
  const tun = layerData(world, TRANSPORT_TUNNEL_LAYER);
  const withLights = lights();
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = world.idx(x, y);
      if (tun[i]) continue;
      const net = netAt(world, i);
      if (net === NET_NONE) continue;
      const S = samplerAt(world, x, y, cache);
      const bridge = bridgeDeck(world, i, cache);
      if (bridge) drawBridge(g, world, bridge, x, y);
      if (net === NET_ROAD) drawRoad(g, S, x, y, connections(world, x, y, false), withLights, -1);
      else if (net === NET_RAMP) {
        const mask = connections(world, x, y, false);
        let hw = -1;
        for (let d = 0; d < 4; d++) {
          const xx = x + DX[d]!;
          const yy = y + DZ[d]!;
          if (world.inBounds(xx, yy) && netAt(world, world.idx(xx, yy)) === NET_HIGHWAY) hw = d;
        }
        drawRoad(g, S, x, y, mask, false, hw);
      } else if (net === NET_HIGHWAY) drawHighway(g, S, x, y, connections(world, x, y, false), withLights);
      else if (net === NET_RAIL) drawRail(g, S, x, y, connections(world, x, y, true), bridge ? 0.0 : 0.012);
      else if (net === NET_CROSSING) drawCrossing(g, S, x, y, connections(world, x, y, false), connections(world, x, y, true));
      // Tunnel portals.
      for (let d = 0; d < 4; d++) {
        const xx = x + DX[d]!;
        const yy = y + DZ[d]!;
        if (!world.inBounds(xx, yy)) continue;
        const j = world.idx(xx, yy);
        const t = tun[j] ?? 0;
        if (!t || tunnelAlongY(t) !== (d === 0 || d === 2)) continue;
        drawPortal(g, S, x, y, d, world.tileMaxH(j) * HEIGHT_STEP, tunnelNet(t) === TUNNEL_RAIL);
      }
    }
  }
  return g.isEmpty ? null : g.build();
}

/** Underground: subway tubes, stations and the bores of road / rail tunnels. */
function buildUnderground(ctx: ChunkContext): ReturnType<GeoBuilder['build']> | null {
  const world = ctx.world;
  const g = ctx.geo();
  const sub = layerData(world, TRANSPORT_LAYERS.subway);
  const tun = layerData(world, TRANSPORT_TUNNEL_LAYER);
  const size = world.size;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = world.idx(x, y);
      if (sub[i]) {
        const base = world.tileMinH(i) * HEIGHT_STEP - 0.85;
        let mask = 0;
        for (let d = 0; d < 4; d++) {
          const xx = x + DX[d]!;
          const yy = y + DZ[d]!;
          if (world.inBounds(xx, yy) && sub[yy * size + xx]) mask |= 1 << d;
        }
        const tube = TRANSPORT.subway.tube;
        g.box(x + 0.33, base, y + 0.33, 0.34, 0.3, 0.34, tube);
        g.box(x + 0.44, base + 0.3, y + 0.44, 0.12, 0.02, 0.12, TRANSPORT.subway.light, { glow: TRANSPORT.subway.lightGlow });
        for (let d = 0; d < 4; d++) {
          if (!(mask & (1 << d))) continue;
          const [u0, v0, u1, v1] = arm(d, 0.33, 0.67, 0.17, 0.5);
          g.box(x + u0, base, y + v0, u1 - u0, 0.3, v1 - v0, tube);
          const [a0, b0, a1, b1] = arm(d, 0.47, 0.53, 0.17, 0.5);
          g.box(x + a0, base + 0.3, y + b0, a1 - a0, 0.02, b1 - b0, TRANSPORT.subway.light, { glow: TRANSPORT.subway.lightGlow });
        }
        const s = world.structureAt(i);
        if (s && (s.key === TRANSPORT_DEFS.subwayStation || s.key === TRANSPORT_DEFS.junction)) {
          const junction = s.key === TRANSPORT_DEFS.junction;
          g.box(x + 0.08, base - 0.04, y + 0.08, 0.84, 0.36, 0.84, junction ? TRANSPORT.subway.junction : TRANSPORT.subway.entrance);
          g.box(x + 0.15, base + 0.32, y + 0.15, 0.7, 0.05, 0.7, TRANSPORT.subway.roofLight, { glow: TRANSPORT.subway.roofGlow });
          const surface = world.tileMinH(i) * HEIGHT_STEP;
          g.box(x + 0.42, base + 0.36, y + 0.42, 0.16, surface - base - 0.36, 0.16, TRANSPORT.subway.shaft);
        }
      }
      const t = tun[i] ?? 0;
      if (t) {
        // Bore level: the portal tile before the run.
        const alongY = tunnelAlongY(t);
        let px = x;
        let py = y;
        while (world.inBounds(px, py) && tun[world.idx(px, py)]) {
          if (alongY) py--;
          else px--;
        }
        const level = world.inBounds(px, py) ? world.tileMinH(world.idx(px, py)) : world.tileMinH(i);
        const base = level * HEIGHT_STEP;
        const rail = tunnelNet(t) === TUNNEL_RAIL;
        const wall = TRANSPORT.subway.wall;
        if (alongY) {
          g.box(x + 0.12, base - 0.04, y, 0.76, 0.04, 1, wall);
          g.box(x + 0.12, base, y, 0.05, 0.45, 1, wall);
          g.box(x + 0.83, base, y, 0.05, 0.45, 1, wall);
          g.box(x + 0.2, base, y, 0.6, 0.01, 1, rail ? BALLAST : ASPHALT);
          g.box(x + 0.45, base + 0.42, y + 0.3, 0.1, 0.03, 0.4, GLOW.warm, { glow: GLOW.sodium });
        } else {
          g.box(x, base - 0.04, y + 0.12, 1, 0.04, 0.76, wall);
          g.box(x, base, y + 0.12, 1, 0.45, 0.05, wall);
          g.box(x, base, y + 0.83, 1, 0.45, 0.05, wall);
          g.box(x, base, y + 0.2, 1, 0.01, 0.6, rail ? BALLAST : ASPHALT);
          g.box(x + 0.3, base + 0.42, y + 0.45, 0.4, 0.03, 0.1, GLOW.warm, { glow: GLOW.sodium });
        }
      }
    }
  }
  return g.isEmpty ? null : g.build();
}

export function registerNetworkRender(client: ClientCore): void {
  const { render } = client;
  const deps = ['surface', 'heights', 'water', 'waterLevel', TRANSPORT_LAYERS.deck, TRANSPORT_TUNNEL_LAYER];
  const lights = (): boolean => render.quality !== 'low';
  // Crafted street furniture: small pieces every road needs, so they load before the first frame.
  render.assets.register({ id: 'transport.furniture', urls: assetUrls('transport', MODEL_FILES, (f) => FURNITURE.includes(f)), startup: true, layers: ['transport.networks'] });
  render.chunks.register({
    id: 'transport.networks',
    pass: 'surface',
    deps,
    castShadow: true,
    receiveShadow: true,
    build: (ctx) => {
      furniture = (name) => render.assets.get(name);
      try {
        return buildSurface(ctx, lights);
      } finally {
        furniture = null;
      }
    },
  });
  render.chunks.register({
    id: 'transport.underground',
    pass: 'underground',
    deps: ['heights', TRANSPORT_LAYERS.subway, TRANSPORT_TUNNEL_LAYER, TRANSPORT_LAYERS.deck],
    structures: true,
    material: render.makeMaterial({ underground: true }),
    build: buildUnderground,
  });
  let last = render.quality;
  render.onQuality((q) => {
    if ((q === 'low') !== (last === 'low')) render.chunks.invalidate('transport.networks');
    last = q;
  });
}
