/**
 * Animated vehicles (SPEC 8.4): cars in proportion to congestion, buses around bus
 * depots and trains shuttling between rail stations. Instanced and capped by quality.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { ClientCore, ClientWorld } from '@core/client';
import type { Quality } from '@core/client';
import { S_CONSTRUCTING } from '@core/grid';
import { GLOW, GeoBuilder, MATERIAL, VEHICLES, assetUrls, shade, type AssetStore, type InstancePool } from '@core/render';
import { hash01 } from '@core/tick';
import { TRANSPORT_DEFS, TRANSPORT_LAYERS, TRANSPORT_TUNNEL_LAYER } from '../contracts';
import { layerData } from '../rules';
import { pickTrainRoutes, routeKey, stepShuttle } from './trainRoutes';
import { bridgeDeck, connections, DX, DZ, NET_CROSSING, NET_HIGHWAY, NET_NONE, NET_RAIL, netAt, OPPOSITE, type BridgeInfo } from './shape';

const CAR_COLORS = VEHICLES.cars;
const CAPS: Record<Quality, { cars: number; buses: number; trains: number }> = {
  low: { cars: 40, buses: 1, trains: 2 },
  medium: { cars: 150, buses: 2, trains: 6 },
  high: { cars: 320, buses: 3, trains: 12 },
};

/** Built models of this slice (tools/blender/assets/transport), by file. */
const MODEL_FILES = import.meta.glob('./models/*.glb', { query: '?gz', import: 'default', eager: true });
/** Number of crafted car bodies (saloon, van, pick-up). */
const CAR_BODIES = 3;

/** A vehicle's geometry: its crafted model when there is one, otherwise the procedural fallback. */
function vehicleGeometry(assets: AssetStore, name: string, lod: 0 | 1, slots: Record<string, number>, fallback: () => ReturnType<GeoBuilder['build']>): ReturnType<GeoBuilder['build']> {
  const asset = assets.get(name);
  if (!asset) return fallback();
  // Vehicles move over the terrain: no ground plane to bake against.
  return new GeoBuilder({ ground: null, lod }).asset(asset, { slots }).build();
}

function carGeometry(color: number): ReturnType<GeoBuilder['build']> {
  const g = new GeoBuilder();
  g.box(-0.13, 0.015, -0.06, 0.26, 0.065, 0.12, color);
  g.box(-0.065, 0.08, -0.052, 0.14, 0.05, 0.104, shade(color, 0.92));
  g.box(-0.06, 0.085, -0.055, 0.13, 0.035, 0.11, MATERIAL.glassDark);
  for (const z of [-0.042, 0.022]) {
    g.box(0.128, 0.035, z, 0.006, 0.02, 0.02, VEHICLES.headlight, { glow: GLOW.pale });
    g.box(-0.134, 0.035, z, 0.006, 0.02, 0.02, VEHICLES.tailLight, { glow: GLOW.red });
  }
  return g.build();
}

function busGeometry(): ReturnType<GeoBuilder['build']> {
  const g = new GeoBuilder();
  g.box(-0.22, 0.02, -0.07, 0.44, 0.15, 0.14, VEHICLES.bus, { top: MATERIAL.white });
  g.box(-0.2, 0.09, -0.072, 0.4, 0.05, 0.144, MATERIAL.glassDark, { glow: GLOW.warm });
  g.box(0.218, 0.04, -0.05, 0.006, 0.025, 0.1, VEHICLES.headlight, { glow: GLOW.pale });
  return g.build();
}

function trainGeometry(cab: boolean): ReturnType<GeoBuilder['build']> {
  const g = new GeoBuilder();
  const body = cab ? VEHICLES.trainCab : VEHICLES.trainCar;
  g.box(-0.23, 0.05, -0.085, 0.46, 0.17, 0.17, body, { top: shade(body, 0.8) });
  g.box(-0.21, 0.13, -0.088, 0.42, 0.05, 0.176, MATERIAL.glassDark, { glow: GLOW.warm });
  g.box(-0.2, 0.02, -0.06, 0.4, 0.03, 0.12, MATERIAL.black);
  if (cab) {
    g.box(0.228, 0.08, -0.05, 0.006, 0.03, 0.1, VEHICLES.headlight, { glow: GLOW.pale });
    g.box(-0.234, 0.08, -0.05, 0.006, 0.03, 0.1, VEHICLES.headlight, { glow: GLOW.pale });
    g.box(-0.08, 0.22, -0.04, 0.16, 0.02, 0.08, MATERIAL.iron);
  }
  return g.build();
}

