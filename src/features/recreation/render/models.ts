/** Procedural models of parks and venues (model space: footprint centred, ground at Y = 0). */
import { WATER_NONE, type Grid, type Structure } from '@core/grid';
import { GLOW, MATERIAL, NATURE, PARKS, shade, type GeoBuilder, type V3 } from '@core/render';
import { RECREATION_DEFS } from '../contracts';
import { beam, lathe, tree, tri2 } from './shapes';

const GRASS = NATURE.lawn;
const PATH = NATURE.path;
const STONE = PARKS.stone;
const WATER = NATURE.pool;
const WOOD = MATERIAL.wood;
const DARK = MATERIAL.iron;
const LAMP = GLOW.warm;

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

function lawn(g: GeoBuilder, w: number, d: number, color: number = GRASS): void {
  g.boxC(0, 0, 0, w - 0.04, 0.03, d - 0.04, color, { top: shade(color, 1.06) });
}

function flat(g: GeoBuilder, x0: number, z0: number, x1: number, z1: number, y: number, color: number): void {
  g.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], color);
}

function lamp(g: GeoBuilder, x: number, y: number, z: number, h = 0.3): void {
  g.cylinder(x, y, z, 0.012, h, DARK, { segments: 4 });
  g.boxC(x, y + h, z, 0.05, 0.05, 0.05, GLOW.lens, { glow: LAMP });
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
  g.boxC(0.29, 0.03, 0.29, 0.22, 0.04, 0.22, NATURE.soil);
  for (let k = 0; k < 4; k++) g.boxC(0.22 + (k % 2) * 0.13, 0.07, 0.22 + Math.floor(k / 2) * 0.13, 0.06, 0.03, 0.06, NATURE.flowers[k]!);
  bench(g, 0.24, 0.03, 0.12, true);
  lamp(g, 0.12, 0.03, 0.12, 0.28);
}

function fountain(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 0.96, 0.04, 0.96, PARKS.plaza);
  for (let k = 0; k < 4; k++) {
    const x = k % 2 === 0 ? -0.24 : 0.24;
    const z = k < 2 ? -0.24 : 0.24;
    flat(g, x - 0.22, z - 0.22, x + 0.22, z + 0.22, 0.041, k % 3 === 0 ? PARKS.tile : PARKS.tileLight);
  }
  g.cylinder(0, 0.04, 0, 0.38, 0.1, MATERIAL.stoneGrey, { segments: 14, cap: WATER });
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
  g.cylinder(0.32, 0.03, 0.3, 0.62, 0.006, NATURE.path, { segments: 14, cap: NATURE.path });
  g.cylinder(0.32, 0.036, 0.3, 0.55, 0.004, WATER, { segments: 14, cap: WATER });
  g.cylinder(0.42, 0.04, 0.42, 0.12, 0.03, NATURE.lawnLight, { segments: 8, cap: NATURE.lawnLight });
  tree(g, 0.42, 0.07, 0.42, 1.0, 9);
  // Bandstand.
  g.cylinder(-0.45, 0.03, -0.45, 0.3, 0.07, STONE, { segments: 6, cap: PARKS.gazeboFloor });
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    g.cylinder(-0.45 + Math.cos(a) * 0.24, 0.1, -0.45 - Math.sin(a) * 0.24, 0.015, 0.22, PARKS.gazeboPost, { segments: 4 });
  }
  g.cylinder(-0.45, 0.32, -0.45, 0.34, 0.2, PARKS.gazeboRoof, { segments: 6, rTop: 0 });
  g.boxC(-0.45, 0.32, -0.45, 0.06, 0.03, 0.06, GLOW.lens, { glow: LAMP });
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

