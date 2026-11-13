/**
 * Four hand-crafted arcology models, each with its own silhouette and night lighting.
 * Model space: 4 x 4 footprint centred on the origin, ground at Y = 0.
 * `lit` (0..1) is the share of windows lit at night, following how full the arcology is.
 */
import { ARCOLOGIES, GLOW, mixColor, shade, type GeoBuilder, type V3 } from '@core/render';
import { ARCOLOGY_DEFS } from '../contracts';
import { beam, lathe, quad2, torus, tree, tri2 } from './shapes';

const WARM = GLOW.lamp;
const COOL = GLOW.cool;

/** Beacon Commons: a stepped glass ziggurat with a light mast. */
function beacon(g: GeoBuilder, lit: number): void {
  g.boxC(0, 0, 0, 3.94, 0.14, 3.94, ARCOLOGIES.beacon.base, { top: ARCOLOGIES.beacon.baseTop });
  const tiers = 6;
  let y = 0.14;
  for (let k = 0; k < tiers; k++) {
    const s = 3.55 - k * 0.5;
    const h = 0.44;
    const glass = mixColor(ARCOLOGIES.beacon.glassLow, ARCOLOGIES.beacon.glassHigh, k / tiers);
    g.boxC(0, y, 0, s, h, s, glass, { top: ARCOLOGIES.beacon.glassTop });
    g.windows(-s / 2, y + 0.03, -s / 2, s, h - 0.06, s, { rows: 2, cols: Math.round(s / 0.2), lit, glow: k % 2 ? WARM : COOL, seed: 100 + k, color: ARCOLOGIES.beacon.window });
    // Planters along the terrace edge.
    if (k < tiers - 1) {
      const t = s / 2 - 0.12;
      for (const [x0, z0, x1, z1] of [
        [-t, -t, t, -t],
        [-t, t, t, t],
        [-t, -t, -t, t],
        [t, -t, t, t],
      ] as const) {
        beam(g, [x0, y + h + 0.04, z0], [x1, y + h + 0.04, z1], 0.07, ARCOLOGIES.garden);
      }
    }
    // Glass fins on the corners.
    for (const [cx, cz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      g.boxC((cx * s) / 2, y, (cz * s) / 2, 0.06, h + 0.02, 0.06, ARCOLOGIES.beacon.mullion, { glow: k % 2 ? ARCOLOGIES.beacon.mullionGlow : 0 });
    }
    y += h;
  }
  // Crown and mast with the beacon lamp.
  g.boxC(0, y, 0, 0.7, 0.32, 0.7, ARCOLOGIES.beacon.crown, { glow: ARCOLOGIES.beacon.crownGlow });
  g.cylinder(0, y + 0.32, 0, 0.06, 1.7, ARCOLOGIES.beacon.mast, { segments: 8, rTop: 0.03 });
  for (let k = 0; k < 3; k++) g.cylinder(0, y + 0.7 + k * 0.42, 0, 0.12 - k * 0.025, 0.03, ARCOLOGIES.beacon.ring, { segments: 8 });
  g.cylinder(0, y + 2.0, 0, 0.11, 0.16, ARCOLOGIES.beacon.tip, { segments: 10, glow: ARCOLOGIES.beacon.tipGlow });
}

/** Verdant Spire: a round tower wrapped in garden terraces. */
function verdant(g: GeoBuilder, lit: number): void {
  g.cylinder(0, 0, 0, 1.95, 0.12, ARCOLOGIES.verdant.base, { segments: 20, cap: ARCOLOGIES.verdant.lawn });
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
    const glass = mixColor(ARCOLOGIES.verdant.glassLow, ARCOLOGIES.verdant.glassHigh, k / levels);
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
        ARCOLOGIES.verdant.band,
        { segments: 16, glow: (k * 7 + b * 3) % 10 < lit * 10 ? ARCOLOGIES.verdant.light : 0 },
      );
    }
    // Terrace disc with planting.
    g.cylinder(0, y + h - 0.08, 0, r + 0.2, 0.08, ARCOLOGIES.verdant.terrace, { segments: 16, cap: ARCOLOGIES.garden });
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
    tri2(g, [Math.cos(a) * 0.12, top, -Math.sin(a) * 0.12], [Math.cos(a) * 0.55, top + 0.5, -Math.sin(a) * 0.55], [Math.cos(a + 0.5) * 0.2, top + 0.2, -Math.sin(a + 0.5) * 0.2], ARCOLOGIES.verdant.leaf, ARCOLOGIES.verdant.leafGlow);
  }
  g.cylinder(0, top, 0, 0.12, 1.3, ARCOLOGIES.verdant.spire, { segments: 8, rTop: 0 });
  g.cylinder(0, top + 0.9, 0, 0.05, 0.08, ARCOLOGIES.verdant.light, { segments: 6, glow: ARCOLOGIES.verdant.tipGlow });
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
  const stone = ARCOLOGIES.ironreach.stone;
  const iron = ARCOLOGIES.ironreach.iron;
  g.boxC(0, 0, 0, 3.96, 0.1, 3.96, ARCOLOGIES.ironreach.base);
  // The keep.
  g.boxC(0, 0.1, 0, 2.7, 2.3, 2.7, stone, { top: ARCOLOGIES.ironreach.top });
  g.windows(-1.35, 0.3, -1.35, 2.7, 1.9, 2.7, { rows: 7, cols: 9, lit, glow: ARCOLOGIES.ironreach.glow, seed: 501, color: ARCOLOGIES.ironreach.window });
  // Upper ward set back with a parapet.
  g.boxC(0, 2.4, 0, 1.9, 0.8, 1.9, shade(stone, 1.1), { top: ARCOLOGIES.ironreach.topUpper });
  g.windows(-0.95, 2.5, -0.95, 1.9, 0.6, 1.9, { rows: 2, cols: 6, lit, glow: ARCOLOGIES.ironreach.glowUpper, seed: 502, color: ARCOLOGIES.ironreach.window });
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
    g.cylinder(x, 2.7, z, 0.42, 0.5, ARCOLOGIES.ironreach.hood, { segments: 10, rTop: 0 });
    g.boxC(x, 1.6, z, 0.74, 0.08, 0.74, ARCOLOGIES.ironreach.furnace, { glow: GLOW.fire });
  }
  // Chimneys.
  for (const [x, z] of [
    [-0.5, -0.4],
    [0.45, 0.35],
    [0.2, -0.55],
  ] as const) {
    g.cylinder(x, 3.2, z, 0.16, 1.1, ARCOLOGIES.ironreach.flue, { segments: 8, rTop: 0.12 });
    g.cylinder(x, 4.25, z, 0.13, 0.05, ARCOLOGIES.ironreach.flueTip, { segments: 8, glow: ARCOLOGIES.ironreach.flueGlow });
  }
}

