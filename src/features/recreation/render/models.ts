/** Procedural models of parks and venues (model space: footprint centred, ground at Y = 0). */
import { WATER_NONE, type Grid, type Structure } from '@core/grid';
import { shade, type GeoBuilder, type V3 } from '@core/render';
import { RECREATION_DEFS } from '../contracts';
import { beam, lathe, tree, tri2 } from './shapes';

const GRASS = 0x6fb35a;
const PATH = 0xd8c9a0;
const STONE = 0xc9c1b0;
const WATER = 0x4f9fd2;
const WOOD = 0x8a5a33;
const DARK = 0x33373d;
const LAMP = 0xffe2a8;

/** Quarter turns that make the model's +Z side face the most water (marina). */
export function facingWater(world: Grid, s: Structure): number {
  const sides: Array<[number, number, number, number, number]> = [
    [0, s.x, s.y + s.h, s.x + s.w - 1, s.y + s.h],
    [1, s.x + s.w, s.y, s.x + s.w, s.y + s.h - 1],
    [2, s.x, s.y - 1, s.x + s.w - 1, s.y - 1],
    [3, s.x - 1, s.y, s.x - 1, s.y + s.h - 1],
  ];
  let best = 0;
  let bestCount = 0;
  for (const [rot, x0, y0, x1, y1] of sides) {
    let count = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) if (world.inBounds(x, y) && (world.water.data[world.idx(x, y)] ?? WATER_NONE) !== WATER_NONE) count++;
    }
    if (count > bestCount) {
      best = rot;
      bestCount = count;
    }
  }
  return best;
}

function lawn(g: GeoBuilder, w: number, d: number, color = GRASS): void {
  g.boxC(0, 0, 0, w - 0.04, 0.03, d - 0.04, color, { top: shade(color, 1.06) });
}

function flat(g: GeoBuilder, x0: number, z0: number, x1: number, z1: number, y: number, color: number): void {
  g.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], color);
}

function lamp(g: GeoBuilder, x: number, y: number, z: number, h = 0.3): void {
  g.cylinder(x, y, z, 0.012, h, DARK, { segments: 4 });
  g.boxC(x, y + h, z, 0.05, 0.05, 0.05, 0xf3ead2, { glow: LAMP });
}

function bench(g: GeoBuilder, x: number, y: number, z: number, alongX: boolean): void {
  if (alongX) {
    g.boxC(x, y, z, 0.2, 0.05, 0.06, WOOD);
    g.boxC(x, y + 0.05, z - 0.03, 0.2, 0.05, 0.015, shade(WOOD, 0.85));
  } else {
    g.boxC(x, y, z, 0.06, 0.05, 0.2, WOOD);
    g.boxC(x - 0.03, y + 0.05, z, 0.015, 0.05, 0.2, shade(WOOD, 0.85));
  }
}

function smallPark(g: GeoBuilder): void {
  lawn(g, 1, 1);
  flat(g, -0.48, -0.07, 0.48, 0.07, 0.032, PATH);
  flat(g, -0.07, -0.48, 0.07, 0.48, 0.033, PATH);
  tree(g, -0.28, 0.03, -0.28, 1.5, 1);
  tree(g, 0.3, 0.03, -0.27, 1.25, 2);
  tree(g, -0.27, 0.03, 0.3, 1.35, 3, true);
  // Flower bed and a bench under the lamp.
  g.boxC(0.29, 0.03, 0.29, 0.22, 0.04, 0.22, 0x7a5a3a);
  for (let k = 0; k < 4; k++) g.boxC(0.22 + (k % 2) * 0.13, 0.07, 0.22 + Math.floor(k / 2) * 0.13, 0.06, 0.03, 0.06, [0xe8546a, 0xf2c94c, 0xb06ad9, 0xf28b3c][k]!);
  bench(g, 0.24, 0.03, 0.12, true);
  lamp(g, 0.12, 0.03, 0.12, 0.28);
}

