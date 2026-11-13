/** Hand-crafted procedural models of the five milestone buildings (model space: footprint centred, ground at Y = 0). */
import { shade, type GeoBuilder, type V3 } from '@core/render';
import { REWARD_DEFS } from '../contracts';
import { beam, lathe, quad2, tree, tri2 } from './shapes';

const STONE = 0xd9d2c3;
const MARBLE = 0xece7dc;
const GOLD = 0xd9b04a;
const LAMP = 0xffdc9a;
const WATER = 0x4f9fd2;
const GRASS = 0x6fb35a;

function flat(g: GeoBuilder, x0: number, z0: number, x1: number, z1: number, y: number, color: number): void {
  g.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], color);
}

function lantern(g: GeoBuilder, x: number, y: number, z: number, h = 0.3): void {
  g.cylinder(x, y, z, 0.012, h, 0x33373d, { segments: 4 });
  g.boxC(x, y + h, z, 0.05, 0.06, 0.05, 0xf3e3c0, { glow: LAMP });
}

/** Founder's Lodge: a log lodge with a stone chimney, porch and flag. */
function lodge(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 1.96, 0.03, 1.96, GRASS, { top: 0x78ba62 });
  flat(g, -0.12, 0.25, 0.12, 0.98, 0.032, 0xcdbb8f);
  const log = 0x8a5a36;
  g.box(-0.6, 0.03, -0.55, 1.2, 0.48, 0.8, log, { top: 0x6b4428 });
  for (let k = 1; k < 6; k++) {
    const y = 0.03 + k * 0.08;
    g.box(-0.61, y, -0.56, 1.22, 0.012, 0.82, shade(log, 0.75));
  }
  g.windows(-0.6, 0.12, -0.55, 1.2, 0.3, 0.8, { rows: 1, cols: 4, lit: 0.9, glow: LAMP, seed: 71, color: 0x3a2a1c });
  g.gable(0, 0.51, -0.15, 1.36, 0.42, 0.98, 0x2f5a3a, 'x');
  // Stone chimney.
  g.box(0.36, 0.03, -0.62, 0.2, 1.05, 0.2, 0x8f8a80, { top: 0x5b5752 });
  // Porch with posts and a little roof.
  g.box(-0.45, 0.03, 0.25, 0.9, 0.05, 0.28, 0xa8805a);
  for (const x of [-0.42, 0.42]) g.box(x - 0.02, 0.08, 0.48, 0.04, 0.26, 0.04, 0x6b4428);
  quad2(g, [-0.5, 0.36, 0.25], [0.5, 0.36, 0.25], [0.5, 0.3, 0.55], [-0.5, 0.3, 0.55], 0x2f5a3a);
  // Flagpole.
  g.cylinder(-0.75, 0.03, 0.55, 0.012, 0.9, 0xdedede, { segments: 4 });
  quad2(g, [-0.75, 0.92, 0.55], [-0.75, 0.78, 0.55], [-0.5, 0.8, 0.55], [-0.5, 0.92, 0.55], 0x2f7fb5);
  tree(g, -0.75, 0.03, -0.7, 1.7, 81, true);
  tree(g, 0.78, 0.03, -0.72, 1.6, 82, true);
  tree(g, 0.8, 0.03, 0.62, 1.4, 83);
  lantern(g, 0.2, 0.03, 0.7);
  lantern(g, -0.2, 0.03, 0.7);
}

