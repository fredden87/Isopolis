/**
 * Hand-crafted procedural models of the eight service buildings (SPEC 16).
 * Model space: footprint centred on the origin, ground at Y = 0, +Z is the front.
 */
import { shade, type GeoBuilder, type V3 } from '@core/render';
import { SERVICE_DEFS } from '../contracts';

export type ModelBuilder = (g: GeoBuilder, on: boolean) => void;

const PAVE = 0xa2a6aa;
const ASPHALT = 0x4b5058;
const ROOF_GREY = 0x5c636d;
const LEAF = 0x3f7f3d;
const TRUNK = 0x6b4b2e;
const LINE = 0xe2e4e6;

/** Ground slab covering the footprint. */
function slab(g: GeoBuilder, w: number, d: number, color: number): void {
  g.box(-w / 2 + 0.02, 0, -d / 2 + 0.02, w - 0.04, 0.04, d - 0.04, color);
}

function tree(g: GeoBuilder, x: number, z: number, s = 1, leaf = LEAF): void {
  g.cylinder(x, 0.04, z, 0.025 * s, 0.14 * s, TRUNK, { segments: 5 });
  g.cylinder(x, 0.14 * s, z, 0.12 * s, 0.3 * s, leaf, { segments: 6, rTop: 0 });
}

function lamp(g: GeoBuilder, x: number, z: number, on: boolean): void {
  g.box(x - 0.012, 0.04, z - 0.012, 0.024, 0.3, 0.024, 0x3a3f46);
  g.box(x - 0.03, 0.34, z - 0.03, 0.06, 0.04, 0.06, 0xf1ead2, { glow: on ? 0xffe2a0 : 0 });
}

/** A parked car. `along` is the axis of its length. */
function car(g: GeoBuilder, x: number, z: number, body: number, along: 'x' | 'z', beacon = 0): void {
  const long = 0.3;
  const wide = 0.15;
  const [w, d] = along === 'x' ? [long, wide] : [wide, long];
  g.boxC(x, 0.05, z, w, 0.07, d, body);
  const [cw, cd] = along === 'x' ? [0.16, 0.13] : [0.13, 0.16];
  g.boxC(x, 0.12, z, cw, 0.05, cd, 0x2a3340);
  if (beacon) g.boxC(x, 0.17, z, along === 'x' ? 0.04 : 0.1, 0.02, along === 'x' ? 0.1 : 0.04, beacon, { glow: beacon });
}

/** Double-sided quad (for thin sloped parts such as a slide). */
function sheet(g: GeoBuilder, a: V3, b: V3, c: V3, d: V3, color: number): void {
  g.quad(a, b, c, d, color);
  g.quad(d, c, b, a, shade(color, 0.85));
}

// ------------------------------------------------------------------ police

function police(g: GeoBuilder, on: boolean): void {
  const wall = 0xd6d9dd;
  const navy = 0x263b6c;
  slab(g, 2, 2, PAVE);
  // Main block with a navy parapet.
  g.box(-0.9, 0.04, -0.9, 1.25, 0.62, 1.05, wall, { top: ROOF_GREY });
  g.windows(-0.9, 0.04, -0.9, 1.25, 0.62, 1.05, { rows: 2, lit: on ? 0.6 : 0, seed: 11 });
  g.box(-0.92, 0.66, -0.92, 1.29, 0.05, 1.09, navy, { top: ROOF_GREY });
  // Garage wing with a roller door.
  g.box(0.4, 0.04, -0.9, 0.5, 0.34, 0.9, shade(wall, 0.92), { top: ROOF_GREY });
  g.box(0.46, 0.04, 0.0, 0.38, 0.24, 0.015, 0x6c7a8c);
  // Entrance vestibule, canopy and lit sign.
  g.box(-0.55, 0.04, 0.15, 0.5, 0.3, 0.12, 0x1b2a4d);
  g.box(-0.62, 0.34, 0.15, 0.64, 0.035, 0.26, navy);
  g.box(-0.52, 0.4, 0.15, 0.44, 0.09, 0.02, 0xe8eefc, { glow: on ? 0x9cc4ff : 0 });
  // The blue light on the roof and a radio mast.
  g.box(-0.06, 0.71, -0.56, 0.14, 0.08, 0.14, 0x2f6dff, { glow: 0x4d8bff, top: 0x7aa6ff });
  g.box(-0.78, 0.71, -0.8, 0.03, 0.55, 0.03, 0xa0a8b0);
  g.box(-0.79, 1.26, -0.81, 0.05, 0.04, 0.05, 0xd13b3b, { glow: 0xff4040 });
  // Car park with two patrol cars.
  g.box(0.0, 0.04, 0.2, 0.95, 0.008, 0.72, ASPHALT);
  g.box(0.42, 0.05, 0.3, 0.015, 0.002, 0.5, LINE);
  car(g, 0.24, 0.58, 0xf2f4f7, 'z', 0x3b7bff);
  car(g, 0.62, 0.58, 0xf2f4f7, 'z', 0x3b7bff);
  // Flagpole, hedge and a lamp.
  g.box(-0.86, 0.04, 0.74, 0.02, 0.46, 0.02, 0xd0d0d0);
  g.box(-0.84, 0.38, 0.745, 0.15, 0.08, 0.01, navy);
  g.box(-0.95, 0.04, 0.86, 0.85, 0.09, 0.08, 0x3f7a3a);
  lamp(g, -0.1, 0.86, on);
}

