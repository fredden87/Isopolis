/** Hand-made procedural models of the transport stations (SPEC 8.3). */
import type { ClientCore, ClientWorld } from '@core/client';
import { S_CONSTRUCTING, type Structure } from '@core/grid';
import { GLOW, MATERIAL, SIGNAL, TRANSPORT, VEHICLES, assetUrls, buildSite, shade, type GeoBuilder } from '@core/render';
import { TRANSPORT_DEFS } from '../contracts';
import { isRailSurface } from '../rules';
import { isStartupModel } from './packs';

/** Built models of this slice (tools/blender/assets/transport), by file. */
const MODEL_FILES = import.meta.glob('./models/*.glb', { query: '?gz', import: 'default', eager: true });

/** Quarter turns that make a model's +Z side face the first neighbouring tile passing `test`. */
export function facing(world: ClientWorld, s: Structure, test: (surface: number) => boolean): number {
  // Model +Z (south) maps to: rotation 0 south, 1 east, 2 north, 3 west.
  const order: Array<[number, number]> = [
    [2, 0],
    [1, 1],
    [0, 2],
    [3, 3],
  ];
  for (const [dir, rot] of order) {
    const len = dir === 0 || dir === 2 ? s.w : s.h;
    for (let k = 0; k < len; k++) {
      const x = dir === 1 ? s.x + s.w : dir === 3 ? s.x - 1 : s.x + k;
      const y = dir === 2 ? s.y + s.h : dir === 0 ? s.y - 1 : s.y + k;
      if (world.inBounds(x, y) && test(world.surface.data[world.idx(x, y)] ?? 0)) return rot;
    }
  }
  return 0;
}

function busDepot(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 1.94, 0.04, 1.94, MATERIAL.concreteDark);
  // Garage hall along the north side, bays facing south.
  g.box(-0.92, 0.04, -0.92, 1.84, 0.56, 0.9, TRANSPORT.busDepot.wall, { top: TRANSPORT.busDepot.roof });
  g.box(-0.92, 0.6, -0.92, 1.84, 0.05, 0.9, TRANSPORT.busDepot.parapet);
  for (const bx of [-0.62, -0.08, 0.46]) {
    g.box(bx, 0.04, -0.03, 0.42, 0.38, 0.02, TRANSPORT.busDepot.door);
    g.box(bx + 0.02, 0.44, -0.03, 0.38, 0.06, 0.02, TRANSPORT.busDepot.sign, { glow: GLOW.lamp });
  }
  g.windows(-0.92, 0.04, -0.92, 1.84, 0.56, 0.9, { rows: 1, cols: 8, lit: 0.6, seed: 11 });
  // Parked buses on the apron.
  for (const [bx, bz] of [
    [-0.55, 0.45],
    [0.15, 0.45],
  ] as const) {
    g.box(bx, 0.04, bz, 0.56, 0.17, 0.2, VEHICLES.bus, { top: MATERIAL.white });
    g.box(bx + 0.04, 0.12, bz - 0.005, 0.48, 0.05, 0.21, MATERIAL.glassDark, { glow: GLOW.warm });
  }
  // Sign.
  g.box(0.78, 0.04, 0.72, 0.03, 0.5, 0.03, MATERIAL.steelDark);
  g.box(0.68, 0.5, 0.71, 0.24, 0.14, 0.05, TRANSPORT.busDepot.signBoard, { glow: TRANSPORT.busDepot.signGlow });
}

function railStation(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 1.96, 0.05, 1.96, MATERIAL.gravel);
  // Platform along the south edge (toward the tracks) with a canopy.
  g.box(-0.98, 0.05, 0.45, 1.96, 0.08, 0.5, MATERIAL.concreteLight);
  g.box(-0.96, 0.13, 0.9, 1.92, 0.01, 0.04, MATERIAL.safetyYellow);
  for (const px of [-0.85, -0.3, 0.25, 0.8]) g.box(px, 0.13, 0.66, 0.04, 0.38, 0.04, MATERIAL.iron);
  g.box(-0.98, 0.5, 0.5, 1.96, 0.04, 0.42, TRANSPORT.railStation.canopy, { top: TRANSPORT.railStation.canopyTop });
  g.box(-0.9, 0.46, 0.55, 1.8, 0.03, 0.06, GLOW.lens, { glow: GLOW.lamp });
  // Brick hall with a pitched roof and a clock tower.
  g.box(-0.85, 0.05, -0.88, 1.7, 0.6, 1.2, TRANSPORT.railStation.hall);
  g.windows(-0.85, 0.05, -0.88, 1.7, 0.6, 1.2, { rows: 2, cols: 7, lit: 0.7, seed: 23, color: MATERIAL.glassDark });
  g.gable(0, 0.65, -0.28, 1.8, 0.42, 1.3, TRANSPORT.railStation.roof, 'x');
  g.box(-0.16, 0.65, -0.98, 0.32, 0.75, 0.32, TRANSPORT.railStation.tower);
  g.box(-0.13, 1.18, -0.995, 0.26, 0.2, 0.02, TRANSPORT.railStation.clock, { glow: GLOW.pale });
  g.pyramid(0, 1.4, -0.82, 0.38, 0.32, 0.38, TRANSPORT.railStation.spire);
}

