/**
 * Four hand-crafted arcology models, each with its own silhouette and night lighting.
 * Model space: 4 x 4 footprint centred on the origin, ground at Y = 0.
 * `lit` (0..1) is the share of windows lit at night, following how full the arcology is.
 */
import { mixColor, shade, type GeoBuilder, type V3 } from '@core/render';
import { ARCOLOGY_DEFS } from '../contracts';
import { beam, lathe, quad2, torus, tree, tri2 } from './shapes';

const WARM = 0xffd896;
const COOL = 0xc6ecff;

/** Beacon Commons: a stepped glass ziggurat with a light mast. */
function beacon(g: GeoBuilder, lit: number): void {
  g.boxC(0, 0, 0, 3.94, 0.14, 3.94, 0xa3a7aa, { top: 0xbfc3c4 });
  const tiers = 6;
  let y = 0.14;
  for (let k = 0; k < tiers; k++) {
    const s = 3.55 - k * 0.5;
    const h = 0.44;
    const glass = mixColor(0x4f7f99, 0x7fb3c6, k / tiers);
    g.boxC(0, y, 0, s, h, s, glass, { top: 0xdfe6e4 });
    g.windows(-s / 2, y + 0.03, -s / 2, s, h - 0.06, s, { rows: 2, cols: Math.round(s / 0.2), lit, glow: k % 2 ? WARM : COOL, seed: 100 + k, color: 0x2c4a5c });
    // Planters along the terrace edge.
    if (k < tiers - 1) {
      const t = s / 2 - 0.12;
      for (const [x0, z0, x1, z1] of [
        [-t, -t, t, -t],
        [-t, t, t, t],
        [-t, -t, -t, t],
        [t, -t, t, t],
      ] as const) {
        beam(g, [x0, y + h + 0.04, z0], [x1, y + h + 0.04, z1], 0.07, 0x5f9a48);
      }
    }
    // Glass fins on the corners.
    for (const [cx, cz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      g.boxC((cx * s) / 2, y, (cz * s) / 2, 0.06, h + 0.02, 0.06, 0xe9f1f4, { glow: k % 2 ? 0x8fd0ff : 0 });
    }
    y += h;
  }
  // Crown and mast with the beacon lamp.
  g.boxC(0, y, 0, 0.7, 0.32, 0.7, 0xd6dee2, { glow: 0x4a6a80 });
  g.cylinder(0, y + 0.32, 0, 0.06, 1.7, 0xc9ced3, { segments: 8, rTop: 0.03 });
  for (let k = 0; k < 3; k++) g.cylinder(0, y + 0.7 + k * 0.42, 0, 0.12 - k * 0.025, 0.03, 0xe0e5ea, { segments: 8 });
  g.cylinder(0, y + 2.0, 0, 0.11, 0.16, 0xfff1b8, { segments: 10, glow: 0xffe9a0 });
}

/** Verdant Spire: a round tower wrapped in garden terraces. */
function verdant(g: GeoBuilder, lit: number): void {
  g.cylinder(0, 0, 0, 1.95, 0.12, 0x9c9a8c, { segments: 20, cap: 0x88b06a });
  // Lower garden rings.
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    tree(g, Math.cos(a) * 1.65, 0.12, -Math.sin(a) * 1.65, 1.8, 300 + k, k % 3 === 0);
  }
  const levels = 8;
  const h = 0.62;
  for (let k = 0; k < levels; k++) {
    const y = 0.12 + k * h;
    const r = 1.25 - k * 0.11;
    const glass = mixColor(0x6f9f8a, 0xa9cdbf, k / levels);
    lathe(
      g,
      0,
      0,
      [
        [r, y],
        [r - 0.04, y + h - 0.08],
      ],
      glass,
      { segments: 16 },
    );
    // Lit window bands.
    const bands = 2;
    for (let b = 0; b < bands; b++) {
      const by = y + 0.12 + b * 0.24;
      lathe(
        g,
        0,
        0,
        [
          [r + 0.005, by],
          [r + 0.002, by + 0.09],
        ],
        0x2c4a40,
        { segments: 16, glow: (k * 7 + b * 3) % 10 < lit * 10 ? 0xd8ffd0 : 0 },
      );
    }
    // Terrace disc with planting.
    g.cylinder(0, y + h - 0.08, 0, r + 0.2, 0.08, 0xd9d4c4, { segments: 16, cap: 0x5f9a48 });
    const trees = Math.max(3, Math.round(r * 4));
    for (let t = 0; t < trees; t++) {
      const a = ((t + k * 0.5) / trees) * Math.PI * 2;
      tree(g, Math.cos(a) * (r + 0.08), y + h, -Math.sin(a) * (r + 0.08), 1.1 - k * 0.05, 400 + k * 20 + t, (t + k) % 4 === 0);
    }
  }
  const top = 0.12 + levels * h;
  // Leaf crown and a slim spire.
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    tri2(g, [Math.cos(a) * 0.12, top, -Math.sin(a) * 0.12], [Math.cos(a) * 0.55, top + 0.5, -Math.sin(a) * 0.55], [Math.cos(a + 0.5) * 0.2, top + 0.2, -Math.sin(a + 0.5) * 0.2], 0x6fb35a, 0x2f6a2a);
  }
  g.cylinder(0, top, 0, 0.12, 1.3, 0xe6efe6, { segments: 8, rTop: 0 });
  g.cylinder(0, top + 0.9, 0, 0.05, 0.08, 0xd8ffd0, { segments: 6, glow: 0xb8ffb0 });
}