// ------------------------------------------------------------------ fire

function fireTruck(g: GeoBuilder, x: number, z: number, on: boolean): void {
  const red = 0xd42b22;
  g.boxC(x, 0.05, z - 0.03, 0.17, 0.12, 0.34, red);
  g.boxC(x, 0.05, z + 0.17, 0.17, 0.16, 0.1, red);
  g.boxC(x, 0.15, z + 0.2, 0.15, 0.04, 0.03, 0x24303d);
  g.boxC(x, 0.17, z - 0.05, 0.06, 0.02, 0.3, 0xd9dde2);
  g.boxC(x, 0.21, z + 0.17, 0.12, 0.02, 0.03, 0xff4a3d, { glow: on ? 0xff4a3d : 0 });
}

function fire(g: GeoBuilder, on: boolean): void {
  const brick = 0xa84a32;
  const trim = 0xefe7d6;
  const red = 0xd42b22;
  slab(g, 2, 2, PAVE);
  // Engine hall with three red doors facing the street.
  g.box(-0.92, 0.04, -0.85, 1.35, 0.56, 1.05, brick, { top: 0x4b4f57 });
  g.windows(-0.92, 0.44, -0.85, 1.35, 0.14, 1.05, { rows: 1, lit: on ? 0.55 : 0, seed: 21 });
  g.box(-0.94, 0.38, -0.87, 1.39, 0.04, 1.09, trim, { top: trim });
  for (let k = 0; k < 3; k++) {
    const x0 = -0.87 + k * 0.43;
    g.box(x0, 0.04, 0.2, 0.36, 0.32, 0.016, red, { glow: on ? 0x5a1a12 : 0 });
    for (let r = 1; r < 4; r++) g.box(x0, 0.04 + r * 0.08, 0.216, 0.36, 0.008, 0.004, shade(red, 0.7));
  }
  // Hose-drying tower with a hip roof and a warning light.
  g.box(0.5, 0.04, -0.85, 0.34, 1.3, 0.34, brick, { top: 0x4b4f57 });
  g.windows(0.5, 0.55, -0.85, 0.34, 0.75, 0.34, { rows: 3, lit: on ? 0.3 : 0, seed: 23 });
  g.pyramid(0.67, 1.34, -0.68, 0.44, 0.22, 0.44, 0x5b2a22);
  g.box(0.62, 1.56, -0.73, 0.1, 0.06, 0.1, red, { glow: on ? 0xff3b30 : 0 });
  // Apron, a truck out front, a hydrant.
  g.box(-0.9, 0.04, 0.22, 1.3, 0.008, 0.72, 0x70757c);
  fireTruck(g, -0.69, 0.6, on);
  g.cylinder(0.76, 0.04, 0.72, 0.04, 0.1, 0xe0b030, { segments: 6 });
  g.box(0.5, 0.04, 0.3, 0.42, 0.08, 0.06, 0x3f7a3a);
  lamp(g, 0.75, 0.9, on);
}