function fountain(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 0.96, 0.04, 0.96, 0xd8d0c0);
  for (let k = 0; k < 4; k++) {
    const x = k % 2 === 0 ? -0.24 : 0.24;
    const z = k < 2 ? -0.24 : 0.24;
    flat(g, x - 0.22, z - 0.22, x + 0.22, z + 0.22, 0.041, k % 3 === 0 ? 0xcfc6b4 : 0xe0d8c8);
  }
  g.cylinder(0, 0.04, 0, 0.38, 0.1, 0xbdb5a5, { segments: 14, cap: WATER });
  g.cylinder(0, 0.04, 0, 0.3, 0.095, shade(WATER, 0.9), { segments: 14, cap: shade(WATER, 1.12) });
  g.cylinder(0, 0.14, 0, 0.06, 0.18, STONE, { segments: 8 });
  g.cylinder(0, 0.31, 0, 0.17, 0.035, STONE, { segments: 10, cap: WATER });
  g.cylinder(0, 0.345, 0, 0.035, 0.11, STONE, { segments: 6 });
  g.cylinder(0, 0.45, 0, 0.08, 0.03, STONE, { segments: 8, cap: shade(WATER, 1.15) });
  for (const [x, z] of [
    [-0.42, -0.42],
    [0.42, -0.42],
    [-0.42, 0.42],
    [0.42, 0.42],
  ] as const) {
    lamp(g, x, 0.04, z, 0.3);
    g.boxC(x * 0.95, 0.04, z * 0.3, 0.06, 0.05, 0.18, WOOD);
  }
}

function bigPark(g: GeoBuilder): void {
  lawn(g, 3, 3);
  // Looping gravel path.
  const n = 18;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2;
    const a1 = ((k + 1) / n) * Math.PI * 2;
    const p = (a: number, r: number): V3 => [Math.cos(a) * r * 1.05, 0.032, -Math.sin(a) * r];
    g.quad(p(a0, 0.98), p(a0, 1.14), p(a1, 1.14), p(a1, 0.98), PATH);
  }
  flat(g, -0.08, 1.1, 0.08, 1.48, 0.033, PATH);
  flat(g, 1.1, -0.08, 1.48, 0.08, 0.033, PATH);
  // Pond with a sandy rim and a little island.
  g.cylinder(0.32, 0.03, 0.3, 0.62, 0.006, 0xd9c99a, { segments: 14, cap: 0xd9c99a });
  g.cylinder(0.32, 0.036, 0.3, 0.55, 0.004, WATER, { segments: 14, cap: WATER });
  g.cylinder(0.42, 0.04, 0.42, 0.12, 0.03, 0x7fae5c, { segments: 8, cap: 0x7fae5c });
  tree(g, 0.42, 0.07, 0.42, 1.0, 9);
  // Bandstand.
  g.cylinder(-0.45, 0.03, -0.45, 0.3, 0.07, STONE, { segments: 6, cap: 0xe5ddcc });
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    g.cylinder(-0.45 + Math.cos(a) * 0.24, 0.1, -0.45 - Math.sin(a) * 0.24, 0.015, 0.22, 0xf2efe6, { segments: 4 });
  }
  g.cylinder(-0.45, 0.32, -0.45, 0.34, 0.2, 0xa83a32, { segments: 6, rTop: 0 });
  g.boxC(-0.45, 0.32, -0.45, 0.06, 0.03, 0.06, 0xf3ead2, { glow: LAMP });
  const trees: Array<[number, number, number, boolean]> = [
    [-1.3, -1.25, 1.6, false],
    [-0.95, -1.3, 1.3, true],
    [-1.3, -0.7, 1.4, true],
    [0.6, -1.3, 1.5, false],
    [1.25, -1.2, 1.7, false],
    [1.3, -0.55, 1.3, true],
    [-1.3, 0.55, 1.5, false],
    [-1.25, 1.25, 1.7, false],
    [-0.6, 1.32, 1.3, true],
    [1.3, 1.3, 1.6, false],
    [0.65, 1.32, 1.4, false],
    [-0.35, 0.35, 1.3, false],
    [0.2, -0.55, 1.2, true],
    [-0.75, 0.0, 1.25, false],
  ];
  trees.forEach(([x, z, s, c], k) => tree(g, x, 0.03, z, s, 20 + k, c));
  for (const [x, z, ax] of [
    [0.0, 1.0, true],
    [1.0, 0.0, false],
    [-0.75, -0.75, true],
  ] as const) {
    bench(g, x, 0.03, z, ax);
  }
  for (const [x, z] of [
    [0.75, 0.75],
    [-0.75, 0.75],
    [0.75, -0.75],
    [-1.05, -0.05],
  ] as const) {
    lamp(g, x, 0.03, z, 0.32);
  }
}

