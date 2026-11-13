/** Hand-crafted procedural models of the five milestone buildings (model space: footprint centred, ground at Y = 0). */
import { GLOW, MATERIAL, NATURE, REWARDS, shade, type GeoBuilder, type V3 } from '@core/render';
import { REWARD_DEFS } from '../contracts';
import { beam, lathe, quad2, tree, tri2 } from './shapes';

const STONE = REWARDS.stone;
const MARBLE = REWARDS.marble;
const GOLD = REWARDS.gold;
const LAMP = GLOW.lamp;
const WATER = NATURE.pool;
const GRASS = NATURE.lawn;

function flat(g: GeoBuilder, x0: number, z0: number, x1: number, z1: number, y: number, color: number): void {
  g.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], color);
}

function lantern(g: GeoBuilder, x: number, y: number, z: number, h = 0.3): void {
  g.cylinder(x, y, z, 0.012, h, MATERIAL.iron, { segments: 4 });
  g.boxC(x, y + h, z, 0.05, 0.06, 0.05, REWARDS.lantern, { glow: LAMP });
}

/** Founder's Lodge: a log lodge with a stone chimney, porch and flag. */
function lodge(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 1.96, 0.03, 1.96, GRASS, { top: NATURE.lawnLight });
  flat(g, -0.12, 0.25, 0.12, 0.98, 0.032, MATERIAL.sandstone);
  const log = REWARDS.lodge.log;
  g.box(-0.6, 0.03, -0.55, 1.2, 0.48, 0.8, log, { top: REWARDS.lodge.logTop });
  for (let k = 1; k < 6; k++) {
    const y = 0.03 + k * 0.08;
    g.box(-0.61, y, -0.56, 1.22, 0.012, 0.82, shade(log, 0.75));
  }
  g.windows(-0.6, 0.12, -0.55, 1.2, 0.3, 0.8, { rows: 1, cols: 4, lit: 0.9, glow: LAMP, seed: 71, color: REWARDS.lodge.window });
  g.gable(0, 0.51, -0.15, 1.36, 0.42, 0.98, REWARDS.lodge.roof, 'x');
  // Stone chimney.
  g.box(0.36, 0.03, -0.62, 0.2, 1.05, 0.2, MATERIAL.concreteDark, { top: REWARDS.lodge.chimneyTop });
  // Porch with posts and a little roof.
  g.box(-0.45, 0.03, 0.25, 0.9, 0.05, 0.28, MATERIAL.woodLight);
  for (const x of [-0.42, 0.42]) g.box(x - 0.02, 0.08, 0.48, 0.04, 0.26, 0.04, REWARDS.lodge.logTop);
  quad2(g, [-0.5, 0.36, 0.25], [0.5, 0.36, 0.25], [0.5, 0.3, 0.55], [-0.5, 0.3, 0.55], REWARDS.lodge.roof);
  // Flagpole.
  g.cylinder(-0.75, 0.03, 0.55, 0.012, 0.9, MATERIAL.pole, { segments: 4 });
  quad2(g, [-0.75, 0.92, 0.55], [-0.75, 0.78, 0.55], [-0.5, 0.8, 0.55], [-0.5, 0.92, 0.55], REWARDS.lodge.flag);
  tree(g, -0.75, 0.03, -0.7, 1.7, 81, true);
  tree(g, 0.78, 0.03, -0.72, 1.6, 82, true);
  tree(g, 0.8, 0.03, 0.62, 1.4, 83);
  lantern(g, 0.2, 0.03, 0.7);
  lantern(g, -0.2, 0.03, 0.7);
}