// ------------------------------------------------------------------ hospital

function hospital(g: GeoBuilder, on: boolean): void {
  const white = 0xeef1f4;
  const glass = 0x3c5f80;
  const cross = 0xd7262e;
  slab(g, 3, 3, 0xb7bcc1);
  // Ward tower.
  g.box(-1.3, 0.04, -1.3, 1.5, 1.1, 1.3, white, { top: 0xc9ced4 });
  g.windows(-1.3, 0.04, -1.3, 1.5, 1.1, 1.3, { rows: 6, lit: on ? 0.65 : 0, seed: 31, color: glass });
  // Helipad with an H on the roof.
  g.cylinder(-0.55, 1.14, -0.65, 0.5, 0.03, 0x3d434b, { segments: 14, cap: 0x3d434b });
  g.box(-0.72, 1.172, -0.85, 0.06, 0.01, 0.4, 0xf2f2f2);
  g.box(-0.44, 1.172, -0.85, 0.06, 0.01, 0.4, 0xf2f2f2);
  g.box(-0.66, 1.172, -0.68, 0.22, 0.01, 0.06, 0xf2f2f2);
  for (const [dx, dz] of [
    [-0.45, 0],
    [0.45, 0],
    [0, -0.45],
    [0, 0.45],
  ] as const) {
    g.box(-0.57 + dx, 1.17, -0.67 + dz, 0.04, 0.02, 0.04, 0xf6d55c, { glow: on ? 0xffd34d : 0 });
  }
  // Red cross on the front of the tower.
  g.box(-0.62, 0.66, 0.0, 0.14, 0.36, 0.03, cross, { glow: on ? 0xff4a4a : 0 });
  g.box(-0.73, 0.77, 0.0, 0.36, 0.14, 0.03, cross, { glow: on ? 0xff4a4a : 0 });
  // Low treatment wing with a cross painted on its roof.
  g.box(0.25, 0.04, -1.3, 1.15, 0.5, 2.1, 0xe3e7eb, { top: 0xbfc5cc });
  g.windows(0.25, 0.04, -1.3, 1.15, 0.5, 2.1, { rows: 2, lit: on ? 0.6 : 0, seed: 33, color: glass });
  g.box(0.71, 0.542, -0.6, 0.24, 0.01, 0.72, cross);
  g.box(0.47, 0.542, -0.36, 0.72, 0.01, 0.24, cross);
  // Ambulance bay.
  g.box(0.32, 0.32, 0.8, 0.95, 0.04, 0.5, 0xd9dde2);
  g.box(0.34, 0.04, 1.26, 0.03, 0.28, 0.03, 0x9aa2ab);
  g.box(1.22, 0.04, 1.26, 0.03, 0.28, 0.03, 0x9aa2ab);
  g.boxC(0.62, 0.05, 1.05, 0.34, 0.14, 0.16, 0xf6f6f6);
  g.boxC(0.62, 0.1, 1.05, 0.345, 0.03, 0.165, cross);
  g.boxC(0.62, 0.2, 1.05, 0.04, 0.02, 0.1, 0x3b7bff, { glow: on ? 0x3b7bff : 0 });
  // Visitor car park.
  g.box(-1.4, 0.04, 0.15, 1.5, 0.008, 1.25, ASPHALT);
  for (let k = 0; k < 5; k++) g.box(-1.32 + k * 0.3, 0.049, 0.2, 0.02, 0.002, 0.42, LINE);
  car(g, -1.17, 0.42, 0x5a7fb0, 'z');
  car(g, -0.57, 0.42, 0xc9b25a, 'z');
  car(g, -0.27, 1.12, 0x9a9fa6, 'z');
  tree(g, -1.25, 1.25);
  tree(g, 1.3, 1.3, 0.9);
  lamp(g, 0.0, 1.32, on);
}

// ------------------------------------------------------------------ school