function fence(g: GeoBuilder, x0: number, z0: number, x1: number, z1: number, color = 0x7a5c3c): void {
  const y = 0.03;
  beam(g, [x0, y + 0.08, z0], [x1, y + 0.08, z0], 0.02, color);
  beam(g, [x1, y + 0.08, z0], [x1, y + 0.08, z1], 0.02, color);
  beam(g, [x1, y + 0.08, z1], [x0, y + 0.08, z1], 0.02, color);
  beam(g, [x0, y + 0.08, z1], [x0, y + 0.08, z0], 0.02, color);
  for (const [x, z] of [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ] as const) {
    g.boxC(x, y, z, 0.03, 0.11, 0.03, shade(color, 0.85));
  }
}

function giraffe(g: GeoBuilder, x: number, z: number, facing: number): void {
  const c = 0xd9a441;
  const dx = Math.cos(facing) * 0.06;
  const dz = Math.sin(facing) * 0.06;
  g.boxC(x, 0.13, z, 0.12, 0.08, 0.08, c);
  for (const s of [-1, 1]) {
    g.boxC(x + dx * s, 0.03, z + dz * s - 0.03, 0.02, 0.1, 0.02, shade(c, 0.8));
    g.boxC(x + dx * s, 0.03, z + dz * s + 0.03, 0.02, 0.1, 0.02, shade(c, 0.8));
  }
  beam(g, [x + dx, 0.19, z + dz], [x + dx * 1.6, 0.42, z + dz * 1.6], 0.035, c);
  g.boxC(x + dx * 1.9, 0.4, z + dz * 1.9, 0.07, 0.04, 0.04, shade(c, 0.9));
  g.boxC(x, 0.21, z, 0.05, 0.005, 0.05, 0x8a5a2b);
}

function elephant(g: GeoBuilder, x: number, z: number): void {
  const c = 0x8e8d8a;
  g.boxC(x, 0.1, z, 0.22, 0.14, 0.13, c);
  for (const [ox, oz] of [
    [-0.07, -0.045],
    [0.07, -0.045],
    [-0.07, 0.045],
    [0.07, 0.045],
  ] as const) {
    g.boxC(x + ox, 0.03, z + oz, 0.04, 0.08, 0.04, shade(c, 0.85));
  }
  g.boxC(x + 0.14, 0.13, z, 0.08, 0.1, 0.1, c);
  g.boxC(x + 0.14, 0.15, z, 0.03, 0.08, 0.18, shade(c, 0.92));
  beam(g, [x + 0.18, 0.14, z], [x + 0.22, 0.04, z], 0.025, c);
}