function fence(g: GeoBuilder, x0: number, z0: number, x1: number, z1: number, color: number = PARKS.fence): void {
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
  const c = PARKS.zoo.giraffe;
  const dx = Math.cos(facing) * 0.06;
  const dz = Math.sin(facing) * 0.06;
  g.boxC(x, 0.13, z, 0.12, 0.08, 0.08, c);
  for (const s of [-1, 1]) {
    g.boxC(x + dx * s, 0.03, z + dz * s - 0.03, 0.02, 0.1, 0.02, shade(c, 0.8));
    g.boxC(x + dx * s, 0.03, z + dz * s + 0.03, 0.02, 0.1, 0.02, shade(c, 0.8));
  }
  beam(g, [x + dx, 0.19, z + dz], [x + dx * 1.6, 0.42, z + dz * 1.6], 0.035, c);
  g.boxC(x + dx * 1.9, 0.4, z + dz * 1.9, 0.07, 0.04, 0.04, shade(c, 0.9));
  g.boxC(x, 0.21, z, 0.05, 0.005, 0.05, PARKS.zoo.giraffeSpot);
}

function elephant(g: GeoBuilder, x: number, z: number): void {
  const c = PARKS.zoo.elephant;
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
  lawn(g, 4, 4, PARKS.zoo.lawn);
  flat(g, -1.96, -0.12, 1.96, 0.12, 0.032, PATH);
  flat(g, -0.12, -1.96, 0.12, 1.96, 0.033, PATH);
  // Savanna with giraffes (north-west).
  flat(g, -1.85, -1.85, -0.25, -0.25, 0.033, NATURE.sandPit);
  fence(g, -1.85, -1.85, -0.25, -0.25);
  giraffe(g, -1.3, -1.25, 0.4);
  giraffe(g, -0.75, -0.8, 2.2);
  tree(g, -1.6, 0.033, -0.5, 1.6, 41);
  // Elephant yard with a pond (north-east).
  flat(g, 0.25, -1.85, 1.85, -0.25, 0.033, NATURE.dirt);
  fence(g, 0.25, -1.85, 1.85, -0.25, PARKS.zoo.fence);
  g.cylinder(1.35, 0.034, -0.7, 0.32, 0.004, WATER, { segments: 12, cap: WATER });
  elephant(g, 0.75, -1.3);
  elephant(g, 1.2, -1.4);
  // Penguin pool with an ice shelf (south-west).
  g.box(-1.85, 0.03, 0.25, 1.6, 0.12, 1.6, PARKS.zoo.ice, { top: PARKS.zoo.iceTop });
  g.box(-1.7, 0.03, 0.4, 1.0, 0.125, 1.0, shade(WATER, 0.95), { top: NATURE.poolLight });
  for (let k = 0; k < 5; k++) {
    const x = -0.55 + (k % 2) * 0.14;
    const z = 0.45 + k * 0.22;
    g.boxC(x, 0.15, z, 0.04, 0.07, 0.04, PARKS.zoo.penguin);
    g.boxC(x + 0.012, 0.165, z, 0.025, 0.04, 0.03, PARKS.zoo.penguinBelly);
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
    PARKS.zoo.aviary,
    { segments: 14 },
  );
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    beam(g, [1.05 + Math.cos(a) * 0.72, 0.03, 1.05 - Math.sin(a) * 0.72], [1.05 + Math.cos(a) * 0.42, 0.75, 1.05 - Math.sin(a) * 0.42], 0.02, MATERIAL.white);
  }
  g.boxC(1.05, 0.87, 1.05, 0.06, 0.04, 0.06, GLOW.lens, { glow: LAMP });
  // Entrance gate at the south edge.
  g.boxC(-0.32, 0.03, 1.88, 0.12, 0.5, 0.12, PARKS.zoo.gatePost);
  g.boxC(0.32, 0.03, 1.88, 0.12, 0.5, 0.12, PARKS.zoo.gatePost);
  g.boxC(0, 0.5, 1.88, 0.8, 0.12, 0.14, PARKS.zoo.gate, { glow: PARKS.zoo.gateGlow });
  g.boxC(0, 0.53, 1.96, 0.5, 0.06, 0.005, PARKS.zoo.gateSign, { glow: GLOW.lamp });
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
  g.boxC(0, 0, 0, 3.94, 0.04, 3.94, PARKS.stadium.lot);
  // Pitch with mown stripes and lines.
  for (let k = 0; k < 8; k++) {
    const x0 = -1.0 + k * 0.25;
    flat(g, x0, -0.62, x0 + 0.25, 0.62, 0.045, k % 2 === 0 ? NATURE.turf : NATURE.turfLight);
  }
  flat(g, -0.006, -0.62, 0.006, 0.62, 0.047, MATERIAL.marking);
  flat(g, -1.0, -0.62, 1.0, -0.6, 0.047, MATERIAL.marking);
  flat(g, -1.0, 0.6, 1.0, 0.62, 0.047, MATERIAL.marking);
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
    const team = Math.floor((k + 3) / 7) % 2 === 0 ? PARKS.stadium.home : PARKS.stadium.away;
    bands.forEach(([ri, ro, yi, yo], b) => {
      const c = b === 1 ? PARKS.stadium.seat : team;
      g.quad(ring(a0, ri, ri * 0.82, yi), ring(a0, ro, ro * 0.82, yo), ring(a1, ro, ro * 0.82, yo), ring(a1, ri, ri * 0.82, yi), shade(c, 0.95 + (k % 2) * 0.06));
      // Riser between bands.
      if (b > 0) {
        const prev = bands[b - 1]!;
        g.quad(ring(a0, ri, ri * 0.82, prev[3]), ring(a0, ri, ri * 0.82, yi), ring(a1, ri, ri * 0.82, yi), ring(a1, ri, ri * 0.82, prev[3]), PARKS.stadium.stand);
      }
    });
    // Pitch-side wall and the outer facade.
    g.quad(ring(a0, 1.14, 0.935, 0.04), ring(a0, 1.14, 0.935, 0.1), ring(a1, 1.14, 0.935, 0.1), ring(a1, 1.14, 0.935, 0.04), PARKS.stadium.concourse);
    const facade = shade(PARKS.stadium.facade, 0.85 + 0.15 * Math.cos(a0 - 0.6));
    g.quad(ring(a0, 1.86, 1.525, 0.04), ring(a1, 1.86, 1.525, 0.04), ring(a1, 1.86, 1.525, 0.92), ring(a0, 1.86, 1.525, 0.92), facade, k % 2 === 0 && lit ? PARKS.stadium.facadeGlow : 0);
    // Roof canopy over the upper tier.
    g.quad(ring(a0, 1.88, 1.54, 0.92), ring(a1, 1.88, 1.54, 0.92), ring(a1, 1.5, 1.23, 0.98), ring(a0, 1.5, 1.23, 0.98), PARKS.stadium.roof);
    g.quad(ring(a0, 1.5, 1.23, 0.98), ring(a1, 1.5, 1.23, 0.98), ring(a1, 1.88, 1.54, 0.92), ring(a0, 1.88, 1.54, 0.92), PARKS.stadium.roofUnder);
  }
  // Floodlight masts on the diagonals.
  for (const [x, z] of [
    [-1.75, -1.65],
    [1.75, -1.65],
    [-1.75, 1.65],
    [1.75, 1.65],
  ] as const) {
    g.cylinder(x, 0.04, z, 0.045, 1.75, PARKS.stadium.mast, { segments: 6, rTop: 0.03 });
    const fx = -Math.sign(x) * 0.06;
    const fz = -Math.sign(z) * 0.06;
    g.boxC(x + fx, 1.72, z + fz, 0.3, 0.16, 0.3, PARKS.stadium.lampBox);
    g.boxC(x + fx * 1.6, 1.74, z + fz * 1.6, 0.26, 0.12, 0.26, PARKS.stadium.floodlight, { glow: lit ? PARKS.stadium.floodlightGlow : PARKS.stadium.floodlightDim });
  }
}