function school(g: GeoBuilder, on: boolean): void {
  const brick = 0xb8664a;
  const roof = 0x6b3b2e;
  const cream = 0xe8e1d0;
  const blue = 0x3d6fb3;
  const yellow = 0xf2c94c;
  slab(g, 3, 2, 0x8fae6a);
  // Main range with a pitched roof.
  g.box(-1.4, 0.04, -0.9, 1.8, 0.48, 0.75, brick);
  g.windows(-1.4, 0.04, -0.9, 1.8, 0.48, 0.75, { rows: 2, lit: on ? 0.5 : 0, seed: 41 });
  g.gable(-0.5, 0.52, -0.525, 1.88, 0.3, 0.83, roof, 'x');
  // Side wing.
  g.box(-1.4, 0.04, -0.15, 0.65, 0.42, 0.75, brick);
  g.windows(-1.4, 0.04, -0.15, 0.65, 0.42, 0.75, { rows: 2, lit: on ? 0.5 : 0, seed: 43 });
  g.gable(-1.075, 0.46, 0.225, 0.73, 0.26, 0.77, roof, 'z');
  // Bell turret with a clock.
  g.box(-0.6, 0.72, -0.6, 0.16, 0.2, 0.16, cream);
  g.pyramid(-0.52, 0.92, -0.52, 0.24, 0.18, 0.24, roof);
  g.box(-0.57, 0.76, -0.44, 0.1, 0.1, 0.006, 0xf6f1e2, { glow: on ? 0xffe6a0 : 0 });
  // Porch.
  g.box(-0.62, 0.04, -0.15, 0.42, 0.3, 0.14, cream);
  g.box(-0.66, 0.34, -0.17, 0.5, 0.03, 0.22, roof);
  // Playground: rubber surface, swings, slide, sandpit, hoop and a low fence.
  g.box(-0.1, 0.04, 0.0, 1.5, 0.01, 0.92, 0xc5653f);
  g.cylinder(1.12, 0.04, 0.68, 0.17, 0.025, 0xe2cc8e, { segments: 10 });
  g.box(0.08, 0.05, 0.2, 0.03, 0.3, 0.03, blue);
  g.box(0.6, 0.05, 0.2, 0.03, 0.3, 0.03, blue);
  g.box(0.08, 0.33, 0.205, 0.55, 0.025, 0.02, blue);
  for (const sx of [0.24, 0.44]) {
    g.box(sx, 0.14, 0.21, 0.006, 0.19, 0.006, 0x30353c);
    g.box(sx + 0.07, 0.14, 0.21, 0.006, 0.19, 0.006, 0x30353c);
    g.box(sx - 0.005, 0.125, 0.19, 0.085, 0.015, 0.05, yellow);
  }
  g.box(0.92, 0.05, 0.12, 0.17, 0.22, 0.17, yellow);
  g.box(0.9, 0.27, 0.1, 0.21, 0.02, 0.21, blue);
  sheet(g, [0.95, 0.06, 0.65], [1.07, 0.06, 0.65], [1.07, 0.27, 0.29], [0.95, 0.27, 0.29], 0xe8573c);
  g.box(0.3, 0.05, 0.82, 0.025, 0.36, 0.025, 0x8b9096);
  g.box(0.25, 0.36, 0.8, 0.14, 0.1, 0.012, 0xf4f4f4);
  g.box(-0.1, 0.04, 0.95, 1.52, 0.07, 0.015, 0xd8dade);
  g.box(1.41, 0.04, 0.0, 0.015, 0.07, 0.95, 0xd8dade);
  // Flagpole and trees.
  g.box(-0.2, 0.04, 0.55, 0.02, 0.5, 0.02, 0xd0d0d0);
  g.box(-0.18, 0.44, 0.555, 0.14, 0.08, 0.01, 0x2f6b4f);
  tree(g, -1.25, 0.82, 0.9);
  tree(g, -0.6, 0.8, 0.8);
}

// ------------------------------------------------------------------ college