function zoo(g: GeoBuilder): void {
  lawn(g, 4, 4, 0x77a957);
  flat(g, -1.96, -0.12, 1.96, 0.12, 0.032, PATH);
  flat(g, -0.12, -1.96, 0.12, 1.96, 0.033, PATH);
  // Savanna with giraffes (north-west).
  flat(g, -1.85, -1.85, -0.25, -0.25, 0.033, 0xcfb77a);
  fence(g, -1.85, -1.85, -0.25, -0.25);
  giraffe(g, -1.3, -1.25, 0.4);
  giraffe(g, -0.75, -0.8, 2.2);
  tree(g, -1.6, 0.033, -0.5, 1.6, 41);
  // Elephant yard with a pond (north-east).
  flat(g, 0.25, -1.85, 1.85, -0.25, 0.033, 0xa89470);
  fence(g, 0.25, -1.85, 1.85, -0.25, 0x5f5a50);
  g.cylinder(1.35, 0.034, -0.7, 0.32, 0.004, WATER, { segments: 12, cap: WATER });
  elephant(g, 0.75, -1.3);
  elephant(g, 1.2, -1.4);
  // Penguin pool with an ice shelf (south-west).
  g.box(-1.85, 0.03, 0.25, 1.6, 0.12, 1.6, 0xe9eef2, { top: 0xf4f8fb });
  g.box(-1.7, 0.03, 0.4, 1.0, 0.125, 1.0, shade(WATER, 0.95), { top: 0x5fb6e6 });
  for (let k = 0; k < 5; k++) {
    const x = -0.55 + (k % 2) * 0.14;
    const z = 0.45 + k * 0.22;
    g.boxC(x, 0.15, z, 0.04, 0.07, 0.04, 0x22262b);
    g.boxC(x + 0.012, 0.165, z, 0.025, 0.04, 0.03, 0xf4f4f0);
  }
  // Glass aviary dome (south-east).
  lathe(
    g,
    1.05,
    1.05,
    [
      [0.72, 0.03],
      [0.7, 0.3],
      [0.6, 0.55],
      [0.42, 0.74],
      [0.2, 0.84],
      [0.0, 0.87],
    ],
    0xb9dfe9,
    { segments: 14 },
  );
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    beam(g, [1.05 + Math.cos(a) * 0.72, 0.03, 1.05 - Math.sin(a) * 0.72], [1.05 + Math.cos(a) * 0.42, 0.75, 1.05 - Math.sin(a) * 0.42], 0.02, 0xf2f2f2);
  }
  g.boxC(1.05, 0.87, 1.05, 0.06, 0.04, 0.06, 0xf3ead2, { glow: LAMP });
  // Entrance gate at the south edge.
  g.boxC(-0.32, 0.03, 1.88, 0.12, 0.5, 0.12, 0xb87a46);
  g.boxC(0.32, 0.03, 1.88, 0.12, 0.5, 0.12, 0xb87a46);
  g.boxC(0, 0.5, 1.88, 0.8, 0.12, 0.14, 0x3f7a4a, { glow: 0x2a5a30 });
  g.boxC(0, 0.53, 1.96, 0.5, 0.06, 0.005, 0xf2d06b, { glow: 0xffd870 });
  for (const [x, z] of [
    [0.25, 0.25],
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
  ] as const) {
    lamp(g, x, 0.03, z, 0.3);
  }
  tree(g, 1.75, 0.03, 0.4, 1.4, 44, true);
  tree(g, -1.75, 0.03, 1.75, 1.5, 45);
}