/** Civic Hall: steps, a colonnade, a pediment and a dome on a drum. */
function hall(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 2.96, 0.04, 2.96, 0xc8c0b0);
  flat(g, -0.3, 0.9, 0.3, 1.48, 0.041, 0xbdb4a2);
  for (let k = 0; k < 3; k++) g.boxC(0, 0.04 + k * 0.06, 0.1 - k * 0.07, 2.3 - k * 0.12, 0.06, 1.95 - k * 0.14, STONE);
  const y = 0.22;
  // Main block.
  g.box(-1.0, y, -0.85, 2.0, 0.62, 1.15, MARBLE, { top: 0xd6cfc0 });
  g.windows(-1.0, y + 0.08, -0.85, 2.0, 0.46, 1.15, { rows: 2, cols: 8, lit: 0.6, glow: LAMP, seed: 91, color: 0x4a4438 });
  // Portico.
  g.box(-0.7, y, 0.3, 1.4, 0.04, 0.42, STONE);
  for (let k = 0; k < 6; k++) g.cylinder(-0.6 + k * 0.24, y + 0.04, 0.6, 0.045, 0.54, 0xf3efe6, { segments: 8 });
  g.box(-0.72, y + 0.58, 0.28, 1.44, 0.08, 0.46, STONE);
  g.gable(0, y + 0.66, 0.51, 1.44, 0.22, 0.46, 0xe4ddce, 'z');
  // Drum, dome, lantern.
  g.cylinder(0, y + 0.62, -0.28, 0.5, 0.3, MARBLE, { segments: 16 });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    g.boxC(Math.cos(a) * 0.5, y + 0.66, -0.28 - Math.sin(a) * 0.5, 0.06, 0.2, 0.06, 0xf6f2ea);
  }
  const dome: Array<[number, number]> = [];
  for (let k = 0; k <= 6; k++) {
    const t = (k / 6) * (Math.PI / 2);
    dome.push([Math.max(0.001, Math.cos(t) * 0.5), y + 0.92 + Math.sin(t) * 0.48]);
  }
  lathe(g, 0, -0.28, dome, 0x6f9a8a, { segments: 16 });
  g.cylinder(0, y + 1.4, -0.28, 0.08, 0.16, MARBLE, { segments: 8 });
  g.cylinder(0, y + 1.56, -0.28, 0.1, 0.1, GOLD, { segments: 8, rTop: 0, glow: 0x7a5a20 });
  // Clock face on the drum.
  g.cylinder(0, y + 0.7, 0.215, 0.11, 0.01, 0xfdf6e0, { segments: 12, glow: 0xfff0c0 });
  // Flags on the corners.
  for (const x of [-1.25, 1.25]) {
    g.cylinder(x, 0.04, 1.2, 0.012, 0.8, 0xdedede, { segments: 4 });
    quad2(g, [x, 0.82, 1.2], [x, 0.7, 1.2], [x + 0.2, 0.72, 1.2], [x + 0.2, 0.82, 1.2], x < 0 ? 0xc0392b : 0x2f5f9e);
  }
  lantern(g, -0.35, 0.04, 1.3);
  lantern(g, 0.35, 0.04, 1.3);
  tree(g, -1.25, 0.04, -1.2, 1.5, 93);
  tree(g, 1.25, 0.04, -1.2, 1.5, 94);
}

/** Founders' Monument: a gilded obelisk on a stepped plinth, floodlit at night. */
function monument(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 0.96, 0.04, 0.96, 0xcfc7b7);
  g.boxC(0, 0.04, 0, 0.62, 0.08, 0.62, STONE);
  g.boxC(0, 0.12, 0, 0.44, 0.1, 0.44, shade(STONE, 1.04));
  // Tapered shaft.
  const y0 = 0.22;
  const h = 1.6;
  const b = 0.13;
  const t = 0.08;
  const sides: Array<[V3, V3, V3, V3]> = [
    [[-b, y0, b], [b, y0, b], [t, y0 + h, t], [-t, y0 + h, t]],
    [[b, y0, b], [b, y0, -b], [t, y0 + h, -t], [t, y0 + h, t]],
    [[b, y0, -b], [-b, y0, -b], [-t, y0 + h, -t], [t, y0 + h, -t]],
    [[-b, y0, -b], [-b, y0, b], [-t, y0 + h, t], [-t, y0 + h, -t]],
  ];
  sides.forEach(([a, c, d, e], k) => g.quad(a, c, d, e, shade(0xe8e2d4, 1 - k * 0.07)));
  g.pyramid(0, y0 + h, 0, t * 2, 0.16, t * 2, GOLD);
  g.boxC(0, y0 + h + 0.12, 0, 0.03, 0.03, 0.03, 0xffe9a0, { glow: 0xffd870 });
  // Bronze plaque and floodlights.
  g.boxC(0, 0.14, 0.225, 0.2, 0.08, 0.01, 0x8a6a3a);
  for (const [x, z] of [
    [-0.4, -0.4],
    [0.4, -0.4],
    [-0.4, 0.4],
    [0.4, 0.4],
  ] as const) {
    g.boxC(x, 0.04, z, 0.08, 0.05, 0.08, 0x3a3e44, { glow: LAMP });
  }
}

