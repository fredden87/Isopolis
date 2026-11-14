import type { ClientCore } from '@core/client';
import { S_BURNING, S_DISABLED, type Structure } from '@core/grid';
import { GeoBuilder, HEIGHT_STEP, anchorPoints, assetUrls, type Emitter, type InstancePool } from '@core/render';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { RECREATION_STRUCTURES } from './config';
import { RECREATION_DEFS } from './contracts';
import { buildBoat, facingWater, RECREATION_MODELS } from './render/models';
import { isStartupModel } from './render/packs';
import { rotateOffset } from './render/shapes';

/** Built models of this slice (tools/blender/assets/recreation), by file. */
const MODEL_FILES = import.meta.glob('./render/models/*.glb', { query: '?gz', import: 'default', eager: true });

const ICONS: Record<string, string> = {
  group: '<path d="M12 3l5 7h-3l4 6H6l4-6H7z"/><path d="M12 16v5"/>',
  [RECREATION_DEFS.smallPark]: '<circle cx="8" cy="9" r="4"/><path d="M8 13v8M14 21h7M17 21v-4"/>',
  [RECREATION_DEFS.fountain]: '<path d="M4 17h16v3H4z"/><path d="M12 17V9"/><path d="M12 9c-3 0-5 2-6 5M12 9c3 0 5 2 6 5"/><path d="M12 4v2"/>',
  [RECREATION_DEFS.bigPark]: '<circle cx="7" cy="8" r="3"/><circle cx="16" cy="7" r="4"/><path d="M7 11v10M16 11v10M3 21h18"/>',
  [RECREATION_DEFS.zoo]: '<path d="M7 20V9l-2-4 3 1 2-2 1 3v13"/><path d="M11 13h6l2 7M17 13v7"/>',
  [RECREATION_DEFS.stadium]: '<ellipse cx="12" cy="13" rx="9" ry="5"/><ellipse cx="12" cy="13" rx="4" ry="2"/><path d="M4 4v6M20 4v6"/>',
  [RECREATION_DEFS.marina]: '<path d="M3 18c2-2 4 2 6 0s4 2 6 0 4 2 6 0"/><path d="M12 3v12M12 4l6 9h-6"/><path d="M6 15h12"/>',
};

const MAX_FOUNTAINS = 48;

interface Live {
  emitters: Emitter[];
  boats: Array<{ handle: number; pool: InstancePool; pos: Vector3; yaw: number; phase: number }>;
}