function stadium(g: GeoBuilder, lit: boolean): void {
  g.boxC(0, 0, 0, 3.94, 0.04, 3.94, 0xb4aea2);
  // Pitch with mown stripes and lines.
  for (let k = 0; k < 8; k++) {
    const x0 = -1.0 + k * 0.25;
    flat(g, x0, -0.62, x0 + 0.25, 0.62, 0.045, k % 2 === 0 ? 0x4f9a3f : 0x5aa648);
  }
  flat(g, -0.006, -0.62, 0.006, 0.62, 0.047, 0xf4f4f0);
  flat(g, -1.0, -0.62, 1.0, -0.6, 0.047, 0xf4f4f0);
  flat(g, -1.0, 0.6, 1.0, 0.62, 0.047, 0xf4f4f0);
  // Bowl of stands around an ellipse.
  const n = 28;
  const ring = (a: number, rx: number, rz: number, y: number): V3 => [Math.cos(a) * rx, y, -Math.sin(a) * rz];
  const bands: Array<[number, number, number, number]> = [
    // inner rx scale, outer rx scale, inner y, outer y
    [1.14, 1.38, 0.1, 0.32],
    [1.38, 1.62, 0.36, 0.56],
    [1.62, 1.84, 0.6, 0.8],
  ];
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2;
    const a1 = ((k + 1) / n) * Math.PI * 2;
    const team = Math.floor((k + 3) / 7) % 2 === 0 ? 0xc0392b : 0x2f5f9e;
    bands.forEach(([ri, ro, yi, yo], b) => {
      const c = b === 1 ? 0xe8e4da : team;
      g.quad(ring(a0, ri, ri * 0.82, yi), ring(a0, ro, ro * 0.82, yo), ring(a1, ro, ro * 0.82, yo), ring(a1, ri, ri * 0.82, yi), shade(c, 0.95 + (k % 2) * 0.06));
      // Riser between bands.
      if (b > 0) {
        const prev = bands[b - 1]!;
        g.quad(ring(a0, ri, ri * 0.82, prev[3]), ring(a0, ri, ri * 0.82, yi), ring(a1, ri, ri * 0.82, yi), ring(a1, ri, ri * 0.82, prev[3]), 0x8d8a84);
      }
    });
    // Pitch-side wall and the outer facade.
    g.quad(ring(a0, 1.14, 0.935, 0.04), ring(a0, 1.14, 0.935, 0.1), ring(a1, 1.14, 0.935, 0.1), ring(a1, 1.14, 0.935, 0.04), 0x5d6168);
    const facade = shade(0xd2cdc2, 0.85 + 0.15 * Math.cos(a0 - 0.6));
    g.quad(ring(a0, 1.86, 1.525, 0.04), ring(a1, 1.86, 1.525, 0.04), ring(a1, 1.86, 1.525, 0.92), ring(a0, 1.86, 1.525, 0.92), facade, k % 2 === 0 && lit ? 0x6a5a3a : 0);
    // Roof canopy over the upper tier.
    g.quad(ring(a0, 1.88, 1.54, 0.92), ring(a1, 1.88, 1.54, 0.92), ring(a1, 1.5, 1.23, 0.98), ring(a0, 1.5, 1.23, 0.98), 0xe9ecef);
    g.quad(ring(a0, 1.5, 1.23, 0.98), ring(a1, 1.5, 1.23, 0.98), ring(a1, 1.88, 1.54, 0.92), ring(a0, 1.88, 1.54, 0.92), 0x8f949a);
  }
  // Floodlight masts on the diagonals.
  for (const [x, z] of [
    [-1.75, -1.65],
    [1.75, -1.65],
    [-1.75, 1.65],
    [1.75, 1.65],
  ] as const) {
    g.cylinder(x, 0.04, z, 0.045, 1.75, 0x9aa0a6, { segments: 6, rTop: 0.03 });
    const fx = -Math.sign(x) * 0.06;
    const fz = -Math.sign(z) * 0.06;
    g.boxC(x + fx, 1.72, z + fz, 0.3, 0.16, 0.3, 0x2f3338);
    g.boxC(x + fx * 1.6, 1.74, z + fz * 1.6, 0.26, 0.12, 0.26, 0xfffbe8, { glow: lit ? 0xfff6d8 : 0x6a6650 });
  }
}