/** Otter Pavilion: a pond garden with lily pads, an arched bridge, a pagoda-roofed pavilion and the otter fountain. */
function otterPavilion(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 2.96, 0.03, 2.96, GRASS, { top: 0x7cbd63 });
  // Pond with a stone rim.
  g.cylinder(0.2, 0.03, 0.25, 1.15, 0.02, 0xbdb5a5, { segments: 18, cap: 0xbdb5a5 });
  g.cylinder(0.2, 0.031, 0.25, 1.05, 0.02, WATER, { segments: 18, cap: WATER });
  for (let k = 0; k < 9; k++) {
    const a = k * 2.4;
    const r = 0.35 + (k % 3) * 0.22;
    g.cylinder(0.2 + Math.cos(a) * r, 0.052, 0.25 - Math.sin(a) * r, 0.07, 0.004, 0x4f9a3f, { segments: 6, cap: 0x5fae4a });
    if (k % 3 === 0) g.boxC(0.2 + Math.cos(a) * r, 0.056, 0.25 - Math.sin(a) * r, 0.03, 0.02, 0.03, 0xf2a7c3);
  }
  // Arched red bridge across the pond.
  const arch = (t: number): V3 => [-0.85 + t * 1.3, 0.06 + Math.sin(t * Math.PI) * 0.22, 0.25 + 0.5];
  for (let k = 0; k < 6; k++) {
    const a = arch(k / 6);
    const b = arch((k + 1) / 6);
    quad2(g, [a[0], a[1], a[2] - 0.09], [b[0], b[1], b[2] - 0.09], [b[0], b[1], b[2] + 0.09], [a[0], a[1], a[2] + 0.09], 0xb5402f);
    beam(g, [a[0], a[1] + 0.08, a[2] - 0.09], [b[0], b[1] + 0.08, b[2] - 0.09], 0.02, 0x8a2f22);
    beam(g, [a[0], a[1] + 0.08, a[2] + 0.09], [b[0], b[1] + 0.08, b[2] + 0.09], 0.02, 0x8a2f22);
  }
  // Pavilion with a sweeping two-tier roof.
  const px = -0.85;
  const pz = -0.85;
  g.boxC(px, 0.03, pz, 0.8, 0.06, 0.8, STONE);
  for (const [dx, dz] of [
    [-0.3, -0.3],
    [0.3, -0.3],
    [-0.3, 0.3],
    [0.3, 0.3],
  ] as const) {
    g.cylinder(px + dx, 0.09, pz + dz, 0.03, 0.42, 0x8a2f22, { segments: 6 });
  }
  g.pyramid(px, 0.5, pz, 1.0, 0.18, 1.0, 0x2f6b5a);
  g.boxC(px, 0.5, pz, 0.7, 0.05, 0.7, 0x24584a);
  g.pyramid(px, 0.62, pz, 0.6, 0.3, 0.6, 0x3a7d68);
  g.cylinder(px, 0.92, pz, 0.03, 0.14, GOLD, { segments: 6, rTop: 0 });
  g.boxC(px, 0.42, pz, 0.08, 0.08, 0.08, 0xf7d9a0, { glow: LAMP });
  // The otter on its rock, spouting water (spray particles come from the client).
  const ox = 0.35;
  const oz = 0.05;
  g.cylinder(ox, 0.03, oz, 0.2, 0.12, 0x7d7a72, { segments: 7, rTop: 0.12 });
  const fur = 0x7a4f2e;
  beam(g, [ox, 0.15, oz], [ox, 0.42, oz - 0.04], 0.12, fur);
  g.boxC(ox, 0.42, oz - 0.06, 0.12, 0.1, 0.12, shade(fur, 1.1));
  g.boxC(ox, 0.44, oz + 0.005, 0.06, 0.04, 0.04, 0xc8a27a);
  g.boxC(ox - 0.035, 0.5, oz - 0.06, 0.025, 0.025, 0.025, shade(fur, 0.8));
  g.boxC(ox + 0.035, 0.5, oz - 0.06, 0.025, 0.025, 0.025, shade(fur, 0.8));
  beam(g, [ox, 0.17, oz - 0.06], [ox + 0.05, 0.08, oz - 0.24], 0.06, shade(fur, 0.9));
  beam(g, [ox - 0.06, 0.3, oz + 0.02], [ox - 0.03, 0.36, oz + 0.07], 0.035, fur);
  beam(g, [ox + 0.06, 0.3, oz + 0.02], [ox + 0.03, 0.36, oz + 0.07], 0.035, fur);
  // Lanterns and trees around the garden.
  for (const [x, z] of [
    [1.2, -1.2],
    [-1.25, 0.6],
    [1.25, 1.25],
    [-0.2, -1.25],
  ] as const) {
    lantern(g, x, 0.03, z, 0.26);
  }
  tree(g, 1.2, 0.03, -0.6, 1.6, 111);
  tree(g, -1.25, 0.03, 1.25, 1.5, 112, true);
  tree(g, 0.6, 0.03, -1.25, 1.3, 113);
}