function subwayStation(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 0.96, 0.04, 0.96, MATERIAL.sidewalk);
  // Stair well with a glass canopy.
  g.box(-0.3, 0.04, -0.34, 0.6, 0.02, 0.62, MATERIAL.pit);
  g.box(-0.36, 0.04, -0.4, 0.06, 0.16, 0.7, MATERIAL.concreteDark);
  g.box(0.3, 0.04, -0.4, 0.06, 0.16, 0.7, MATERIAL.concreteDark);
  g.box(-0.36, 0.04, -0.42, 0.72, 0.16, 0.06, MATERIAL.concreteDark);
  for (const px of [-0.34, 0.3]) g.box(px, 0.2, 0.22, 0.04, 0.3, 0.04, MATERIAL.iron);
  g.box(-0.38, 0.5, -0.36, 0.76, 0.03, 0.66, TRANSPORT.subwayStation.roof, { top: TRANSPORT.subwayStation.roofTop });
  // Sign post: a lit ring sign.
  g.box(0.36, 0.04, 0.3, 0.03, 0.62, 0.03, MATERIAL.iron);
  g.cylinder(0.375, 0.66, 0.315, 0.09, 0.03, TRANSPORT.subwayStation.sign, { segments: 10, glow: GLOW.blue });
}

function junction(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 0.96, 0.04, 0.96, MATERIAL.gravel);
  // Ramp descending into the ground with retaining walls.
  g.box(-0.3, 0.04, -0.44, 0.6, 0.02, 0.86, MATERIAL.pit);
  g.box(-0.4, 0.04, -0.46, 0.1, 0.3, 0.9, TRANSPORT.junction.wall);
  g.box(0.3, 0.04, -0.46, 0.1, 0.3, 0.9, TRANSPORT.junction.wall);
  g.box(-0.4, 0.34, -0.46, 0.8, 0.1, 0.12, TRANSPORT.junction.lintel);
  for (const pz of [-0.3, -0.1, 0.1, 0.3]) g.box(-0.24, 0.06, pz, 0.48, 0.02, 0.05, TRANSPORT.sleeper);
  g.box(-0.13, 0.08, -0.44, 0.03, 0.02, 0.86, TRANSPORT.rail);
  g.box(0.1, 0.08, -0.44, 0.03, 0.02, 0.86, TRANSPORT.rail);
  g.box(-0.05, 0.44, -0.47, 0.1, 0.06, 0.02, SIGNAL.amber, { glow: GLOW.amber });
}

function construction(g: GeoBuilder, w: number, h: number): void {
  g.boxC(0, 0, 0, w * 0.96, 0.04, h * 0.96, MATERIAL.siteGround);
  g.boxC(0, 0.04, 0, w * 0.6, 0.18, h * 0.6, shade(MATERIAL.siteFill, 0.9));
  g.scaffold(w * 0.9, 0.5, h * 0.9);
}

export function registerStationViews(client: ClientCore): void {
  const isRoad = (s: number): boolean => s === 10 || s === 13 || s === 14;
  const { render } = client;
  // Crafted stations (`transport/<name>`); the procedural models are the fallback. Vehicles and
  // street furniture of this slice register their own packs.
  const stations = (f: string): boolean => ['busDepot', 'railStation', 'subwayStation', 'junction'].includes(f);
  render.assets.register({ id: 'transport.stations', urls: assetUrls('transport', MODEL_FILES, stations), startup: stations('busDepot') && isStartupModel('busDepot'), pools: ['transport.'] });
  const crafted = (name: string, fallback: (g: GeoBuilder) => void) => (g: GeoBuilder): void => {
    g.assetOr(render.assets.get(`transport/${name}`), { lit: 0.65, seed: 23 }, () => fallback(g));
  };
  client.render.structures.register('transport.', (s, def, world) => {
    if (s.state & S_CONSTRUCTING) return { key: `transport.build:${s.w}x${s.h}`, build: (g) => void (buildSite(g, render.assets, s.w, s.h, { height: 0.9 }) || construction(g, s.w, s.h)) };
    switch (def.key) {
      case TRANSPORT_DEFS.busDepot:
        return { key: def.key, rotation: facing(world, s, isRoad), hero: true, build: crafted('busDepot', busDepot) };
      case TRANSPORT_DEFS.railStation:
        return { key: def.key, rotation: facing(world, s, isRailSurface), hero: true, build: crafted('railStation', railStation) };
      case TRANSPORT_DEFS.subwayStation:
        return { key: def.key, rotation: facing(world, s, isRoad), hero: true, build: crafted('subwayStation', subwayStation) };
      case TRANSPORT_DEFS.junction:
        return { key: def.key, rotation: facing(world, s, isRailSurface), hero: true, build: crafted('junction', junction) };
      default:
        return null;
    }
  });
}