/** Civic Hall: steps, a colonnade, a pediment and a dome on a drum. */
function hall(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 2.96, 0.04, 2.96, MATERIAL.stoneDark);
  flat(g, -0.3, 0.9, 0.3, 1.48, 0.041, MATERIAL.stoneGrey);
  for (let k = 0; k < 3; k++) g.boxC(0, 0.04 + k * 0.06, 0.1 - k * 0.07, 2.3 - k * 0.12, 0.06, 1.95 - k * 0.14, STONE);
  const y = 0.22;
  // Main block.
  g.box(-1.0, y, -0.85, 2.0, 0.62, 1.15, MARBLE, { top: REWARDS.hall.roof });
  g.windows(-1.0, y + 0.08, -0.85, 2.0, 0.46, 1.15, { rows: 2, cols: 8, lit: 0.6, glow: LAMP, seed: 91, color: REWARDS.hall.window });
  // Portico.
  g.box(-0.7, y, 0.3, 1.4, 0.04, 0.42, STONE);
  for (let k = 0; k < 6; k++) g.cylinder(-0.6 + k * 0.24, y + 0.04, 0.6, 0.045, 0.54, REWARDS.hall.column, { segments: 8 });
  g.box(-0.72, y + 0.58, 0.28, 1.44, 0.08, 0.46, STONE);
  g.gable(0, y + 0.66, 0.51, 1.44, 0.22, 0.46, REWARDS.hall.pediment, 'z');
  // Drum, dome, lantern.
  g.cylinder(0, y + 0.62, -0.28, 0.5, 0.3, MARBLE, { segments: 16 });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    g.boxC(Math.cos(a) * 0.5, y + 0.66, -0.28 - Math.sin(a) * 0.5, 0.06, 0.2, 0.06, REWARDS.hall.drum);
  }
  const dome: Array<[number, number]> = [];
  for (let k = 0; k <= 6; k++) {
    const t = (k / 6) * (Math.PI / 2);
    dome.push([Math.max(0.001, Math.cos(t) * 0.5), y + 0.92 + Math.sin(t) * 0.48]);
  }
  lathe(g, 0, -0.28, dome, REWARDS.hall.dome, { segments: 16 });
  g.cylinder(0, y + 1.4, -0.28, 0.08, 0.16, MARBLE, { segments: 8 });
  g.cylinder(0, y + 1.56, -0.28, 0.1, 0.1, GOLD, { segments: 8, rTop: 0, glow: REWARDS.hall.finialGlow });
  // Clock face on the drum.
  g.cylinder(0, y + 0.7, 0.215, 0.11, 0.01, REWARDS.hall.clock, { segments: 12, glow: GLOW.pale });
  // Flags on the corners.
  for (const x of [-1.25, 1.25]) {
    g.cylinder(x, 0.04, 1.2, 0.012, 0.8, MATERIAL.pole, { segments: 4 });
    quad2(g, [x, 0.82, 1.2], [x, 0.7, 1.2], [x + 0.2, 0.72, 1.2], [x + 0.2, 0.82, 1.2], x < 0 ? REWARDS.flagRed : REWARDS.flagBlue);
  }
  lantern(g, -0.35, 0.04, 1.3);
  lantern(g, 0.35, 0.04, 1.3);
  tree(g, -1.25, 0.04, -1.2, 1.5, 93);
  tree(g, 1.25, 0.04, -1.2, 1.5, 94);
}

/** Founders' Monument: a gilded obelisk on a stepped plinth, floodlit at night. */
function monument(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 0.96, 0.04, 0.96, REWARDS.monument.ground);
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
  sides.forEach(([a, c, d, e], k) => g.quad(a, c, d, e, shade(REWARDS.monument.obelisk, 1 - k * 0.07)));
  g.pyramid(0, y0 + h, 0, t * 2, 0.16, t * 2, GOLD);
  g.boxC(0, y0 + h + 0.12, 0, 0.03, 0.03, 0.03, REWARDS.monument.tip, { glow: GLOW.lamp });
  // Bronze plaque and floodlights.
  g.boxC(0, 0.14, 0.225, 0.2, 0.08, 0.01, REWARDS.monument.plaque);
  for (const [x, z] of [
    [-0.4, -0.4],
    [0.4, -0.4],
    [-0.4, 0.4],
    [0.4, 0.4],
  ] as const) {
    g.boxC(x, 0.04, z, 0.08, 0.05, 0.08, REWARDS.monument.light, { glow: LAMP });
  }
}

