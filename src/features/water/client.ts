import type { ClientCore, ClientWorld } from '@core/client';
import { S_BURNING, S_CONSTRUCTING, S_DISABLED, S_NO_POWER, SURFACE_STRUCTURE, WATER_SALT, type Structure } from '@core/grid';
import { GeoBuilder, anchorPoints, assetUrls, type Emitter } from '@core/render';
import type { Tool } from '@core/ui';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { PIPE_COST, WATER_STRUCTURES } from './config';
import { WATER_DEFS, WATER_LAYERS, WaterCommands } from './contracts';
import { buildScraper, modelRotation, WATER_MODELS } from './render/models';
import { isStartupModel } from './render/packs';
import { registerPipeLayer } from './render/pipes';
import { rotateOffset } from './render/shapes';

const ICONS: Record<string, string> = {
  group: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>',
  pipe: '<path d="M3 9h7a3 3 0 0 1 3 3v9"/><path d="M3 15h4v6"/><path d="M17 21v-9a9 9 0 0 0-9-9H3"/>',
  [WATER_DEFS.pump]: '<path d="M5 21V10h8v11"/><path d="M13 14h4a2 2 0 0 1 2 2v1"/><path d="M19 19c0 1-1 2-1 2s-1-1-1-2 1-2 1-2 1 1 1 2z"/><path d="M9 10V5h2"/>',
  [WATER_DEFS.tower]: '<path d="M7 4h10v6a5 5 0 0 1-10 0z"/><path d="M8 13l-2 8M16 13l2 8M12 15v6"/>',
  [WATER_DEFS.treatment]: '<circle cx="8" cy="9" r="4"/><circle cx="16" cy="15" r="4"/><path d="M4 9h8M12 15h8"/>',
  [WATER_DEFS.desalination]: '<path d="M3 18c2-2 4 2 6 0s4 2 6 0 4 2 6 0"/><path d="M5 14V7h14v7"/><path d="M8 7V4h8v3"/>',
};

function works(s: Structure): boolean {
  return (s.state & (S_DISABLED | S_CONSTRUCTING | S_BURNING | S_NO_POWER)) === 0;
}

function touchesSalt(world: ClientWorld, x: number, y: number, w: number, h: number): boolean {
  for (let yy = y - 1; yy <= y + h; yy++) {
    for (let xx = x - 1; xx <= x + w; xx++) {
      if (!world.inBounds(xx, yy) || (xx >= x && xx < x + w && yy >= y && yy < y + h)) continue;
      if ((world.water.data[world.idx(xx, yy)] ?? 0) === WATER_SALT) return true;
    }
  }
  return false;
}

/** Built models of this slice (tools/blender/assets/water), by file. */
const MODEL_FILES = import.meta.glob('./render/models/*.glb', { query: '?gz', import: 'default', eager: true });

/** Name of the crafted model of a water structure: `water/<name>`. */
function waterAsset(key: string): string {
  return `water/${key.slice('water.'.length)}`;
}

/** Scraper bridges turning on treatment plants and a mist over working desalination plants. */
function registerEffects(client: ClientCore): void {
  const { render, world } = client;
  const pool = render.pools.get(
    'water.scraper',
    (lod) => {
      const g = new GeoBuilder({ lod });
      const asset = render.assets.get('water/treatment');
      if (asset?.nodes['scraper']) g.asset(asset, { node: 'scraper' });
      else buildScraper(g);
      return g.build();
    },
    { castShadow: false, hero: true },
  );
  interface Live {
    handles: Array<{ handle: number; pos: Vector3; speed: number }>;
    emitters: Emitter[];
  }
  const live = new Map<number, Live>();
  const m = new Matrix4();
  const q = new Quaternion();
  const one = new Vector3(1, 1, 1);
  const up = new Vector3(0, 1, 0);
  let angle = 0;
  const drop = (id: number): void => {
    const l = live.get(id);
    if (!l) return;
    for (const h of l.handles) pool.remove(h.handle);
    for (const e of l.emitters) render.particles.removeEmitter(e);
    live.delete(id);
  };
  const attach = (s: Structure): void => {
    drop(s.id);
    if (s.key !== WATER_DEFS.treatment && s.key !== WATER_DEFS.desalination) return;
    const base = render.structures.baseY(s);
    const cx = s.x + s.w / 2;
    const cz = s.y + s.h / 2;
    const l: Live = { handles: [], emitters: [] };
    const asset = render.assets.get(waterAsset(s.key));
    if (s.key === WATER_DEFS.treatment) {
      // The clarifier centres: the crafted model's `scraper` anchors, else the procedural ones.
      const centres = anchorPoints(asset, 'scraper');
      const spots: ReadonlyArray<readonly [number, number, number]> =
        centres.length > 0
          ? centres.map(([x, , z], k) => [x, z, k % 2 === 0 ? 0.5 : -0.42] as const)
          : [
              [-0.42, -0.42, 0.5],
              [0.45, -0.42, -0.42],
            ];
      for (const [ox, oz, speed] of spots) {
        const pos = new Vector3(cx + ox, base, cz + oz);
        m.compose(pos, q.setFromAxisAngle(up, 0), one);
        l.handles.push({ handle: pool.add(m), pos, speed });
      }
    } else if (works(s)) {
      const [ax, ay, az] = anchorPoints(asset, 'steam')[0] ?? [1.0, 0.62, 0.35];
      const [ox, oz] = rotateOffset(ax, az, modelRotation(world, s));
      l.emitters.push(render.particles.addEmitter({ x: cx + ox, y: base + ay, z: cz + oz, kind: 'steam', rate: 2, radius: 0.2 }));
    }
    live.set(s.id, l);
  };
  const rebuild = (): void => {
    for (const id of [...live.keys()]) drop(id);
    for (const s of world.structures.values()) attach(s);
  };
  world.onReset(rebuild);
  // Crafted models bring their own anchors: place the effects again when the models change.
  render.assets.onChange((change) => {
    if (change.pools.some((p) => 'water.'.startsWith(p))) rebuild();
  });
  world.onStructures((patch) => {
    for (const id of patch.del) drop(id);
    for (const s of patch.add) attach(s);
    for (const s of patch.chg) if (s.key === WATER_DEFS.treatment || s.key === WATER_DEFS.desalination) attach(s);
  });
  render.onFrame((dt) => {
    if (live.size === 0) return;
    angle += dt;
    for (const [id, l] of live) {
      const s = world.structures.get(id);
      if (!s || !works(s)) continue;
      for (const h of l.handles) {
        m.compose(h.pos, q.setFromAxisAngle(up, angle * h.speed), one);
        pool.setMatrix(h.handle, m);
      }
    }
  });
}

