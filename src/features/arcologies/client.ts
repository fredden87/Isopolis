import type { ClientCore } from '@core/client';
import { S_BURNING, S_DISABLED, S_NO_POWER, type Structure } from '@core/grid';
import { GeoBuilder, anchorPoints, assetUrls, type Emitter } from '@core/render';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { ARCOLOGY_STRUCTURES, capacityOf } from './config';
import { ARCOLOGY_DEFS } from './contracts';
import { ARCOLOGY_MODELS, buildHalo, IRONREACH_CHIMNEYS } from './render/models';

/** SPEC 4.1: the rewards slice registers the same group (addGroup is idempotent). */
const LANDMARKS_GROUP = { id: 'landmarks', label: 'Landmarks', icon: '<path d="M12 2l3 6 6 1-4.5 4 1 6-5.5-3-5.5 3 1-6L3 9l6-1z"/>', order: 530 };

const ICONS: Record<string, string> = {
  [ARCOLOGY_DEFS.beacon]: '<path d="M4 21h16M6 21v-4h12v4M8 17v-4h8v4M10 13V9h4v4M12 9V3"/>',
  [ARCOLOGY_DEFS.verdant]: '<path d="M9 21V6l3-3 3 3v15"/><path d="M6 10h12M6 15h12M7 20h10"/>',
  [ARCOLOGY_DEFS.ironreach]: '<path d="M3 21V9h4v3h3V6h4v6h3V9h4v12z"/><path d="M10 6V3M14 6V3"/>',
  [ARCOLOGY_DEFS.aurora]: '<ellipse cx="12" cy="9" rx="9" ry="3"/><circle cx="12" cy="9" r="2"/><path d="M5 11l-1 10M19 11l1 10M12 11v10"/>',
};

function working(s: Structure): boolean {
  return (s.state & (S_DISABLED | S_BURNING | S_NO_POWER)) === 0;
}

/** Share of lit windows (0.1..0.9) from how full the arcology is, in five steps so models are shared. */
function litShare(s: Structure, capacity: number): number {
  if (!working(s)) return 0;
  const bucket = capacity > 0 ? Math.round((s.pop / capacity) * 4) : 0;
  return 0.1 + bucket * 0.2;
}

/** Built models of this slice (tools/blender/assets/arcologies), by file. */
const MODEL_FILES = import.meta.glob('./render/models/*.glb', { query: '?gz', import: 'default', eager: true });

/** Name of the crafted model of an arcology: `arcologies/<name>`. */
function arcologyAsset(key: string): string {
  return `arcologies/${key.slice('arcologies.'.length)}`;
}

function registerEffects(client: ClientCore): void {
  const { render, world } = client;
  const halo = render.pools.get(
    'arcologies.halo',
    (lod) => {
      // The halo floats: no ground plane to darken it.
      const g = new GeoBuilder({ ground: null, lod });
      const asset = render.assets.get('arcologies/aurora');
      if (asset?.nodes['halo']) g.asset(asset, { node: 'halo' });
      else buildHalo(g);
      return g.build();
    },
    { castShadow: false, hero: true },
  );
  interface Live {
    emitters: Emitter[];
    halo: number;
    pos: Vector3 | null;
  }
  const live = new Map<number, Live>();
  const m = new Matrix4();
  const q = new Quaternion();
  const one = new Vector3(1, 1, 1);
  const up = new Vector3(0, 1, 0);
  const drop = (id: number): void => {
    const l = live.get(id);
    if (!l) return;
    for (const e of l.emitters) render.particles.removeEmitter(e);
    if (l.halo) halo.remove(l.halo);
    live.delete(id);
  };
  const attach = (s: Structure): void => {
    drop(s.id);
    if (s.key !== ARCOLOGY_DEFS.ironreach && s.key !== ARCOLOGY_DEFS.aurora) return;
    const base = render.structures.baseY(s);
    const cx = s.x + s.w / 2;
    const cz = s.y + s.h / 2;
    const l: Live = { emitters: [], halo: 0, pos: null };
    const asset = render.assets.get(arcologyAsset(s.key));
    if (s.key === ARCOLOGY_DEFS.ironreach && working(s) && s.pop > 0) {
      // The flue tops: the crafted model's anchors, else the hand-typed table.
      const flues = anchorPoints(asset, 'darkSmoke');
      for (const [x, y, z] of flues.length > 0 ? flues : IRONREACH_CHIMNEYS) {
        l.emitters.push(render.particles.addEmitter({ x: cx + x, y: base + y, z: cz + z, kind: 'darkSmoke', rate: 4, radius: 0.08 }));
      }
    }
    if (s.key === ARCOLOGY_DEFS.aurora && working(s)) {
      const [hx, hy, hz] = anchorPoints(asset, 'halo')[0] ?? [0, 3.05, 0];
      l.pos = new Vector3(cx + hx, base + hy, cz + hz);
      m.compose(l.pos, q.setFromAxisAngle(up, 0), one);
      l.halo = halo.add(m);
    }
    live.set(s.id, l);
  };
  const rebuild = (): void => {
    for (const id of [...live.keys()]) drop(id);
    for (const s of world.structures.values()) attach(s);
  };
  world.onReset(rebuild);
  render.assets.onChange((change) => {
    if (change.pools.some((p) => 'arcologies.'.startsWith(p))) rebuild();
  });
  world.onStructures((patch) => {
    for (const id of patch.del) drop(id);
    for (const s of patch.add) attach(s);
    for (const s of patch.chg) if (s.key.startsWith('arcologies.')) attach(s);
  });
  render.onFrame((_dt, time) => {
    for (const l of live.values()) {
      if (!l.halo || !l.pos) continue;
      m.compose(l.pos, q.setFromAxisAngle(up, time * 0.25), one);
      halo.setMatrix(l.halo, m);
    }
  });
}

/** Registers the client part (rendering, tools, windows) of the arcologies slice. */
export function registerClient(client: ClientCore): void {
  const { render, ui, world } = client;
  world.defs.define(ARCOLOGY_STRUCTURES);
  // Crafted models (`arcologies/<name>`), loaded in the background: arcologies come last.
  render.assets.register({ id: 'arcologies', urls: assetUrls('arcologies', MODEL_FILES), pools: ['arcologies.'] });
  render.structures.register('arcologies.', (s, def) => {
    const build = ARCOLOGY_MODELS[s.key];
    if (!build) return null;
    const lit = litShare(s, capacityOf(def));
    return {
      key: `${s.key}:${lit.toFixed(1)}`,
      hero: true,
      build: (g) => g.assetOr(render.assets.get(arcologyAsset(s.key)), { on: lit > 0, lit, seed: 101 }, () => build(g, lit)),
    };
  });
  registerEffects(client);
  ui.toolbar.addGroup(LANDMARKS_GROUP);
  ARCOLOGY_STRUCTURES.forEach((def, k) => client.addStructureTool('landmarks', def.key, { order: 100 + k * 10, icon: ICONS[def.key] }));
}