interface Mover {
  tile: number;
  /** Direction of travel when entering the tile, and the exit direction. */
  from: number;
  to: number;
  t: number;
  pool: InstancePool;
  handle: number;
  life: number;
  /** Buses stay near their depot. */
  home: { x: number; y: number } | null;
}

interface Train {
  /** The route's identity (see routeKey): a refresh keeps the train when its route is unchanged. */
  key: string;
  points: Array<[number, number, number]>;
  /** Cumulative arc length at each point. */
  arc: number[];
  length: number;
  pos: number;
  dir: number;
  wait: number;
  handles: Array<{ pool: InstancePool; handle: number }>;
}

const UP = new Vector3(0, 1, 0);

export function registerVehicles(client: ClientCore): void {
  const { render, world } = client;
  // Crafted vehicles (`transport/car_<k>`, bus, trainCab, trainWagon) with the procedural ones as
  // the fallback. One car body mesh serves every paint: the pool's colour fills its `body` slot.
  render.assets.register({ id: 'transport.vehicles', urls: assetUrls('transport', MODEL_FILES, (f) => /^(car_|bus$|train)/.test(f)), startup: true, pools: ['transport.'] });
  const pools = {
    cars: CAR_COLORS.map((c, k) =>
      render.pools.get(`transport.car${k}`, (lod) => vehicleGeometry(render.assets, `transport/car_${k % CAR_BODIES}`, lod, { body: c }, () => carGeometry(c)), { castShadow: false }),
    ),
    bus: render.pools.get('transport.bus', (lod) => vehicleGeometry(render.assets, 'transport/bus', lod, {}, busGeometry), { castShadow: false }),
    cab: render.pools.get('transport.trainCab', (lod) => vehicleGeometry(render.assets, 'transport/trainCab', lod, {}, () => trainGeometry(true)), { castShadow: true }),
    wagon: render.pools.get('transport.trainWagon', (lod) => vehicleGeometry(render.assets, 'transport/trainWagon', lod, {}, () => trainGeometry(false)), { castShadow: true }),
  };
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const sc = new Vector3(1, 1, 1);
  const hidden = new Vector3(0.0001, 0.0001, 0.0001);

  let cars: Mover[] = [];
  let buses: Mover[] = [];
  let trains: Train[] = [];
  let candidates: number[] = [];
  let weights: number[] = [];
  let totalWeight = 0;
  let trafficDirty = true;
  let fleetDirty = true;
  let trainsDirty = true;
  let decksDirty = true;
  let deckCache = new Map<number, BridgeInfo | null>();
  let since = 0;
  let seed = 1;

  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const caps = (): { cars: number; buses: number; trains: number } => CAPS[render.quality];

  const removeMover = (v: Mover): void => v.pool.remove(v.handle);
  const removeTrain = (t: Train): void => {
    for (const h of t.handles) h.pool.remove(h.handle);
  };
  const clearAll = (): void => {
    for (const c of cars) removeMover(c);
    for (const b of buses) removeMover(b);
    for (const t of trains) removeTrain(t);
    cars = [];
    buses = [];
    trains = [];
  };

  world.onReset(() => {
    clearAll();
    trafficDirty = true;
    fleetDirty = true;
    trainsDirty = true;
    decksDirty = true;
  });
  world.onLayer((id) => {
    if (id === TRANSPORT_LAYERS.traffic) trafficDirty = true;
    if (id === 'surface' || id === TRANSPORT_TUNNEL_LAYER) {
      trafficDirty = true;
      fleetDirty = true;
      trainsDirty = true;
      decksDirty = true;
    }
    if (id === TRANSPORT_LAYERS.deck || id === 'heights') decksDirty = true;
  });
  world.onStructures(() => {
    fleetDirty = true;
    trainsDirty = true;
  });
  render.onQuality(() => {
    fleetDirty = true;
    trainsDirty = true;
  });

  const refreshCandidates = (): void => {
    trafficDirty = false;
    candidates = [];
    weights = [];
    totalWeight = 0;
    if (!world.hasLayer(TRANSPORT_LAYERS.traffic)) return;
    const traffic = world.layer(TRANSPORT_LAYERS.traffic).data;
    const tun = layerData(world, TRANSPORT_TUNNEL_LAYER);
    for (let i = 0; i < traffic.length; i++) {
      const t = traffic[i] ?? 0;
      if (t === 0 || tun[i]) continue;
      const n = netAt(world, i);
      if (n === NET_NONE || n === NET_RAIL) continue;
      candidates.push(i);
      totalWeight += t;
      weights.push(totalWeight);
    }
  };

  const groundY = (tile: number, x: number, z: number): number => {
    const b = bridgeDeck(world, tile, deckCache);
    return b ? b.y + 0.01 : render.heightAt(x, z) + 0.025;
  };

  /** Picks the exit of a tile for a vehicle that entered moving in direction `from`. */
  const chooseExit = (tile: number, from: number, home: { x: number; y: number } | null): number => {
    const x = world.xOf(tile);
    const y = world.yOf(tile);
    const mask = connections(world, x, y, false);
    const options: number[] = [];
    for (let d = 0; d < 4; d++) {
      if (!(mask & (1 << d)) || d === OPPOSITE[from]) continue;
      if (home && Math.max(Math.abs(x + DX[d]! - home.x), Math.abs(y + DZ[d]! - home.y)) > 12) continue;
      options.push(d);
    }
    if (options.length === 0) return OPPOSITE[from]!;
    return options[Math.floor(rand() * options.length)]!;
  };

  const place = (v: Mover): void => {
    const x = world.xOf(v.tile);
    const y = world.yOf(v.tile);
    const tun = layerData(world, TRANSPORT_TUNNEL_LAYER);
    const highway = netAt(world, v.tile) === NET_HIGHWAY;
    const lane = highway ? 0.27 : 0.16;
    const first = v.t < 0.5;
    const d = first ? v.from : v.to;
    const k = first ? v.t * 2 - 1 : (v.t - 0.5) * 2;
    // Along the travel direction from the centre: k in -1..1 (entry .. exit) times 0.5.
    const cx = x + 0.5 + DX[d]! * k * 0.5 + -DZ[d]! * lane;
    const cz = y + 0.5 + DZ[d]! * k * 0.5 + DX[d]! * lane;
    const angle = Math.atan2(-DZ[d]!, DX[d]!);
    q.setFromAxisAngle(UP, angle);
    p.set(cx, groundY(v.tile, cx, cz), cz);
    m.compose(p, q, tun[v.tile] ? hidden : sc);
    v.pool.setMatrix(v.handle, m);
  };

  const spawnAt = (tile: number, pool: InstancePool, home: { x: number; y: number } | null): Mover | null => {
    const x = world.xOf(tile);
    const y = world.yOf(tile);
    const mask = connections(world, x, y, false);
    if (!mask) return null;
    const dirs: number[] = [];
    for (let d = 0; d < 4; d++) if (mask & (1 << d)) dirs.push(d);
    const to = dirs[Math.floor(rand() * dirs.length)]!;
    const v: Mover = { tile, from: to, to, t: rand() * 0.9, pool, handle: pool.add(m.identity()), life: 6 + rand() * 14, home };
    place(v);
    return v;
  };

  const step = (v: Mover, dt: number, speed: number): boolean => {
    v.t += dt * speed;
    v.life -= dt;
    while (v.t >= 1) {
      v.t -= 1;
      const x = world.xOf(v.tile) + DX[v.to]!;
      const y = world.yOf(v.tile) + DZ[v.to]!;
      if (!world.inBounds(x, y)) return false;
      const next = world.idx(x, y);
      const n = netAt(world, next);
      if (n === NET_NONE || n === NET_RAIL) return false;
      v.from = v.to;
      v.tile = next;
      v.to = chooseExit(next, v.from, v.home);
    }
    place(v);
    return true;
  };

  const refreshFleet = (): void => {
    fleetDirty = false;
    for (const b of buses) removeMover(b);
    buses = [];
    const cap = caps();
    // Buses: around every working depot.
    for (const s of world.structures.values()) {
      if (s.key !== TRANSPORT_DEFS.busDepot || s.state & S_CONSTRUCTING) continue;
      const roads: number[] = [];
      for (let yy = s.y - 1; yy <= s.y + s.h; yy++) {
        for (let xx = s.x - 1; xx <= s.x + s.w; xx++) {
          if (!world.inBounds(xx, yy)) continue;
          const i = world.idx(xx, yy);
          const n = netAt(world, i);
          if (n !== NET_NONE && n !== NET_RAIL && n !== NET_HIGHWAY) roads.push(i);
        }
      }
      for (let k = 0; k < cap.buses && roads.length; k++) {
        const v = spawnAt(roads[k % roads.length]!, pools.bus, { x: s.x, y: s.y });
        if (v) {
          v.life = Infinity;
          buses.push(v);
        }
      }
    }
  };

  /**
   * Trains: a shuttle from a station to the farthest station on its line, one per line. Runs on
   * every change that might move track or stations (the city changes structures and surface
   * all the time), so a train whose route is unchanged keeps where it is and where it heads;
   * only new, changed or removed routes add or drop trains.
   */
  const refreshTrains = (): void => {
    trainsDirty = false;
    const cap = caps();
    const found: number[][] = [];
    const seen = new Set<string>();
    for (const s of world.structures.values()) {
      if (s.key !== TRANSPORT_DEFS.railStation || s.state & S_CONSTRUCTING) continue;
      const route = railRoute(world, s.x, s.y, s.w, s.h);
      if (!route) continue;
      const key = routeKey(route.tiles);
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(route.tiles);
    }
    const old = new Map(trains.map((t) => [t.key, t]));
    const next: Train[] = [];
    for (const r of pickTrainRoutes(found, cap.trains)) {
      const tiles = found[r]!;
      const points = tiles.map((i): [number, number, number] => {
        const x = world.xOf(i) + 0.5;
        const z = world.yOf(i) + 0.5;
        const b = bridgeDeck(world, i, deckCache);
        return [x, (b ? b.y : render.heightAt(x, z)) + 0.06, z];
      });
      const arc = [0];
      for (let k = 1; k < points.length; k++) {
        const a = points[k - 1]!;
        const b = points[k]!;
        arc.push(arc[k - 1]! + Math.hypot(b[0] - a[0], b[2] - a[2]));
      }
      const length = arc[arc.length - 1]!;
      if (length < 2) continue;
      const key = routeKey(tiles);
      const kept = old.get(key);
      if (kept) {
        // Same tiles, so the same length: only the heights may have changed.
        old.delete(key);
        kept.points = points;
        kept.arc = arc;
        next.push(kept);
        continue;
      }
      const handles = [pools.cab, pools.wagon, pools.cab].map((pool) => ({ pool, handle: pool.add(m.identity()) }));
      const sx = world.xOf(tiles[0]!);
      const sy = world.yOf(tiles[0]!);
      next.push({ key, points, arc, length, pos: 0.55 + hash01(sx, sy) * (length - 1.1), dir: 1, wait: 0, handles });
    }
    for (const t of old.values()) removeTrain(t);
    trains = next;
  };

  const trainAt = (t: Train, s: number): { x: number; y: number; z: number; angle: number } => {
    const c = Math.max(0, Math.min(t.length, s));
    let k = 1;
    while (k < t.arc.length - 1 && t.arc[k]! < c) k++;
    const a = t.points[k - 1]!;
    const b = t.points[k]!;
    const seg = t.arc[k]! - t.arc[k - 1]! || 1;
    const f = (c - t.arc[k - 1]!) / seg;
    return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, z: a[2] + (b[2] - a[2]) * f, angle: Math.atan2(-(b[2] - a[2]), b[0] - a[0]) };
  };

  const tun = (): ArrayLike<number> => layerData(world, TRANSPORT_TUNNEL_LAYER);

  render.onFrame((dt) => {
    if (world.size === 0) return;
    if (decksDirty) {
      decksDirty = false;
      deckCache = new Map();
    }
    since += dt;
    if (trafficDirty && since > 1) {
      since = 0;
      refreshCandidates();
    }
    if (fleetDirty) refreshFleet();
    if (trainsDirty) refreshTrains();
    const moving = render.simRate > 0 ? dt : 0;
    // Cars.
    const cap = caps();
    const target = Math.min(cap.cars, Math.round(totalWeight / 90));
    let k = 0;
    while (k < cars.length) {
      const c = cars[k]!;
      const speed = netAt(world, c.tile) === NET_HIGHWAY ? 1.9 : 1.05;
      if ((c.life <= 0 && moving > 0) || !step(c, moving, speed) || cars.length > target) {
        removeMover(c);
        cars[k] = cars[cars.length - 1]!;
        cars.pop();
        continue;
      }
      k++;
    }
    let spawn = Math.min(6, target - cars.length);
    while (spawn-- > 0 && candidates.length > 0) {
      const r = rand() * totalWeight;
      let lo = 0;
      let hi = weights.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (weights[mid]! < r) lo = mid + 1;
        else hi = mid;
      }
      const v = spawnAt(candidates[lo]!, pools.cars[Math.floor(rand() * pools.cars.length)]!, null);
      if (v) cars.push(v);
    }
    // Buses.
    for (const b of buses) {
      if (step(b, moving, 0.85)) continue;
      // Dead end ahead (the road changed): turn around in the middle of the tile.
      b.to = OPPOSITE[b.from]!;
      b.t = 0.5;
      place(b);
    }
    // Trains.
    const bores = tun();
    for (const t of trains) {
      stepShuttle(t, moving, t.length);
      for (let w = 0; w < 3; w++) {
        const at = trainAt(t, t.pos + (w - 1) * 0.5);
        q.setFromAxisAngle(UP, at.angle);
        p.set(at.x, at.y, at.z);
        const tile = world.idx(Math.min(world.size - 1, Math.floor(at.x)), Math.min(world.size - 1, Math.floor(at.z)));
        m.compose(p, q, bores[tile] ? hidden : sc);
        const h = t.handles[w]!;
        h.pool.setMatrix(h.handle, m);
      }
    }
  });
}

