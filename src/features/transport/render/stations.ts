/** Hand-made procedural models of the transport stations (SPEC 8.3). */
import type { ClientCore, ClientWorld } from '@core/client';
import { S_CONSTRUCTING, type Structure } from '@core/grid';
import { shade, type GeoBuilder } from '@core/render';
import { TRANSPORT_DEFS } from '../contracts';
import { isRailSurface } from '../rules';

/** Quarter turns that make a model's +Z side face the first neighbouring tile passing `test`. */
function facing(world: ClientWorld, s: Structure, test: (surface: number) => boolean): number {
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
  g.boxC(0, 0, 0, 1.94, 0.04, 1.94, 0x8e8b84);
  // Garage hall along the north side, bays facing south.
  g.box(-0.92, 0.04, -0.92, 1.84, 0.56, 0.9, 0xc27a4c, { top: 0x6b6f75 });
  g.box(-0.92, 0.6, -0.92, 1.84, 0.05, 0.9, 0x5d6168);
  for (const bx of [-0.62, -0.08, 0.46]) {
    g.box(bx, 0.04, -0.03, 0.42, 0.38, 0.02, 0x2a2d31);
    g.box(bx + 0.02, 0.44, -0.03, 0.38, 0.06, 0.02, 0xf1e5bd, { glow: 0xffd78a });
  }
  g.windows(-0.92, 0.04, -0.92, 1.84, 0.56, 0.9, { rows: 1, cols: 8, lit: 0.6, seed: 11 });
  // Parked buses on the apron.
  for (const [bx, bz] of [
    [-0.55, 0.45],
    [0.15, 0.45],
  ] as const) {
    g.box(bx, 0.04, bz, 0.56, 0.17, 0.2, 0xe2a93b, { top: 0xf0f0ea });
    g.box(bx + 0.04, 0.12, bz - 0.005, 0.48, 0.05, 0.21, 0x2c3e50, { glow: 0xffe9b0 });
  }
  // Sign.
  g.box(0.78, 0.04, 0.72, 0.03, 0.5, 0.03, 0x6c7077);
  g.box(0.68, 0.5, 0.71, 0.24, 0.14, 0.05, 0x2f7d4a, { glow: 0x5fe08f });
}

function railStation(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 1.96, 0.05, 1.96, 0x9c978d);
  // Platform along the south edge (toward the tracks) with a canopy.
  g.box(-0.98, 0.05, 0.45, 1.96, 0.08, 0.5, 0xc9c3b6);
  g.box(-0.96, 0.13, 0.9, 1.92, 0.01, 0.04, 0xf1d34a);
  for (const px of [-0.85, -0.3, 0.25, 0.8]) g.box(px, 0.13, 0.66, 0.04, 0.38, 0.04, 0x4d535b);
  g.box(-0.98, 0.5, 0.5, 1.96, 0.04, 0.42, 0x3c4a5c, { top: 0x55657a });
  g.box(-0.9, 0.46, 0.55, 1.8, 0.03, 0.06, 0xfff2c2, { glow: 0xffd27a });
  // Brick hall with a pitched roof and a clock tower.
  g.box(-0.85, 0.05, -0.88, 1.7, 0.6, 1.2, 0xa8553d);
  g.windows(-0.85, 0.05, -0.88, 1.7, 0.6, 1.2, { rows: 2, cols: 7, lit: 0.7, seed: 23, color: 0x2b3440 });
  g.gable(0, 0.65, -0.28, 1.8, 0.42, 1.3, 0x4a5563, 'x');
  g.box(-0.16, 0.65, -0.98, 0.32, 0.75, 0.32, 0x9a4b36);
  g.box(-0.13, 1.18, -0.995, 0.26, 0.2, 0.02, 0xf4efe2, { glow: 0xfff4cf });
  g.pyramid(0, 1.4, -0.82, 0.38, 0.32, 0.38, 0x3d4652);
}

function subwayStation(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 0.96, 0.04, 0.96, 0xb2ada2);
  // Stair well with a glass canopy.
  g.box(-0.3, 0.04, -0.34, 0.6, 0.02, 0.62, 0x26292d);
  g.box(-0.36, 0.04, -0.4, 0.06, 0.16, 0.7, 0x8f8a80);
  g.box(0.3, 0.04, -0.4, 0.06, 0.16, 0.7, 0x8f8a80);
  g.box(-0.36, 0.04, -0.42, 0.72, 0.16, 0.06, 0x8f8a80);
  for (const px of [-0.34, 0.3]) g.box(px, 0.2, 0.22, 0.04, 0.3, 0.04, 0x51575f);
  g.box(-0.38, 0.5, -0.36, 0.76, 0.03, 0.66, 0x7fb6cf, { top: 0x9fd0e4 });
  // Sign post: a lit ring sign.
  g.box(0.36, 0.04, 0.3, 0.03, 0.62, 0.03, 0x51575f);
  g.cylinder(0.375, 0.66, 0.315, 0.09, 0.03, 0x2a6fb5, { segments: 10, glow: 0x6fb8ff });
}

function junction(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 0.96, 0.04, 0.96, 0x9d988e);
  // Ramp descending into the ground with retaining walls.
  g.box(-0.3, 0.04, -0.44, 0.6, 0.02, 0.86, 0x2b2e33);
  g.box(-0.4, 0.04, -0.46, 0.1, 0.3, 0.9, 0xa49c8e);
  g.box(0.3, 0.04, -0.46, 0.1, 0.3, 0.9, 0xa49c8e);
  g.box(-0.4, 0.34, -0.46, 0.8, 0.1, 0.12, 0x8a8275);
  for (const pz of [-0.3, -0.1, 0.1, 0.3]) g.box(-0.24, 0.06, pz, 0.48, 0.02, 0.05, 0x5b4534);
  g.box(-0.13, 0.08, -0.44, 0.03, 0.02, 0.86, 0xa8aeb6);
  g.box(0.1, 0.08, -0.44, 0.03, 0.02, 0.86, 0xa8aeb6);
  g.box(-0.05, 0.44, -0.47, 0.1, 0.06, 0.02, 0xff7a30, { glow: 0xff9a40 });
}

function construction(g: GeoBuilder, w: number, h: number): void {
  g.boxC(0, 0, 0, w * 0.96, 0.04, h * 0.96, 0x9b8f7a);
  g.boxC(0, 0.04, 0, w * 0.6, 0.18, h * 0.6, shade(0xb0a48c, 0.9));
  g.scaffold(w * 0.9, 0.5, h * 0.9);
}

export function registerStationViews(client: ClientCore): void {
  const isRoad = (s: number): boolean => s === 10 || s === 13 || s === 14;
  client.render.structures.register('transport.', (s, def, world) => {
    if (s.state & S_CONSTRUCTING) return { key: `transport.build:${s.w}x${s.h}`, build: (g) => construction(g, s.w, s.h) };
    switch (def.key) {
      case TRANSPORT_DEFS.busDepot:
        return { key: def.key, rotation: facing(world, s, isRoad), build: busDepot };
      case TRANSPORT_DEFS.railStation:
        return { key: def.key, rotation: facing(world, s, isRailSurface), build: railStation };
      case TRANSPORT_DEFS.subwayStation:
        return { key: def.key, rotation: facing(world, s, isRoad), build: subwayStation };
      case TRANSPORT_DEFS.junction:
        return { key: def.key, rotation: facing(world, s, isRailSurface), build: junction };
      default:
        return null;
    }
  });
}