/** A buttress wedge against a wall: base out to `reach` along (dx, dz), rising to height h. */
function buttress(g: GeoBuilder, x: number, z: number, dx: number, dz: number, reach: number, h: number, thick: number, color: number): void {
  const px = -dz * thick * 0.5;
  const pz = dx * thick * 0.5;
  const wallA: V3 = [x - px, 0, z - pz];
  const wallB: V3 = [x + px, 0, z + pz];
  const topA: V3 = [x - px, h, z - pz];
  const topB: V3 = [x + px, h, z + pz];
  const footA: V3 = [x - px + dx * reach, 0, z - pz + dz * reach];
  const footB: V3 = [x + px + dx * reach, 0, z + pz + dz * reach];
  tri2(g, wallA, footA, topA, shade(color, 0.8));
  tri2(g, wallB, topB, footB, shade(color, 0.85));
  quad2(g, footA, footB, topB, topA, color);
}

/** Ironreach Bastion: a massive buttressed keep with chimneys and glowing furnace slits. */
function ironreach(g: GeoBuilder, lit: number): void {
  const stone = 0x4d4944;
  const iron = 0x5c5650;
  g.boxC(0, 0, 0, 3.96, 0.1, 3.96, 0x625d56);
  // The keep.
  g.boxC(0, 0.1, 0, 2.7, 2.3, 2.7, stone, { top: 0x3c3935 });
  g.windows(-1.35, 0.3, -1.35, 2.7, 1.9, 2.7, { rows: 7, cols: 9, lit, glow: 0xff9a4a, seed: 501, color: 0x2a2522 });
  // Upper ward set back with a parapet.
  g.boxC(0, 2.4, 0, 1.9, 0.8, 1.9, shade(stone, 1.1), { top: 0x3a3733 });
  g.windows(-0.95, 2.5, -0.95, 1.9, 0.6, 1.9, { rows: 2, cols: 6, lit, glow: 0xffb060, seed: 502, color: 0x2a2522 });
  for (let k = 0; k < 8; k++) {
    const t = -1.25 + k * 0.357;
    for (const [x, z] of [
      [t, -1.3],
      [t, 1.3],
      [-1.3, t],
      [1.3, t],
    ] as const) {
      g.boxC(x, 2.4, z, 0.14, 0.14, 0.14, shade(stone, 1.15));
    }
  }
  // Buttresses on every face.
  for (const off of [-0.8, 0, 0.8]) {
    buttress(g, off, 1.35, 0, 1, 0.55, 1.9, 0.22, iron);
    buttress(g, off, -1.35, 0, -1, 0.55, 1.9, 0.22, iron);
    buttress(g, 1.35, off, 1, 0, 0.55, 1.9, 0.22, iron);
    buttress(g, -1.35, off, -1, 0, 0.55, 1.9, 0.22, iron);
  }
  // Corner towers with conical roofs.
  for (const [x, z] of [
    [-1.45, -1.45],
    [1.45, -1.45],
    [-1.45, 1.45],
    [1.45, 1.45],
  ] as const) {
    g.cylinder(x, 0.1, z, 0.36, 2.6, shade(stone, 0.95), { segments: 10 });
    g.cylinder(x, 2.7, z, 0.42, 0.5, 0x3a3532, { segments: 10, rTop: 0 });
    g.boxC(x, 1.6, z, 0.74, 0.08, 0.74, 0x2a2522, { glow: 0xff7a2a });
  }
  // Chimneys.
  for (const [x, z] of [
    [-0.5, -0.4],
    [0.45, 0.35],
    [0.2, -0.55],
  ] as const) {
    g.cylinder(x, 3.2, z, 0.16, 1.1, 0x3d3a37, { segments: 8, rTop: 0.12 });
    g.cylinder(x, 4.25, z, 0.13, 0.05, 0x1f1d1b, { segments: 8, glow: 0xff6a20 });
  }
}