/** Rail tiles from a station to the farthest other station on the same line (or the farthest track end). */
function railRoute(world: ClientWorld, sx: number, sy: number, sw: number, sh: number): { tiles: number[]; start: number; end: number } | null {
  const size = world.size;
  const isRail = (i: number): boolean => {
    const n = netAt(world, i);
    return n === NET_RAIL || n === NET_CROSSING;
  };
  const starts: number[] = [];
  for (let yy = sy - 1; yy <= sy + sh; yy++) {
    for (let xx = sx - 1; xx <= sx + sw; xx++) {
      const edge = yy === sy - 1 || yy === sy + sh || xx === sx - 1 || xx === sx + sw;
      const corner = (yy === sy - 1 || yy === sy + sh) && (xx === sx - 1 || xx === sx + sw);
      if (!edge || corner || !world.inBounds(xx, yy)) continue;
      const i = world.idx(xx, yy);
      if (isRail(i)) starts.push(i);
    }
  }
  if (starts.length === 0) return null;
  const start = starts[0]!;
  const prev = new Map<number, number>([[start, -1]]);
  const dist = new Map<number, number>([[start, 0]]);
  const queue = [start];
  let best = -1;
  let bestStation = -1;
  let head = 0;
  while (head < queue.length && queue.length < 900) {
    const cur = queue[head++]!;
    const d = dist.get(cur)!;
    const x = cur % size;
    const y = (cur / size) | 0;
    if (d > (dist.get(best) ?? -1)) best = cur;
    if (d >= 3) {
      for (let k = 0; k < 4; k++) {
        const xx = x + DX[k]!;
        const yy = y + DZ[k]!;
        if (!world.inBounds(xx, yy)) continue;
        const st = world.structureAt(world.idx(xx, yy));
        if (st && st.key === TRANSPORT_DEFS.railStation && (st.x !== sx || st.y !== sy) && d > (dist.get(bestStation) ?? -1)) bestStation = cur;
      }
    }
    const mask = connections(world, x, y, true);
    for (let k = 0; k < 4; k++) {
      if (!(mask & (1 << k))) continue;
      const n = (y + DZ[k]!) * size + x + DX[k]!;
      if (prev.has(n)) continue;
      prev.set(n, cur);
      dist.set(n, d + 1);
      queue.push(n);
    }
  }
  const end = bestStation >= 0 ? bestStation : best;
  if (end < 0 || (dist.get(end) ?? 0) < 2) return null;
  const tiles: number[] = [];
  for (let c = end; c >= 0; c = prev.get(c) ?? -1) tiles.push(c);
  tiles.reverse();
  return { tiles, start, end };
}