function college(g: GeoBuilder, on: boolean): void {
  const stone = 0xd9ccb0;
  const slate = 0x4f5560;
  const copper = 0x56806e;
  const path = 0xd8cfb8;
  slab(g, 4, 4, 0x6fa35a);
  g.box(-0.12, 0.042, -0.7, 0.24, 0.008, 2.66, path);
  g.box(-1.1, 0.042, 0.2, 2.2, 0.008, 0.24, path);
  // Great hall with a pitched slate roof.
  g.box(-1.6, 0.04, -1.85, 3.2, 0.62, 0.85, stone);
  g.windows(-1.6, 0.04, -1.85, 3.2, 0.62, 0.85, { rows: 2, lit: on ? 0.55 : 0, seed: 51 });
  g.gable(0, 0.66, -1.425, 3.28, 0.32, 0.93, slate, 'x');
  // Clock tower with a copper spire.
  g.box(-0.25, 0.04, -1.2, 0.5, 1.45, 0.5, stone, { top: stone });
  g.windows(-0.25, 0.7, -1.2, 0.5, 0.5, 0.5, { rows: 2, cols: 2, lit: on ? 0.45 : 0, seed: 53 });
  g.box(-0.13, 1.24, -0.705, 0.26, 0.17, 0.012, 0xf3ecd6, { glow: on ? 0xffe6a0 : 0 });
  g.box(0.243, 1.24, -1.08, 0.012, 0.17, 0.26, 0xf3ecd6, { glow: on ? 0xffe6a0 : 0 });
  g.box(-0.28, 1.49, -1.23, 0.56, 0.06, 0.56, slate);
  g.pyramid(0, 1.55, -0.95, 0.5, 0.72, 0.5, copper);
  // Old west wing.
  g.box(-1.85, 0.04, -0.7, 0.75, 0.5, 2.45, stone);
  g.windows(-1.85, 0.04, -0.7, 0.75, 0.5, 2.45, { rows: 2, lit: on ? 0.5 : 0, seed: 55 });
  g.gable(-1.475, 0.54, 0.525, 0.83, 0.28, 2.53, slate, 'z');
  // Modern science block in glass.
  g.box(1.1, 0.04, -0.6, 0.75, 0.82, 2.2, 0x9fb7c9, { top: 0x6c7a86 });
  g.windows(1.1, 0.04, -0.6, 0.75, 0.82, 2.2, { rows: 4, lit: on ? 0.7 : 0, seed: 57, color: 0x35607f });
  g.box(1.3, 0.86, -0.2, 0.3, 0.1, 0.4, 0x8a959f);
  // Quad: fountain and trees.
  g.cylinder(0, 0.04, 0.32, 0.24, 0.06, 0xb9b2a2, { segments: 10 });
  g.cylinder(0, 0.06, 0.32, 0.19, 0.02, 0x5aa0d0, { segments: 10 });
  g.cylinder(0, 0.06, 0.32, 0.03, 0.14, 0xcfe8f7, { segments: 5 });
  tree(g, -0.7, 0.95);
  tree(g, 0.6, 0.95);
  tree(g, -0.6, -0.25, 0.9);
  tree(g, 0.6, -0.3, 0.9);
  tree(g, -0.75, 1.65, 0.8);
  tree(g, 0.75, 1.7, 0.85);
  lamp(g, 0.25, 1.4, on);
  lamp(g, -0.25, -0.4, on);
}

// ------------------------------------------------------------------ library