function marina(g: GeoBuilder): void {
  // Land side (-Z): quay, clubhouse and boat shed. Water side (+Z): boardwalk and finger piers.
  g.boxC(0, 0, -0.45, 2.96, 0.04, 2.06, PARKS.marina.ground);
  g.box(-1.45, 0.04, -1.42, 1.2, 0.45, 0.8, PARKS.marina.club, { top: PARKS.marina.clubTop });
  g.windows(-1.45, 0.08, -1.42, 1.2, 0.34, 0.8, { rows: 1, cols: 6, lit: 0.85, glow: LAMP, seed: 5 });
  g.gable(-0.85, 0.49, -1.02, 1.3, 0.24, 0.9, PARKS.marina.clubRoof, 'x');
  g.boxC(-0.85, 0.73, -1.02, 0.05, 0.25, 0.05, MATERIAL.white);
  tri2(g, [-0.85, 0.98, -1.02], [-0.85, 0.86, -1.02], [-0.7, 0.92, -1.02], PARKS.marina.pennant);
  g.box(0.3, 0.04, -1.42, 1.1, 0.5, 0.9, PARKS.marina.shed, { top: PARKS.marina.shedTop });
  g.gable(0.85, 0.54, -0.97, 1.1, 0.2, 0.9, PARKS.marina.shedRoof, 'x');
  g.box(0.55, 0.04, -0.53, 0.6, 0.38, 0.02, PARKS.marina.shedDoor);
  // Boardwalk along the shore.
  g.box(-1.48, 0.0, 0.55, 2.96, 0.06, 0.95, MATERIAL.deck, { top: PARKS.marina.deckTop });
  for (let k = 0; k < 12; k++) flat(g, -1.48 + k * 0.247, 0.56, -1.48 + k * 0.247 + 0.01, 1.5, 0.061, PARKS.marina.plank);
  // Finger piers reaching into the water.
  for (const x of [-1.05, -0.05, 0.95]) {
    g.box(x - 0.07, -0.04, 1.5, 0.14, 0.08, 1.1, MATERIAL.deck, { top: PARKS.marina.deckTop });
    for (const z of [1.7, 2.1, 2.5]) g.boxC(x, -0.3, z, 0.04, 0.36, 0.04, PARKS.marina.pile);
  }
  for (const x of [-1.3, -0.3, 0.7, 1.35]) lamp(g, x, 0.06, 0.62, 0.3);
  g.boxC(1.2, 0.06, 1.1, 0.12, 0.08, 0.12, MATERIAL.caution);
}