/** A vertical disc in the XY plane at depth z, both sides. */
function disc(g: GeoBuilder, cx: number, cy: number, z: number, r: number, color: number, glow = 0, n = 16): void {
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2;
    const a1 = ((k + 1) / n) * Math.PI * 2;
    tri2(g, [cx, cy, z], [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, z], [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, z], color, glow);
  }
}

/** Skyline Medal Plaza: a paved plaza crowned by a giant medal on a ribbon. */
function medalPlaza(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 1.96, 0.04, 1.96, 0xd6cfc0);
  for (let k = 0; k < 4; k++) {
    const x = k % 2 === 0 ? -0.48 : 0.48;
    const z = k < 2 ? -0.48 : 0.48;
    flat(g, x - 0.44, z - 0.44, x + 0.44, z + 0.44, 0.041, k % 3 === 0 ? 0xc7bfae : 0xe2dbcc);
  }
  // Stepped pedestal.
  g.boxC(0, 0.04, 0, 0.8, 0.1, 0.5, STONE);
  g.boxC(0, 0.14, 0, 0.6, 0.12, 0.36, shade(STONE, 1.05));
  g.boxC(0, 0.26, 0, 0.16, 0.6, 0.12, 0x8a8f96);
  // Ribbon in two colours.
  quad2(g, [-0.18, 1.55, -0.045], [-0.05, 1.55, -0.045], [0.06, 1.0, -0.045], [-0.07, 1.0, -0.045], 0xc0392b);
  quad2(g, [0.05, 1.55, -0.055], [0.18, 1.55, -0.055], [0.07, 1.0, -0.055], [-0.06, 1.0, -0.055], 0x2f5f9e);
  // The medal: rim, face and a star, glowing gold at night.
  disc(g, 0, 0.78, 0, 0.36, 0xb8902e, 0x6a4a10, 20);
  disc(g, 0, 0.78, 0.02, 0.3, GOLD, 0xa07a20, 20);
  disc(g, 0, 0.78, -0.02, 0.3, GOLD, 0xa07a20, 20);
  for (const z of [0.03, -0.03]) {
    for (let k = 0; k < 5; k++) {
      const a = Math.PI / 2 + (k / 5) * Math.PI * 2;
      const a0 = a - Math.PI / 5;
      const a1 = a + Math.PI / 5;
      tri2(g, [Math.cos(a) * 0.2, 0.78 + Math.sin(a) * 0.2, z], [Math.cos(a0) * 0.08, 0.78 + Math.sin(a0) * 0.08, z], [Math.cos(a1) * 0.08, 0.78 + Math.sin(a1) * 0.08, z], 0xfff1b0, 0xffe080);
    }
    disc(g, 0, 0.78, z, 0.085, 0xfff1b0, 0xffe080, 10);
  }
  // Fountain jets in the corners and flag poles.
  for (const [x, z] of [
    [-0.75, -0.75],
    [0.75, -0.75],
    [-0.75, 0.75],
    [0.75, 0.75],
  ] as const) {
    g.cylinder(x, 0.04, z, 0.16, 0.05, 0xbdb5a5, { segments: 10, cap: WATER });
    g.cylinder(x * 0.85, 0.04, -z * 0.15, 0.012, 0.7, 0xdedede, { segments: 4 });
  }
  lantern(g, 0, 0.04, 0.75, 0.3);
  lantern(g, 0, 0.04, -0.75, 0.3);
}

export const REWARD_MODELS: Record<string, (g: GeoBuilder) => void> = {
  [REWARD_DEFS.lodge]: lodge,
  [REWARD_DEFS.hall]: hall,
  [REWARD_DEFS.monument]: monument,
  [REWARD_DEFS.otter]: otterPavilion,
  [REWARD_DEFS.plaza]: medalPlaza,
};

/** Particle emitters in model space. */
export const REWARD_EFFECTS: Record<string, Array<{ kind: 'smoke' | 'spray'; x: number; y: number; z: number; rate: number; radius: number }>> = {
  [REWARD_DEFS.lodge]: [{ kind: 'smoke', x: 0.46, y: 1.1, z: -0.52, rate: 2, radius: 0.04 }],
  [REWARD_DEFS.otter]: [
    { kind: 'spray', x: 0.35, y: 0.5, z: 0.02, rate: 10, radius: 0.02 },
    { kind: 'spray', x: 0.2, y: 0.06, z: 0.6, rate: 3, radius: 0.5 },
  ],
  [REWARD_DEFS.plaza]: [
    { kind: 'spray', x: -0.75, y: 0.1, z: -0.75, rate: 4, radius: 0.03 },
    { kind: 'spray', x: 0.75, y: 0.1, z: 0.75, rate: 4, radius: 0.03 },
  ],
};