/** Otter Pavilion: a pond garden with lily pads, an arched bridge, a pagoda-roofed pavilion and the otter fountain. */
function otterPavilion(g: GeoBuilder): void {
  g.boxC(0, 0, 0, 2.96, 0.03, 2.96, GRASS, { top: NATURE.lawnLight });
  // Pond with a stone rim.
  g.cylinder(0.2, 0.03, 0.25, 1.15, 0.02, MATERIAL.stoneGrey, { segments: 18, cap: MATERIAL.stoneGrey });
  g.cylinder(0.2, 0.031, 0.25, 1.05, 0.02, WATER, { segments: 18, cap: WATER });
  for (let k = 0; k < 9; k++) {
    const a = k * 2.4;
    const r = 0.35 + (k % 3) * 0.22;
    g.cylinder(0.2 + Math.cos(a) * r, 0.052, 0.25 - Math.sin(a) * r, 0.07, 0.004, REWARDS.pavilion.lily, { segments: 6, cap: REWARDS.pavilion.lilyTop });
    if (k % 3 === 0) g.boxC(0.2 + Math.cos(a) * r, 0.056, 0.25 - Math.sin(a) * r, 0.03, 0.02, 0.03, NATURE.blossom);
  }
  // Arched red bridge across the pond.
  const arch = (t: number): V3 => [-0.85 + t * 1.3, 0.06 + Math.sin(t * Math.PI) * 0.22, 0.25 + 0.5];
  for (let k = 0; k < 6; k++) {
    const a = arch(k / 6);
    const b = arch((k + 1) / 6);
    quad2(g, [a[0], a[1], a[2] - 0.09], [b[0], b[1], b[2] - 0.09], [b[0], b[1], b[2] + 0.09], [a[0], a[1], a[2] + 0.09], REWARDS.pavilion.bridge);
    beam(g, [a[0], a[1] + 0.08, a[2] - 0.09], [b[0], b[1] + 0.08, b[2] - 0.09], 0.02, REWARDS.pavilion.bridgeRail);
    beam(g, [a[0], a[1] + 0.08, a[2] + 0.09], [b[0], b[1] + 0.08, b[2] + 0.09], 0.02, REWARDS.pavilion.bridgeRail);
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
    g.cylinder(px + dx, 0.09, pz + dz, 0.03, 0.42, REWARDS.pavilion.bridgeRail, { segments: 6 });
  }
  g.pyramid(px, 0.5, pz, 1.0, 0.18, 1.0, REWARDS.pavilion.roof);
  g.boxC(px, 0.5, pz, 0.7, 0.05, 0.7, REWARDS.pavilion.eave);
  g.pyramid(px, 0.62, pz, 0.6, 0.3, 0.6, REWARDS.pavilion.roofTop);
  g.cylinder(px, 0.92, pz, 0.03, 0.14, GOLD, { segments: 6, rTop: 0 });
  g.boxC(px, 0.42, pz, 0.08, 0.08, 0.08, REWARDS.pavilion.lantern, { glow: LAMP });
  // The otter on its rock, spouting water (spray particles come from the client).
  const ox = 0.35;
  const oz = 0.05;
  g.cylinder(ox, 0.03, oz, 0.2, 0.12, REWARDS.pavilion.rock, { segments: 7, rTop: 0.12 });
  const fur = REWARDS.pavilion.otter;
  beam(g, [ox, 0.15, oz], [ox, 0.42, oz - 0.04], 0.12, fur);
  g.boxC(ox, 0.42, oz - 0.06, 0.12, 0.1, 0.12, shade(fur, 1.1));
  g.boxC(ox, 0.44, oz + 0.005, 0.06, 0.04, 0.04, REWARDS.pavilion.otterFace);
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
  g.boxC(0, 0, 0, 1.96, 0.04, 1.96, REWARDS.medal.plaza);
  for (let k = 0; k < 4; k++) {
    const x = k % 2 === 0 ? -0.48 : 0.48;
    const z = k < 2 ? -0.48 : 0.48;
    flat(g, x - 0.44, z - 0.44, x + 0.44, z + 0.44, 0.041, k % 3 === 0 ? REWARDS.medal.tile : REWARDS.medal.tileLight);
  }
  // Stepped pedestal.
  g.boxC(0, 0.04, 0, 0.8, 0.1, 0.5, STONE);
  g.boxC(0, 0.14, 0, 0.6, 0.12, 0.36, shade(STONE, 1.05));
  g.boxC(0, 0.26, 0, 0.16, 0.6, 0.12, MATERIAL.steel);
  // Ribbon in two colours.
  quad2(g, [-0.18, 1.55, -0.045], [-0.05, 1.55, -0.045], [0.06, 1.0, -0.045], [-0.07, 1.0, -0.045], REWARDS.flagRed);
  quad2(g, [0.05, 1.55, -0.055], [0.18, 1.55, -0.055], [0.07, 1.0, -0.055], [-0.06, 1.0, -0.055], REWARDS.flagBlue);
  // The medal: rim, face and a star, glowing gold at night.
  disc(g, 0, 0.78, 0, 0.36, REWARDS.goldDark, REWARDS.medal.rimGlow, 20);
  disc(g, 0, 0.78, 0.02, 0.3, GOLD, REWARDS.medal.goldGlow, 20);
  disc(g, 0, 0.78, -0.02, 0.3, GOLD, REWARDS.medal.goldGlow, 20);
  for (const z of [0.03, -0.03]) {
    for (let k = 0; k < 5; k++) {
      const a = Math.PI / 2 + (k / 5) * Math.PI * 2;
      const a0 = a - Math.PI / 5;
      const a1 = a + Math.PI / 5;
      tri2(g, [Math.cos(a) * 0.2, 0.78 + Math.sin(a) * 0.2, z], [Math.cos(a0) * 0.08, 0.78 + Math.sin(a0) * 0.08, z], [Math.cos(a1) * 0.08, 0.78 + Math.sin(a1) * 0.08, z], REWARDS.medal.star, REWARDS.medal.starGlow);
    }
    disc(g, 0, 0.78, z, 0.085, REWARDS.medal.star, REWARDS.medal.starGlow, 10);
  }
  // Fountain jets in the corners and flag poles.
  for (const [x, z] of [
    [-0.75, -0.75],
    [0.75, -0.75],
    [-0.75, 0.75],
    [0.75, 0.75],
  ] as const) {
    g.cylinder(x, 0.04, z, 0.16, 0.05, MATERIAL.stoneGrey, { segments: 10, cap: WATER });
    g.cylinder(x * 0.85, 0.04, -z * 0.15, 0.012, 0.7, MATERIAL.pole, { segments: 4 });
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