function library(g: GeoBuilder, on: boolean): void {
  const stone = 0xd6cbb4;
  const cornice = 0xe6dcc6;
  const column = 0xf0eadb;
  const copper = 0x5f8a7c;
  slab(g, 2, 2, 0xb9b3a6);
  // Front steps.
  g.box(-0.6, 0.04, 0.45, 1.2, 0.04, 0.38, 0xc8bea8);
  g.box(-0.55, 0.08, 0.45, 1.1, 0.04, 0.28, 0xd2c8b2);
  // Reading hall.
  g.box(-0.85, 0.04, -0.9, 1.7, 0.6, 1.35, stone);
  g.windows(-0.85, 0.04, -0.9, 1.7, 0.6, 1.35, { rows: 1, lit: on ? 0.75 : 0, seed: 61, color: 0x2f3e52, glow: 0xffd28a });
  g.box(-0.9, 0.64, -0.95, 1.8, 0.06, 1.45, cornice);
  // Portico.
  for (let k = 0; k < 4; k++) g.cylinder(-0.45 + k * 0.3, 0.12, 0.66, 0.045, 0.52, column, { segments: 6 });
  g.box(-0.56, 0.64, 0.45, 1.12, 0.07, 0.34, cornice);
  g.gable(0, 0.71, 0.62, 1.12, 0.2, 0.34, 0xd2c6ad, 'z');
  // Drum and copper dome.
  g.cylinder(0, 0.7, -0.25, 0.36, 0.1, 0xd9cfba, { segments: 12 });
  g.cylinder(0, 0.8, -0.25, 0.34, 0.2, copper, { segments: 12, rTop: 0.13 });
  g.cylinder(0, 1.0, -0.25, 0.13, 0.1, copper, { segments: 8, rTop: 0 });
  g.box(-0.02, 1.06, -0.27, 0.04, 0.08, 0.04, 0xd8b65a, { glow: on ? 0xffd27a : 0 });
  // Lamps and benches.
  lamp(g, -0.8, 0.8, on);
  lamp(g, 0.8, 0.8, on);
  g.box(-0.85, 0.04, 0.55, 0.2, 0.05, 0.07, 0x7a5a3a);
  g.box(0.65, 0.04, 0.55, 0.2, 0.05, 0.07, 0x7a5a3a);
}

// ------------------------------------------------------------------ museum

function museum(g: GeoBuilder, on: boolean): void {
  const marble = 0xece6d6;
  slab(g, 3, 3, 0xb4ada0);
  // Three-step platform.
  g.box(-1.35, 0.04, -1.35, 2.7, 0.06, 2.6, 0xd8d1c1);
  g.box(-1.25, 0.1, -1.25, 2.5, 0.06, 2.4, 0xe0d9c9);
  g.box(-1.15, 0.16, -1.15, 2.3, 0.06, 2.2, 0xe8e1d1);
  // Inner hall and its bronze door.
  g.box(-0.9, 0.22, -1.0, 1.8, 0.62, 1.55, 0xe4dccb);
  g.box(-0.15, 0.22, 0.55, 0.3, 0.42, 0.014, 0x5a3b26, { glow: on ? 0x6a4018 : 0 });
  // Colonnade: six columns in front, four on each side.
  for (let k = 0; k < 6; k++) g.cylinder(-1.0 + k * 0.4, 0.22, 0.85, 0.06, 0.62, marble, { segments: 8 });
  for (const x of [-1.03, 1.03]) {
    for (const z of [-0.85, -0.42, 0.0, 0.42]) g.cylinder(x, 0.22, z, 0.055, 0.62, marble, { segments: 8 });
  }
  // Entablature, frieze and pediment.
  g.box(-1.15, 0.84, -1.15, 2.3, 0.12, 2.2, 0xe8e2d2);
  g.box(-1.16, 0.88, -1.16, 2.32, 0.04, 2.22, 0xc9b98f);
  g.gable(0, 0.96, -0.05, 2.3, 0.38, 2.2, 0xd8cfbb, 'z');
  // Exhibition banners.
  g.box(-0.66, 0.36, 0.84, 0.14, 0.36, 0.012, 0xa3283a, { glow: on ? 0x5a1220 : 0 });
  g.box(0.52, 0.36, 0.84, 0.14, 0.36, 0.012, 0x2a5aa3, { glow: on ? 0x14305a : 0 });
  // Forecourt statues on plinths and lamps.
  for (const x of [-1.2, 1.2]) {
    g.box(x - 0.08, 0.04, 1.28, 0.16, 0.14, 0.16, 0xcfc8b8);
    g.cylinder(x, 0.18, 1.36, 0.035, 0.16, 0x6f8a86, { segments: 6 });
    g.cylinder(x, 0.34, 1.36, 0.045, 0.06, 0x6f8a86, { segments: 6 });
  }
  lamp(g, -0.6, 1.38, on);
  lamp(g, 0.6, 1.38, on);
}

// ------------------------------------------------------------------ prison

