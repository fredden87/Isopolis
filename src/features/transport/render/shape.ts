/** Geometry helpers shared by the transport renderers and the vehicle animation. */
import type { ClientWorld } from '@core/client';
import { HEIGHT_STEP, type GeoBuilder } from '@core/render';
import { bridgeTypeForSpan, tunnelAlongY, tunnelNet, TUNNEL_HIGHWAY, TUNNEL_RAIL, TUNNEL_ROAD } from '../config';
import { SURFACE_CROSSING, SURFACE_HIGHWAY, SURFACE_RAIL, SURFACE_RAMP, SURFACE_ROAD, TRANSPORT_LAYERS, TRANSPORT_TUNNEL_LAYER } from '../contracts';
import { layerData, spanThrough, type SpanInfo } from '../rules';

/** Height of the ground (or deck) at local tile coordinates (u, v) in 0..1. */
export type Sampler = (u: number, v: number) => number;

/** N, E, S, W unit steps. */
export const DX = [0, 1, 0, -1] as const;
export const DZ = [-1, 0, 1, 0] as const;
export const OPPOSITE = [2, 3, 0, 1] as const;

export function terrainSampler(world: ClientWorld, x: number, y: number): Sampler {
  const nw = world.cornerH(x, y) * HEIGHT_STEP;
  const ne = world.cornerH(x + 1, y) * HEIGHT_STEP;
  const sw = world.cornerH(x, y + 1) * HEIGHT_STEP;
  const se = world.cornerH(x + 1, y + 1) * HEIGHT_STEP;
  return (u, v) => nw * (1 - u) * (1 - v) + ne * u * (1 - v) + sw * (1 - u) * v + se * u * v;
}

export function flatSampler(h: number): Sampler {
  return () => h;
}

/** Terrain- or deck-conforming rectangle [u0,u1] × [v0,v1] of tile (x, y), facing up. */
export function rectOn(g: GeoBuilder, S: Sampler, x: number, y: number, u0: number, v0: number, u1: number, v1: number, lift: number, color: number, glow = 0): void {
  g.quad(
    [x + u0, S(u0, v0) + lift, y + v0],
    [x + u0, S(u0, v1) + lift, y + v1],
    [x + u1, S(u1, v1) + lift, y + v1],
    [x + u1, S(u1, v0) + lift, y + v0],
    color,
    glow,
  );
}

/** Network family of a tile for connection purposes. */
export const NET_NONE = 0;
export const NET_ROAD = 1;
export const NET_HIGHWAY = 2;
export const NET_RAIL = 3;
export const NET_CROSSING = 4;
export const NET_RAMP = 5;

export function netAt(world: ClientWorld, i: number): number {
  const s = world.surface.data[i] ?? 0;
  switch (s) {
    case SURFACE_ROAD:
      return NET_ROAD;
    case SURFACE_HIGHWAY:
      return NET_HIGHWAY;
    case SURFACE_RAIL:
      return NET_RAIL;
    case SURFACE_CROSSING:
      return NET_CROSSING;
    case SURFACE_RAMP:
      return NET_RAMP;
  }
  const t = layerData(world, TRANSPORT_TUNNEL_LAYER)[i] ?? 0;
  if (t) {
    const n = tunnelNet(t);
    return n === TUNNEL_ROAD ? NET_ROAD : n === TUNNEL_HIGHWAY ? NET_HIGHWAY : n === TUNNEL_RAIL ? NET_RAIL : NET_NONE;
  }
  return NET_NONE;
}

/** Whether a piece of family `a` visually and physically joins family `b`. */
export function joins(a: number, b: number, rail: boolean): boolean {
  if (rail) return b === NET_RAIL || b === NET_CROSSING;
  if (a === NET_HIGHWAY) return b === NET_HIGHWAY || b === NET_RAMP;
  if (a === NET_RAMP) return b === NET_HIGHWAY || b === NET_ROAD || b === NET_CROSSING || b === NET_RAMP;
  return b === NET_ROAD || b === NET_CROSSING || b === NET_RAMP;
}

/**
 * Connection mask (bit d = joins the neighbour in direction d: 1 N, 2 E, 4 S, 8 W).
 * Tunnel bores only join along their axis.
 */
export function connections(world: ClientWorld, x: number, y: number, rail: boolean): number {
  const i = world.idx(x, y);
  const a = netAt(world, i);
  const tun = layerData(world, TRANSPORT_TUNNEL_LAYER);
  let mask = 0;
  for (let d = 0; d < 4; d++) {
    const xx = x + DX[d]!;
    const yy = y + DZ[d]!;
    if (!world.inBounds(xx, yy)) {
      // Networks that reach the map edge lead to the neighbours.
      continue;
    }
    const j = world.idx(xx, yy);
    const t = tun[j] ?? 0;
    if (t && tunnelAlongY(t) !== (d === 0 || d === 2)) continue;
    const ti = tun[i] ?? 0;
    if (ti && tunnelAlongY(ti) !== (d === 0 || d === 2)) continue;
    if (joins(a, netAt(world, j), rail)) mask |= 1 << d;
  }
  return mask;
}

/** Deck height cache for bridges: world Y of the deck top of every bridge tile. */
export function bridgeDeck(world: ClientWorld, i: number, cache?: Map<number, BridgeInfo | null>): BridgeInfo | null {
  const hit = cache?.get(i);
  if (hit !== undefined) return hit;
  const info = computeBridge(world, i);
  if (cache && info) {
    const step = info.span.axis === 'x' ? 1 : world.size;
    for (let t = info.span.start; t <= info.span.end; t += step) cache.set(t, info);
  } else cache?.set(i, info);
  return info;
}

export interface BridgeInfo {
  span: SpanInfo;
  /** World Y of the deck surface. */
  y: number;
  /** 0 rail bridge, 1 causeway, 2 truss, 3 suspension. */
  type: number;
}

function computeBridge(world: ClientWorld, i: number): BridgeInfo | null {
  const deck = layerData(world, TRANSPORT_LAYERS.deck);
  if ((deck[i] ?? 0) !== 1) return null;
  const span = spanThrough(world, i, 1);
  if (!span) return null;
  const sx = world.xOf(span.start);
  const sy = world.yOf(span.start);
  const ex = world.xOf(span.end);
  const ey = world.yOf(span.end);
  let top = 0;
  // Abutment heights: the corners shared with the landing tiles.
  if (span.axis === 'x') {
    top = Math.max(world.cornerH(sx, sy), world.cornerH(sx, sy + 1), world.cornerH(ex + 1, ey), world.cornerH(ex + 1, ey + 1));
  } else {
    top = Math.max(world.cornerH(sx, sy), world.cornerH(sx + 1, sy), world.cornerH(ex, ey + 1), world.cornerH(ex + 1, ey + 1));
  }
  let water = 0;
  const step = span.axis === 'x' ? 1 : world.size;
  for (let t = span.start; t <= span.end; t += step) water = Math.max(water, world.waterLevel.data[t] ?? 0);
  const y = Math.max(top * HEIGHT_STEP, water * HEIGHT_STEP + 0.12) + 0.04;
  const rail = (world.surface.data[i] ?? 0) === SURFACE_RAIL;
  return { span, y, type: rail ? 0 : bridgeTypeForSpan(span.length) };
}

/** Sampler for tile i: the bridge deck when there is one, else the terrain. */
export function samplerAt(world: ClientWorld, x: number, y: number, cache?: Map<number, BridgeInfo | null>): Sampler {
  const i = world.idx(x, y);
  const b = bridgeDeck(world, i, cache);
  return b ? flatSampler(b.y) : terrainSampler(world, x, y);
}