/** Fountain spray and boats bobbing at the marinas. */
function registerEffects(client: ClientCore): void {
  const { render, world } = client;
  const live = new Map<number, Live>();
  const boatPools = [0, 1, 2].map((v) =>
    render.pools.get(`recreation.boat.${v}`, (lod) => {
      // Crafted boats (`recreation/boat_<v>`) float: no ground plane to bake against.
      const asset = render.assets.get(`recreation/boat_${v}`);
      if (asset) return new GeoBuilder({ ground: null, lod }).asset(asset).build();
      const g = new GeoBuilder();
      buildBoat(g, v);
      return g.build();
    }),
  );
  const m = new Matrix4();
  const q = new Quaternion();
  const one = new Vector3(1, 1, 1);
  const up = new Vector3(0, 1, 0);
  const tmp = new Vector3();
  let fountains = 0;

  const drop = (id: number): void => {
    const l = live.get(id);
    if (!l) return;
    for (const e of l.emitters) {
      render.particles.removeEmitter(e);
      fountains--;
    }
    for (const b of l.boats) b.pool.remove(b.handle);
    live.delete(id);
  };
  const open = (s: Structure): boolean => (s.state & (S_DISABLED | S_BURNING)) === 0;

  const attach = (s: Structure): void => {
    drop(s.id);
    if (s.key !== RECREATION_DEFS.fountain && s.key !== RECREATION_DEFS.marina) return;
    const l: Live = { emitters: [], boats: [] };
    const base = render.structures.baseY(s);
    const cx = s.x + s.w / 2;
    const cz = s.y + s.h / 2;
    if (s.key === RECREATION_DEFS.fountain && open(s) && fountains < MAX_FOUNTAINS) {
      const [ax, ay, az] = anchorPoints(render.assets.get('recreation/fountain'), 'spray')[0] ?? [0, 0.47, 0];
      l.emitters.push(render.particles.addEmitter({ x: cx + ax, y: base + ay, z: cz + az, kind: 'spray', rate: 9, radius: 0.03 }));
      fountains++;
    }
    if (s.key === RECREATION_DEFS.marina) {
      const rot = facingWater(world, s);
      const spots: Array<[number, number, number]> = [
        [-0.55, 2.0, 0],
        [0.45, 2.25, 1],
        [-0.55, 2.5, 2],
        [1.35, 2.0, 3],
      ];
      // The water surface beside the marina (fall back to the ground).
      const [wx, wz] = rotateOffset(0, 2, rot);
      const wi = world.inBounds(Math.floor(cx + wx), Math.floor(cz + wz)) ? world.idx(Math.floor(cx + wx), Math.floor(cz + wz)) : -1;
      const waterY = wi >= 0 && world.isWater(wi) ? (world.waterLevel.data[wi] ?? 0) * HEIGHT_STEP - 0.04 : base;
      for (const [ox, oz, v] of spots) {
        const [dx, dz] = rotateOffset(ox, oz, rot);
        const pos = new Vector3(cx + dx, waterY, cz + dz);
        const yaw = (rot * Math.PI) / 2 + (v === 3 ? 0.4 : 0);
        const pool = boatPools[v % 3]!;
        m.compose(pos, q.setFromAxisAngle(up, yaw), one);
        l.boats.push({ handle: pool.add(m), pool, pos, yaw, phase: (s.id + v) * 1.7 });
      }
    }
    live.set(s.id, l);
  };

  world.onReset(() => {
    for (const id of [...live.keys()]) drop(id);
    fountains = 0;
    for (const s of world.structures.values()) attach(s);
  });
  world.onStructures((patch) => {
    for (const id of patch.del) drop(id);
    for (const s of patch.add) attach(s);
    for (const s of patch.chg) if (s.key === RECREATION_DEFS.fountain || s.key === RECREATION_DEFS.marina) attach(s);
  });
  render.onFrame((_dt, time) => {
    for (const l of live.values()) {
      for (const b of l.boats) {
        tmp.copy(b.pos);
        tmp.y += Math.sin(time * 1.3 + b.phase) * 0.012;
        q.setFromAxisAngle(up, b.yaw + Math.sin(time * 0.7 + b.phase) * 0.06);
        m.compose(tmp, q, one);
        b.pool.setMatrix(b.handle, m);
      }
    }
  });
}

/** Registers the client part (rendering, tools, windows) of the recreation slice. */
export function registerClient(client: ClientCore): void {
  const { render, ui, world } = client;
  world.defs.define(RECREATION_STRUCTURES);
  render.assets.register({ id: 'recreation.start', urls: assetUrls('recreation', MODEL_FILES, isStartupModel), startup: true, pools: ['recreation.'] });
  render.assets.register({ id: 'recreation.late', urls: assetUrls('recreation', MODEL_FILES, (f) => !isStartupModel(f)), pools: ['recreation.'] });
  render.structures.register('recreation.', (s, _def, w) => {
    const build = RECREATION_MODELS[s.key];
    if (!build) return null;
    const lit = (s.state & (S_DISABLED | S_BURNING)) === 0;
    // Crafted model `recreation/<name>`; the procedural model is the fallback.
    const name = `recreation/${s.key.slice('recreation.'.length)}`;
    return {
      key: `${s.key}:${lit ? 1 : 0}`,
      rotation: s.key === RECREATION_DEFS.marina ? facingWater(w, s) : 0,
      hero: true,
      build: (g) => g.assetOr(render.assets.get(name), { on: lit, lit: 0.85, seed: 5 }, () => build(g, lit)),
    };
  });
  registerEffects(client);

  ui.toolbar.addGroup({ id: 'parks', label: 'Recreation', icon: ICONS['group']!, order: 520 });
  RECREATION_STRUCTURES.forEach((def, k) => client.addStructureTool('parks', def.key, { order: k * 10, icon: ICONS[def.key] }));
}