function marina(g: GeoBuilder): void {
  // Land side (-Z): quay, clubhouse and boat shed. Water side (+Z): boardwalk and finger piers.
  g.boxC(0, 0, -0.45, 2.96, 0.04, 2.06, 0xbcb3a0);
  g.box(-1.45, 0.04, -1.42, 1.2, 0.45, 0.8, 0xf1ece0, { top: 0xdcd6c8 });
  g.windows(-1.45, 0.08, -1.42, 1.2, 0.34, 0.8, { rows: 1, cols: 6, lit: 0.85, glow: LAMP, seed: 5 });
  g.gable(-0.85, 0.49, -1.02, 1.3, 0.24, 0.9, 0x2f6fa8, 'x');
  g.boxC(-0.85, 0.73, -1.02, 0.05, 0.25, 0.05, 0xf2f2f2);
  tri2(g, [-0.85, 0.98, -1.02], [-0.85, 0.86, -1.02], [-0.7, 0.92, -1.02], 0xe74c3c);
  g.box(0.3, 0.04, -1.42, 1.1, 0.5, 0.9, 0x9aa3ab, { top: 0x7d868f });
  g.gable(0.85, 0.54, -0.97, 1.1, 0.2, 0.9, 0x6f7881, 'x');
  g.box(0.55, 0.04, -0.53, 0.6, 0.38, 0.02, 0x4a525a);
  // Boardwalk along the shore.
  g.box(-1.48, 0.0, 0.55, 2.96, 0.06, 0.95, 0x9a7350, { top: 0xa98262 });
  for (let k = 0; k < 12; k++) flat(g, -1.48 + k * 0.247, 0.56, -1.48 + k * 0.247 + 0.01, 1.5, 0.061, 0x7d5b3e);
  // Finger piers reaching into the water.
  for (const x of [-1.05, -0.05, 0.95]) {
    g.box(x - 0.07, -0.04, 1.5, 0.14, 0.08, 1.1, 0x9a7350, { top: 0xa98262 });
    for (const z of [1.7, 2.1, 2.5]) g.boxC(x, -0.3, z, 0.04, 0.36, 0.04, 0x5d4632);
  }
  for (const x of [-1.3, -0.3, 0.7, 1.35]) lamp(g, x, 0.06, 0.62, 0.3);
  g.boxC(1.2, 0.06, 1.1, 0.12, 0.08, 0.12, 0xd9a43a);
}

/** A moored sailing boat around its own origin (animated separately). */
export function buildBoat(g: GeoBuilder, variant: number): void {
  const hull = [0xf4f4f0, 0x2f5f9e, 0xc0392b][variant % 3]!;
  const L = 0.42;
  const W = 0.13;
  // Hull: a box with a pointed bow (+Z).
  g.box(-W / 2, -0.02, -L / 2, W, 0.07, L * 0.75, hull, { top: 0xd8c9a0 });
  tri2(g, [-W / 2, 0.05, L * 0.25], [W / 2, 0.05, L * 0.25], [0, 0.05, L / 2], 0xd8c9a0);
  tri2(g, [W / 2, -0.02, L * 0.25], [0, -0.02, L / 2], [0, 0.05, L / 2], shade(hull, 0.9));
  tri2(g, [W / 2, -0.02, L * 0.25], [0, 0.05, L / 2], [W / 2, 0.05, L * 0.25], shade(hull, 0.9));
  tri2(g, [-W / 2, -0.02, L * 0.25], [-W / 2, 0.05, L * 0.25], [0, 0.05, L / 2], shade(hull, 0.8));
  tri2(g, [-W / 2, -0.02, L * 0.25], [0, 0.05, L / 2], [0, -0.02, L / 2], shade(hull, 0.8));
  g.boxC(0, 0.05, -0.06, 0.08, 0.05, 0.12, 0xe9e4d8, { glow: 0x5a4a2a });
  if (variant % 2 === 0) {
    g.cylinder(0, 0.05, 0.02, 0.008, 0.5, 0xd9d9d9, { segments: 4 });
    tri2(g, [0, 0.1, 0.03], [0, 0.53, 0.03], [0, 0.1, -0.17], 0xf7f5ee);
    tri2(g, [0, 0.12, 0.05], [0, 0.42, 0.05], [0, 0.12, 0.18], 0xe8e2d0);
  } else {
    g.boxC(0, 0.1, -0.02, 0.07, 0.06, 0.1, 0xf4f4f0);
  }
}

export type ModelFn = (g: GeoBuilder, lit: boolean) => void;

export const RECREATION_MODELS: Record<string, ModelFn> = {
  [RECREATION_DEFS.smallPark]: (g) => smallPark(g),
  [RECREATION_DEFS.fountain]: (g) => fountain(g),
  [RECREATION_DEFS.bigPark]: (g) => bigPark(g),
  [RECREATION_DEFS.zoo]: (g) => zoo(g),
  [RECREATION_DEFS.stadium]: stadium,
  [RECREATION_DEFS.marina]: (g) => marina(g),
};