/** Aurora Ring: a ring city on pylons around a glowing core. */
function aurora(g: GeoBuilder, lit: number): void {
  g.cylinder(0, 0, 0, 1.96, 0.1, ARCOLOGIES.aurora.base, { segments: 24, cap: ARCOLOGIES.aurora.baseTop });
  // Hub building under the core.
  g.cylinder(0, 0.1, 0, 0.62, 0.9, ARCOLOGIES.aurora.core, { segments: 16 });
  for (let k = 0; k < 3; k++) {
    g.cylinder(0, 0.25 + k * 0.25, 0, 0.625, 0.08, ARCOLOGIES.aurora.band, { segments: 16, glow: k / 3 < lit ? ARCOLOGIES.aurora.bandGlow : 0 });
  }
  // Pylons leaning out to the ring.
  const ringY = 2.35;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
    beam(g, [Math.cos(a) * 1.75, 0.1, -Math.sin(a) * 1.75], [Math.cos(a) * 1.42, ringY - 0.2, -Math.sin(a) * 1.42], 0.16, ARCOLOGIES.aurora.strut);
    g.boxC(Math.cos(a) * 1.75, 0.1, -Math.sin(a) * 1.75, 0.3, 0.12, 0.3, ARCOLOGIES.aurora.foot);
  }
  // The habitat ring with window bands and an inner glowing band.
  torus(g, 0, ringY, 0, 1.42, 0.3, ARCOLOGIES.aurora.ring, { segments: 28, sides: 8 });
  torus(g, 0, ringY + 0.06, 0, 1.42, 0.315, ARCOLOGIES.aurora.ringBand, { segments: 28, sides: 2, glow: lit > 0.2 ? ARCOLOGIES.aurora.ringGlow : 0 });
  torus(g, 0, ringY, 0, 1.08, 0.05, ARCOLOGIES.aurora.halo, { segments: 28, sides: 4, glow: ARCOLOGIES.aurora.haloGlow });
  // Spokes and the core.
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2;
    beam(g, [0, ringY, 0], [Math.cos(a) * 1.15, ringY, -Math.sin(a) * 1.15], 0.07, ARCOLOGIES.aurora.spoke);
  }
  beam(g, [0, 1.0, 0], [0, ringY - 0.3, 0], 0.12, ARCOLOGIES.aurora.spoke);
  const core: Array<[number, number]> = [];
  for (let k = 0; k <= 6; k++) {
    const t = (k / 6) * Math.PI;
    core.push([Math.max(0.001, Math.sin(t) * 0.46), ringY - Math.cos(t) * 0.46]);
  }
  lathe(g, 0, 0, core, ARCOLOGIES.aurora.spire, { segments: 14, glow: ARCOLOGIES.aurora.spireGlow });
  g.cylinder(0, ringY + 0.46, 0, 0.03, 0.8, ARCOLOGIES.aurora.mast, { segments: 4 });
  g.cylinder(0, ringY + 1.26, 0, 0.06, 0.06, GLOW.white, { segments: 6, glow: GLOW.white });
}

/** The slowly turning light halo above the Aurora Ring (animated). */
export function buildHalo(g: GeoBuilder): void {
  for (let k = 0; k < 12; k++) {
    const a0 = (k / 12) * Math.PI * 2;
    const a1 = a0 + 0.3;
    const r = 1.75;
    quad2(g, [Math.cos(a0) * r, -0.03, -Math.sin(a0) * r], [Math.cos(a1) * r, -0.03, -Math.sin(a1) * r], [Math.cos(a1) * r, 0.03, -Math.sin(a1) * r], [Math.cos(a0) * r, 0.03, -Math.sin(a0) * r], ARCOLOGIES.aurora.segment, ARCOLOGIES.aurora.haloGlow);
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
