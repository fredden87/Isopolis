/** Animated ships (port ⇄ map edge over water) and planes (take-off, circuit, landing). SPEC 21. */
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { ClientCore, ClientWorld } from '@core/client';
import { S_CONSTRUCTING, type Structure } from '@core/grid';
import { GLOW, GeoBuilder, HEIGHT_STEP, PORTS, SIGNAL, assetUrls, type InstancePool } from '@core/render';
import { PORT_DEFS } from '../contracts';
import { plane } from './models';

type P3 = [number, number, number];

interface Route {
  points: P3[];
  arc: number[];
  length: number;
  pos: number;
  speed: number;
  /** Ships go out and back; planes loop. */
  loop: boolean;
  dir: number;
  wait: number;
  pool: InstancePool;
  handle: number;
}

/** Built models of this slice (tools/blender/assets/ports), by file. */
const MODEL_FILES = import.meta.glob('./models/*.glb', { query: '?gz', import: 'default', eager: true });

function shipGeometry(): ReturnType<GeoBuilder['build']> {
  const g = new GeoBuilder();
  g.box(-0.42, 0, -0.1, 0.84, 0.1, 0.2, PORTS.ship.hull, { top: PORTS.ship.deck });
  g.box(0.42, 0, -0.06, 0.08, 0.08, 0.12, PORTS.ship.hull);
  g.box(-0.4, 0.1, -0.08, 0.16, 0.18, 0.16, PORTS.ship.bridge);
  g.box(-0.38, 0.2, -0.085, 0.12, 0.04, 0.17, PORTS.ship.window, { glow: GLOW.warm });
  const colors = PORTS.containers;
  for (let k = 0; k < 4; k++) g.box(-0.2 + k * 0.15, 0.1, -0.07, 0.13, 0.09, 0.14, colors[k]!);
  g.box(0.4, 0.1, -0.01, 0.02, 0.02, 0.02, SIGNAL.green, { glow: GLOW.green });
  g.box(-0.36, 0.28, -0.01, 0.02, 0.06, 0.02, GLOW.white, { glow: GLOW.white });
  return g.build();
}

function planeGeometry(): ReturnType<GeoBuilder['build']> {
  const g = new GeoBuilder();
  plane(g, 0, 0, 0, 0.75);
  return g.build();
}

const UP = new Vector3(0, 1, 0);

function arcOf(points: P3[]): { arc: number[]; length: number } {
  const arc = [0];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    arc.push(arc[k - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  return { arc, length: arc[arc.length - 1]! };
}

/** Water path from the tiles beside a port to the nearest map edge (or the farthest reachable water). */
function shipPath(world: ClientWorld, s: Structure): P3[] | null {
  const size = world.size;
  const start: number[] = [];
  for (let yy = s.y - 1; yy <= s.y + s.h; yy++) {
    for (let xx = s.x - 1; xx <= s.x + s.w; xx++) {
      if (!world.inBounds(xx, yy)) continue;
      const i = world.idx(xx, yy);
      if (world.isWater(i)) start.push(i);
    }
  }
  if (start.length === 0) return null;
  const prev = new Int32Array(world.tileCount).fill(-2);
  const dist = new Int32Array(world.tileCount);
  const queue: number[] = [];
  for (const i of start) {
    prev[i] = -1;
    queue.push(i);
  }
  let end = -1;
  let far = start[0]!;
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]!;
    const x = cur % size;
    const y = (cur / size) | 0;
    if (dist[cur]! > dist[far]!) far = cur;
    if (x === 0 || y === 0 || x === size - 1 || y === size - 1) {
      end = cur;
      break;
    }
    world.forNeighbors4(cur, (n) => {
      if (prev[n] !== -2 || !world.isWater(n)) return;
      prev[n] = cur;
      dist[n] = dist[cur]! + 1;
      queue.push(n);
    });
  }
  const target = end >= 0 ? end : far;
  const tiles: number[] = [];
  for (let c = target; c >= 0; c = prev[c]!) tiles.push(c);
  tiles.reverse();
  if (tiles.length < 3) return null;
  // Keep every second tile for smoother headings, plus the last one.
  const points: P3[] = [];
  tiles.forEach((i, k) => {
    if (k % 2 !== 0 && k !== tiles.length - 1) return;
    points.push([world.xOf(i) + 0.5, (world.waterLevel.data[i] ?? 0) * HEIGHT_STEP - 0.04, world.yOf(i) + 0.5]);
  });
  if (end >= 0) {
    const last = points[points.length - 1]!;
    const x = world.xOf(end);
    const y = world.yOf(end);
    points.push([x === 0 ? -1.5 : x === size - 1 ? size + 1.5 : last[0], last[1], y === 0 ? -1.5 : y === size - 1 ? size + 1.5 : last[2]]);
  }
  return points;
}