function prison(g: GeoBuilder, on: boolean): void {
  const wall = 0xa3a29b;
  const wire = 0x2d3036;
  slab(g, 4, 4, 0x8c8577);
  // Perimeter wall with a gate on the street side, topped with wire.
  g.box(-1.92, 0.04, -1.92, 3.84, 0.42, 0.1, wall);
  g.box(-1.92, 0.04, 1.82, 1.5, 0.42, 0.1, wall);
  g.box(0.42, 0.04, 1.82, 1.5, 0.42, 0.1, wall);
  g.box(-1.92, 0.04, -1.82, 0.1, 0.42, 3.64, wall);
  g.box(1.82, 0.04, -1.82, 0.1, 0.42, 3.64, wall);
  g.box(-1.92, 0.46, -1.88, 3.84, 0.03, 0.02, wire);
  g.box(-1.88, 0.46, -1.82, 0.02, 0.03, 3.64, wire);
  g.box(1.86, 0.46, -1.82, 0.02, 0.03, 3.64, wire);
  g.box(-0.42, 0.04, 1.84, 0.84, 0.34, 0.06, 0x4c5157);
  g.box(-0.5, 0.38, 1.8, 1.0, 0.1, 0.14, 0x8a8981);
  // Watchtowers with lit cabins and searchlights.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * 1.74;
      const z = sz * 1.74;
      g.boxC(x, 0.04, z, 0.2, 0.9, 0.2, 0x8f8e86);
      g.boxC(x, 0.94, z, 0.34, 0.18, 0.34, 0x6a6f76, { glow: on ? 0xffe2a0 : 0 });
      g.pyramid(x, 1.12, z, 0.42, 0.14, 0.42, 0x3f4349);
      g.boxC(x - sx * 0.2, 0.98, z - sz * 0.2, 0.06, 0.06, 0.06, 0xf4f1d0, { glow: on ? 0xfff3c0 : 0 });
    }
  }
  // Cell block.
  g.box(-1.4, 0.04, -1.5, 2.4, 0.78, 1.15, 0xbdb9b0, { top: 0x7c7f84 });
  g.windows(-1.4, 0.04, -1.5, 2.4, 0.78, 1.15, { rows: 4, lit: on ? 0.25 : 0, seed: 71, color: 0x2a2f36, glow: 0xf3d08a });
  g.box(-0.9, 0.82, -1.1, 0.2, 0.1, 0.2, 0x8a8d92);
  g.box(0.3, 0.82, -1.1, 0.2, 0.1, 0.2, 0x8a8d92);
  // Administration block by the gate.
  g.box(0.55, 0.04, 0.55, 0.95, 0.46, 0.9, 0xcfc7b6, { top: 0x7c7f84 });
  g.windows(0.55, 0.04, 0.55, 0.95, 0.46, 0.9, { rows: 2, lit: on ? 0.6 : 0, seed: 73 });
  // Exercise yard with a court.
  g.box(-1.5, 0.045, 0.1, 1.2, 0.008, 1.0, 0x55595f);
  g.box(-0.91, 0.054, 0.1, 0.02, 0.002, 1.0, 0xe6e6e6);
  g.box(-1.5, 0.054, 0.59, 1.2, 0.002, 0.02, 0xe6e6e6);
  lamp(g, 0.2, 1.3, on);
}

// ------------------------------------------------------------------ construction

/** Generic building site for a w x d footprint. */
export function construction(g: GeoBuilder, w: number, d: number): void {
  slab(g, w, d, 0x8a7f6c);
  g.boxC(0, 0.04, 0, w * 0.7, 0.28, d * 0.7, 0xb8b2a6, { top: 0x8f8a80 });
  g.scaffold(w * 0.8, 0.55, d * 0.8);
  g.box(w / 2 - 0.35, 0.04, d / 2 - 0.3, 0.2, 0.12, 0.16, 0xd9a43a);
}

export const SERVICE_MODELS: Record<string, ModelBuilder> = {
  [SERVICE_DEFS.police]: police,
  [SERVICE_DEFS.fire]: fire,
  [SERVICE_DEFS.hospital]: hospital,
  [SERVICE_DEFS.school]: school,
  [SERVICE_DEFS.college]: college,
  [SERVICE_DEFS.library]: library,
  [SERVICE_DEFS.museum]: museum,
  [SERVICE_DEFS.prison]: prison,
};