/** Aurora Ring: a ring city on pylons around a glowing core. */
function aurora(g: GeoBuilder, lit: number): void {
  g.cylinder(0, 0, 0, 1.96, 0.1, 0xb8bfc8, { segments: 24, cap: 0xd0d6dc });
  // Hub building under the core.
  g.cylinder(0, 0.1, 0, 0.62, 0.9, 0xc9d1da, { segments: 16 });
  for (let k = 0; k < 3; k++) {
    g.cylinder(0, 0.25 + k * 0.25, 0, 0.625, 0.08, 0x2c3a4c, { segments: 16, glow: k / 3 < lit ? 0xd8c8ff : 0 });
  }
  // Pylons leaning out to the ring.
  const ringY = 2.35;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
    beam(g, [Math.cos(a) * 1.75, 0.1, -Math.sin(a) * 1.75], [Math.cos(a) * 1.42, ringY - 0.2, -Math.sin(a) * 1.42], 0.16, 0xaeb6c0);
    g.boxC(Math.cos(a) * 1.75, 0.1, -Math.sin(a) * 1.75, 0.3, 0.12, 0.3, 0x9aa2ac);
  }
  // The habitat ring with window bands and an inner glowing band.
  torus(g, 0, ringY, 0, 1.42, 0.3, 0xdfe4ea, { segments: 28, sides: 8 });
  torus(g, 0, ringY + 0.06, 0, 1.42, 0.315, 0x34405a, { segments: 28, sides: 2, glow: lit > 0.2 ? 0xfff0d0 : 0 });
  torus(g, 0, ringY, 0, 1.08, 0.05, 0xe9e0ff, { segments: 28, sides: 4, glow: 0xb89cff });
  // Spokes and the core.
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2;
    beam(g, [0, ringY, 0], [Math.cos(a) * 1.15, ringY, -Math.sin(a) * 1.15], 0.07, 0xc4ccd6);
  }
  beam(g, [0, 1.0, 0], [0, ringY - 0.3, 0], 0.12, 0xc4ccd6);
  const core: Array<[number, number]> = [];
  for (let k = 0; k <= 6; k++) {
    const t = (k / 6) * Math.PI;
    core.push([Math.max(0.001, Math.sin(t) * 0.46), ringY - Math.cos(t) * 0.46]);
  }
  lathe(g, 0, 0, core, 0xf6eeff, { segments: 14, glow: 0xd2b4ff });
  g.cylinder(0, ringY + 0.46, 0, 0.03, 0.8, 0xe0e4ea, { segments: 4 });
  g.cylinder(0, ringY + 1.26, 0, 0.06, 0.06, 0xffffff, { segments: 6, glow: 0xffffff });
}

/** The slowly turning light halo above the Aurora Ring (animated). */
export function buildHalo(g: GeoBuilder): void {
  for (let k = 0; k < 12; k++) {
    const a0 = (k / 12) * Math.PI * 2;
    const a1 = a0 + 0.3;
    const r = 1.75;
    quad2(g, [Math.cos(a0) * r, -0.03, -Math.sin(a0) * r], [Math.cos(a1) * r, -0.03, -Math.sin(a1) * r], [Math.cos(a1) * r, 0.03, -Math.sin(a1) * r], [Math.cos(a0) * r, 0.03, -Math.sin(a0) * r], 0xd9c8ff, 0xb89cff);
  }
}

export type ModelFn = (g: GeoBuilder, lit: number) => void;

export const ARCOLOGY_MODELS: Record<string, ModelFn> = {
  [ARCOLOGY_DEFS.beacon]: beacon,
  [ARCOLOGY_DEFS.verdant]: verdant,
  [ARCOLOGY_DEFS.ironreach]: ironreach,
  [ARCOLOGY_DEFS.aurora]: aurora,
};

/** Chimney tops of the Ironreach Bastion (model space). */
export const IRONREACH_CHIMNEYS: ReadonlyArray<readonly [number, number, number]> = [
  [-0.5, 4.3, -0.4],
  [0.45, 4.3, 0.35],
  [0.2, 4.3, -0.55],
];