/** Take-off along the runway, a left-hand circuit, landing and the taxi back. */
function flightPath(s: Structure, ground: number): P3[] {
  const z = s.y + s.h - 0.7;
  const x0 = s.x + 0.4;
  const x1 = s.x + s.w - 0.4;
  const g = ground + 0.1;
  const r = 5;
  const top = ground + 3.6;
  const pts: P3[] = [];
  const push = (x: number, y: number, zz: number): void => void pts.push([x, y, zz]);
  push(x0, g, z);
  push(x1 - 0.5, g, z);
  push(x1 + 3, ground + 1.4, z);
  push(x1 + 6, top, z);
  for (let k = 1; k <= 8; k++) {
    const a = (k / 8) * Math.PI;
    push(x1 + 6 + Math.sin(a) * r, top, z - r + Math.cos(a) * r);
  }
  push(x0 - 6, top, z - 2 * r);
  for (let k = 1; k <= 8; k++) {
    const a = (k / 8) * Math.PI;
    push(x0 - 6 - Math.sin(a) * r, top, z - r - Math.cos(a) * r);
  }
  push(x0 - 3, ground + 1.2, z);
  push(x0, g, z);
  push(x1 - 0.6, g, z);
  push(x1 - 0.6, g, z - 0.5);
  push(x0 + 0.2, g, z - 0.5);
  push(x0, g, z);
  return pts;
}

export function registerCraft(client: ClientCore): void {
  const { render, world } = client;
  // Crafted craft (`ports/ship`, `ports/plane`) with the procedural ones as the fallback.
  render.assets.register({ id: 'ports.craft', urls: assetUrls('ports', MODEL_FILES, (f) => f === 'ship' || f === 'plane'), pools: ['ports.'] });
  const crafted = (name: string, fallback: () => ReturnType<GeoBuilder['build']>) => (lod: 0 | 1): ReturnType<GeoBuilder['build']> => {
    const asset = render.assets.get(name);
    return asset ? new GeoBuilder({ ground: null, lod }).asset(asset).build() : fallback();
  };
  const ships = render.pools.get('ports.ship', crafted('ports/ship', shipGeometry), { castShadow: true });
  const planes = render.pools.get('ports.plane', crafted('ports/plane', planeGeometry), { castShadow: true });
  let routes: Route[] = [];
  let dirty = true;
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const one = new Vector3(1, 1, 1);

  const clear = (): void => {
    for (const r of routes) r.pool.remove(r.handle);
    routes = [];
  };
  world.onReset(() => {
    clear();
    dirty = true;
  });
  world.onStructures((patch) => {
    const touches = (key: string): boolean => key === PORT_DEFS.seaport || key === PORT_DEFS.airport || key === PORT_DEFS.navy;
    if (patch.add.some((s) => touches(s.key)) || patch.chg.some((s) => touches(s.key)) || patch.del.length > 0) dirty = true;
  });

  const rebuild = (): void => {
    dirty = false;
    clear();
    const cap = render.quality === 'low' ? 4 : render.quality === 'medium' ? 10 : 20;
    for (const s of world.structures.values()) {
      if (routes.length >= cap) break;
      if (s.state & S_CONSTRUCTING) continue;
      if (s.key === PORT_DEFS.seaport || s.key === PORT_DEFS.navy) {
        const points = shipPath(world, s);
        if (!points) continue;
        const { arc, length } = arcOf(points);
        routes.push({ points, arc, length, pos: (s.x * 7 + s.y * 3) % Math.max(1, Math.floor(length)), speed: 0.9, loop: false, dir: 1, wait: 0, pool: ships, handle: ships.add(m.identity()) });
      } else if (s.key === PORT_DEFS.airport) {
        const ground = render.heightAt(s.x + s.w / 2, s.y + s.h / 2);
        const points = flightPath(s, ground);
        const { arc, length } = arcOf(points);
        routes.push({ points, arc, length, pos: 0, speed: 2.4, loop: true, dir: 1, wait: 1, pool: planes, handle: planes.add(m.identity()) });
      }
    }
  };
  render.onQuality(() => {
    dirty = true;
  });

  render.onFrame((dt) => {
    if (world.size === 0) return;
    if (dirty) rebuild();
    const moving = render.simRate > 0 ? dt : 0;
    for (const r of routes) {
      if (r.wait > 0) r.wait -= moving;
      else {
        // Slower on the ground and in harbour.
        const k0 = locate(r, r.pos);
        const ground = r.loop && Math.abs((r.points[k0]![1] ?? 0) - (r.points[0]![1] ?? 0)) < 0.2;
        r.pos += r.dir * moving * r.speed * (ground ? 0.45 : 1);
      }
      if (r.loop) {
        if (r.pos >= r.length) {
          r.pos -= r.length;
          r.wait = 2;
        }
      } else if (r.pos >= r.length || r.pos <= 0) {
        r.pos = Math.max(0, Math.min(r.length, r.pos));
        if (r.wait <= 0) {
          r.dir = -r.dir;
          r.wait = 3;
        }
      }
      const k = locate(r, r.pos);
      const a = r.points[k - 1] ?? r.points[0]!;
      const b = r.points[k] ?? a;
      const seg = (r.arc[k] ?? 0) - (r.arc[k - 1] ?? 0) || 1;
      const f = Math.max(0, Math.min(1, (r.pos - (r.arc[k - 1] ?? 0)) / seg));
      p.set(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
      const dx = (b[0] - a[0]) * r.dir;
      const dz = (b[2] - a[2]) * r.dir;
      if (dx !== 0 || dz !== 0) q.setFromAxisAngle(UP, Math.atan2(-dz, dx));
      m.compose(p, q, one);
      r.pool.setMatrix(r.handle, m);
    }
  });
}

function locate(r: Route, pos: number): number {
  let k = 1;
  while (k < r.arc.length - 1 && (r.arc[k] ?? 0) < pos) k++;
  return k;
}