/** A moored sailing boat around its own origin (animated separately). */
export function buildBoat(g: GeoBuilder, variant: number): void {
  const hull = PARKS.boat.hulls[variant % 3]!;
  const L = 0.42;
  const W = 0.13;
  // Hull: a box with a pointed bow (+Z).
  g.box(-W / 2, -0.02, -L / 2, W, 0.07, L * 0.75, hull, { top: PARKS.boat.deck });
  tri2(g, [-W / 2, 0.05, L * 0.25], [W / 2, 0.05, L * 0.25], [0, 0.05, L / 2], PARKS.boat.deck);
  tri2(g, [W / 2, -0.02, L * 0.25], [0, -0.02, L / 2], [0, 0.05, L / 2], shade(hull, 0.9));
  tri2(g, [W / 2, -0.02, L * 0.25], [0, 0.05, L / 2], [W / 2, 0.05, L * 0.25], shade(hull, 0.9));
  tri2(g, [-W / 2, -0.02, L * 0.25], [-W / 2, 0.05, L * 0.25], [0, 0.05, L / 2], shade(hull, 0.8));
  tri2(g, [-W / 2, -0.02, L * 0.25], [0, 0.05, L / 2], [0, -0.02, L / 2], shade(hull, 0.8));
  g.boxC(0, 0.05, -0.06, 0.08, 0.05, 0.12, PARKS.boat.cabin, { glow: PARKS.boat.cabinGlow });
  if (variant % 2 === 0) {
    g.cylinder(0, 0.05, 0.02, 0.008, 0.5, PARKS.boat.mast, { segments: 4 });
    tri2(g, [0, 0.1, 0.03], [0, 0.53, 0.03], [0, 0.1, -0.17], PARKS.boat.sail);
    tri2(g, [0, 0.12, 0.05], [0, 0.42, 0.05], [0, 0.12, 0.18], PARKS.boat.jib);
  } else {
    g.boxC(0, 0.1, -0.02, 0.07, 0.06, 0.1, MATERIAL.white);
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