/** Registers the client part (rendering, tools, windows) of the water slice. */
export function registerClient(client: ClientCore): void {
  const { render, ui, world } = client;
  world.addLayer({ id: WATER_LAYERS.pipes, type: 'u8', sync: true });
  world.addLayer({ id: WATER_LAYERS.watered, type: 'u8', sync: true });
  world.defs.define(WATER_STRUCTURES);

  // Models: crafted (`water/<name>`) with the procedural structure as the fallback.
  render.assets.register({ id: 'water.start', urls: assetUrls('water', MODEL_FILES, isStartupModel), startup: true, pools: ['water.'] });
  render.assets.register({ id: 'water.late', urls: assetUrls('water', MODEL_FILES, (f) => !isStartupModel(f)), pools: ['water.'] });
  render.structures.register('water.', (s, _def, w) => {
    const build = WATER_MODELS[s.key];
    if (!build) return null;
    const on = works(s);
    return {
      key: `${s.key}:${on ? 'on' : 'off'}`,
      rotation: modelRotation(w, s),
      hero: true,
      build: (g) => g.assetOr(render.assets.get(waterAsset(s.key)), { on, lit: 0.8, seed: 5 }, () => build(g, on)),
    };
  });
  registerPipeLayer(client);
  registerEffects(client);

  render.overlays.register({
    id: 'water',
    label: 'Water',
    order: 11,
    deps: [WATER_LAYERS.watered, WATER_LAYERS.pipes],
    structures: true,
    color: (i, w) => {
      if (w.layer<Uint8Array>(WATER_LAYERS.watered).data[i] === 1) return 0x4aa3f0d8;
      const s = w.structureAt(i);
      if (s && s.waterUse > 0) return 0xe07a3ad8;
      if (w.layer<Uint8Array>(WATER_LAYERS.pipes).data[i] === 1) return 0x8a9bb0c8;
      return 0;
    },
    legend: [
      { label: 'Supplied', color: '#4aa3f0' },
      { label: 'Dry', color: '#e07a3a' },
      { label: 'Empty pipe', color: '#8a9bb0' },
    ],
  });

  ui.toolbar.addGroup({ id: 'water', label: 'Water', icon: ICONS['group']!, order: 310 });
  const drag = client.dragTool({
    id: 'water.pipe',
    shape: 'path',
    valid: (i, w) => (w.surface.data[i] ?? 0) !== SURFACE_STRUCTURE || w.layer<Uint8Array>(WATER_LAYERS.pipes).data[i] === 1,
    cost: (tiles, w) => {
      const pipes = w.layer<Uint8Array>(WATER_LAYERS.pipes).data;
      return tiles.filter((i) => pipes[i] !== 1 && (w.surface.data[i] ?? 0) !== SURFACE_STRUCTURE).length * PIPE_COST;
    },
    commit: (tiles) => void client.run(WaterCommands.Pipe, { tiles }, { sound: 'place' }),
  });
  // The pipe tool works in the underground view and restores the previous view when it is put away.
  let wasUnderground = false;
  const pipeTool: Tool = {
    ...drag,
    onEnter: () => {
      wasUnderground = render.underground;
      render.setUnderground(true);
      drag.onEnter?.();
    },
    onExit: () => {
      drag.onExit?.();
      if (!wasUnderground) render.setUnderground(false);
    },
  };
  ui.toolbar.addTool({
    id: 'water.pipe',
    group: 'water',
    label: 'Water pipe',
    icon: ICONS['pipe'],
    cost: `¤${PIPE_COST} / tile`,
    hotkey: 'KeyP',
    order: 0,
    blurb: 'Drag to lay pipes underground. Buildings pass water on to their neighbours.',
    select: () => ui.tools.set(pipeTool),
  });
  WATER_STRUCTURES.forEach((def, k) => {
    const tool =
      def.key === WATER_DEFS.desalination
        ? client.structureTool(def.key, { check: (x, y, w) => (touchesSalt(w, x, y, def.w, def.h) ? null : 'Must touch the sea') })
        : client.structureTool(def.key);
    ui.toolbar.addTool({ id: def.key, group: 'water', label: def.name, icon: ICONS[def.key], order: 10 + k, structure: def.key, select: () => ui.tools.set(tool) });
  });
}
