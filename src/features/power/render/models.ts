/**
 * Hand-crafted procedural models of the nine power plants. Model space: footprint
 * centred on the origin, ground at Y = 0, one unit per tile.
 */
import { WATER_FRESH, type Grid, type Structure } from '@core/grid';
import { shade, type GeoBuilder } from '@core/render';
import { PLANT_KEYS } from '../contracts';
import { beam, lathe, quad2, torus } from './shapes';

const CONCRETE = 0xa9a59c;
const STEEL = 0x8c939b;
const DARK = 0x3b3f45;

/** Window glow colours. */
const WARM = 0xffd38a;
const COOL = 0xbfe8ff;

/** Quarter turns that make a plant's +Z side face the nearest water (hydro). */
export function facingWater(world: Grid, s: Structure, type = WATER_FRESH): number {
  const sides: Array<[number, number, number, number, number]> = [
    // rotation, x0, y0, x1, y1 of the strip just outside the footprint
    [0, s.x, s.y + s.h, s.x + s.w - 1, s.y + s.h],
    [1, s.x + s.w, s.y, s.x + s.w, s.y + s.h - 1],
    [2, s.x, s.y - 1, s.x + s.w - 1, s.y - 1],
    [3, s.x - 1, s.y, s.x - 1, s.y + s.h - 1],
  ];
  let best = 0;
  let bestCount = -1;
  for (const [rot, x0, y0, x1, y1] of sides) {
    let count = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (world.inBounds(x, y) && (world.water.data[world.idx(x, y)] ?? 0) === type) count++;
      }
    }
    if (count > bestCount) {
      best = rot;
      bestCount = count;
    }
  }
  return best;
}

function pad(g: GeoBuilder, w: number, d: number, color = CONCRETE): void {
  g.boxC(0, 0, 0, w - 0.06, 0.04, d - 0.06, color);
}

function stripedStack(g: GeoBuilder, x: number, z: number, r: number, h: number, color: number): void {
  g.cylinder(x, 0, z, r, h, color, { rTop: r * 0.72, segments: 10 });
  // Red and white aviation bands near the top.
  const rt = r * 0.72;
  for (let k = 0; k < 2; k++) {
    const y = h - 0.32 + k * 0.16;
    g.cylinder(x, y, z, rt + 0.012, 0.07, k === 0 ? 0xc0392b : 0xf2f2f2, { segments: 10, glow: k === 0 ? 0x661010 : 0 });
  }
}

function coal(g: GeoBuilder, on: boolean): void {
  pad(g, 4, 4, 0x8b877f);
  const brick = on ? 0x8a4b38 : 0x6f4a3e;
  g.box(-1.85, 0, -1.7, 2.3, 1.25, 1.7, brick, { top: 0x5a4a42 });
  g.windows(-1.85, 0.25, -1.7, 2.3, 0.9, 1.7, { rows: 3, cols: 7, lit: on ? 0.7 : 0, glow: WARM, seed: 11 });
  g.gable(-0.7, 1.25, -0.85, 2.3, 0.35, 1.7, 0x4a3b34, 'x');
  g.box(-1.85, 0, 0.15, 2.3, 0.75, 1.5, 0x9a9890, { top: 0x7c7b76 });
  g.windows(-1.85, 0.12, 0.15, 2.3, 0.55, 1.5, { rows: 2, cols: 8, lit: on ? 0.5 : 0, glow: WARM, seed: 12 });
  stripedStack(g, 1.25, -1.25, 0.26, 3.1, 0x7d756b);
  stripedStack(g, 0.65, -1.45, 0.17, 2.4, 0x857c71);
  // Coal heaps and a conveyor to the boiler house.
  g.pyramid(1.15, 0.04, 0.85, 1.2, 0.5, 1.1, 0x2b2927);
  g.pyramid(1.45, 0.04, 1.45, 0.8, 0.32, 0.7, 0x353230);
  beam(g, [1.0, 0.45, 0.6], [0.45, 1.05, -0.1], 0.1, 0x6d6a64);
  for (const [x, z] of [
    [0.95, 0.55],
    [0.7, 0.2],
  ] as const) {
    g.box(x - 0.03, 0, z - 0.03, 0.06, 0.6, 0.06, STEEL);
  }
  // Transformer yard.
  for (let k = 0; k < 3; k++) {
    g.box(0.6 + k * 0.4, 0.04, -0.35, 0.22, 0.28, 0.22, 0x6f7781, { glow: on ? 0x203040 : 0 });
    g.box(0.68 + k * 0.4, 0.32, -0.27, 0.05, 0.14, 0.05, 0xd8d0c0);
  }
}

function hydro(g: GeoBuilder, on: boolean): void {
  pad(g, 2, 2, 0x9a958c);
  // Dam wall on the water side (+Z).
  g.box(-1, 0, 0.45, 2, 0.95, 0.45, 0xbdb7a9, { top: 0xcfc9bb });
  for (let k = 0; k < 3; k++) {
    const x = -0.62 + k * 0.62;
    // Spillway gates with water pouring out.
    g.box(x - 0.15, 0.25, 0.9, 0.3, 0.55, 0.04, 0x5a6670);
    quad2(g, [x - 0.13, 0.3, 0.95], [x + 0.13, 0.3, 0.95], [x + 0.13, 0.02, 1.0], [x - 0.13, 0.02, 1.0], 0x9fd4ec);
  }
  // Powerhouse with tall windows.
  const wall = on ? 0x9a8f80 : 0x7d746a;
  g.box(-0.85, 0, -0.85, 1.7, 0.7, 1.2, wall, { top: 0x6a6158 });
  g.windows(-0.85, 0.1, -0.85, 1.7, 0.5, 1.2, { rows: 1, cols: 6, lit: on ? 0.8 : 0, glow: COOL, seed: 21 });
  g.gable(0, 0.7, -0.25, 1.7, 0.25, 1.2, 0x4f6170, 'x');
  // Gantry crane on the dam crest.
  g.box(-0.9, 0.95, 0.5, 0.06, 0.35, 0.06, 0xd9a43a);
  g.box(0.84, 0.95, 0.5, 0.06, 0.35, 0.06, 0xd9a43a);
  g.box(-0.9, 1.27, 0.5, 1.8, 0.06, 0.08, 0xd9a43a);
}

function oil(g: GeoBuilder, on: boolean): void {
  pad(g, 3, 3, 0x8e8a82);
  for (const [x, z] of [
    [-0.85, -0.85],
    [-0.85, 0.1],
    [0.1, -0.85],
  ] as const) {
    g.cylinder(x, 0.04, z, 0.4, 0.55, 0xe4e1d8, { segments: 12, cap: 0xcfcabd });
    g.cylinder(x, 0.59, z, 0.3, 0.08, 0xcfcabd, { segments: 12, rTop: 0.05 });
    g.box(x + 0.36, 0.04, z - 0.03, 0.04, 0.55, 0.06, 0x9b958a);
  }
  const hall = on ? 0x9b8f7a : 0x7f7565;
  g.box(-0.3, 0, 0.3, 1.7, 0.8, 1.05, hall, { top: 0x6f665a });
  g.windows(-0.3, 0.12, 0.3, 1.7, 0.6, 1.05, { rows: 2, cols: 7, lit: on ? 0.6 : 0, glow: WARM, seed: 31 });
  stripedStack(g, 0.95, -0.4, 0.17, 2.2, 0x6e665d);
  // Flare stack.
  g.cylinder(-1.2, 0, 1.15, 0.05, 1.5, 0x7a736a, { segments: 6 });
  g.cylinder(-1.2, 1.5, 1.15, 0.08, 0.08, 0x3a3532, { segments: 6, glow: on ? 0xff8a2a : 0 });
  // Pipe rack between the tanks and the hall.
  beam(g, [-0.45, 0.35, -0.85], [0.2, 0.35, 0.35], 0.06, 0x8a7f72);
  beam(g, [-0.85, 0.3, 0.5], [-0.3, 0.3, 0.7], 0.06, 0x8a7f72);
}

function gas(g: GeoBuilder, on: boolean): void {
  pad(g, 3, 3, 0x93918b);
  const hall = on ? 0x8fa3b0 : 0x75838c;
  g.box(-1.35, 0, -1.2, 1.9, 0.75, 1.15, hall, { top: 0x708391 });
  g.windows(-1.35, 0.1, -1.2, 1.9, 0.55, 1.15, { rows: 2, cols: 8, lit: on ? 0.55 : 0, glow: COOL, seed: 41 });
  // Barrel roof made of three slopes.
  g.gable(-0.4, 0.75, -0.625, 1.9, 0.22, 1.15, 0x5f7380, 'x');
  for (const z of [-0.75, 0.15]) {
    g.cylinder(0.95, 0, z, 0.14, 1.9, 0xd3d6d9, { segments: 10, rTop: 0.12 });
    g.cylinder(0.95, 1.75, z, 0.135, 0.06, 0x7d8a95, { segments: 10 });
  }
  // Gas holder.
  g.cylinder(-0.75, 0, 0.75, 0.55, 0.62, 0x6d8f6a, { segments: 14, cap: 0x5d7d5a });
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    g.box(-0.75 + Math.cos(a) * 0.58 - 0.025, 0, 0.75 - Math.sin(a) * 0.58 - 0.025, 0.05, 0.8, 0.05, STEEL);
  }
  // Transformers with glowing insulators.
  for (let k = 0; k < 3; k++) {
    g.box(0.25 + k * 0.38, 0.04, 0.95, 0.24, 0.26, 0.26, 0x66707a);
    g.box(0.33 + k * 0.38, 0.3, 1.03, 0.06, 0.12, 0.06, 0xe6ddd0, { glow: on ? 0x6fb8ff : 0 });
  }
}

function nuclear(g: GeoBuilder, on: boolean): void {
  pad(g, 4, 4, 0x9c9a94);
  const tower = on ? 0xd5d2ca : 0xb3b0a9;
  for (const x of [-0.95, 0.95]) {
    lathe(
      g,
      x,
      -0.95,
      [
        [0.88, 0.04],
        [0.72, 0.8],
        [0.6, 1.6],
        [0.6, 2.05],
        [0.66, 2.4],
      ],
      tower,
      { segments: 16 },
    );
    lathe(
      g,
      x,
      -0.95,
      [
        [0.66, 2.4],
        [0.58, 2.4],
      ],
      shade(tower, 0.9),
      { segments: 16 },
    );
    lathe(
      g,
      x,
      -0.95,
      [
        [0.58, 2.4],
        [0.52, 1.8],
      ],
      shade(tower, 0.5),
      { segments: 16, both: true },
    );
  }
  // Reactor containment dome.
  lathe(
    g,
    -0.9,
    1.0,
    [
      [0.62, 0.04],
      [0.62, 0.62],
      [0.56, 0.86],
      [0.42, 1.04],
      [0.22, 1.14],
      [0.0, 1.17],
    ],
    0xe9e6de,
    { segments: 14 },
  );
  g.box(-0.95, 0, 0.3, 0.1, 0.4, 0.1, DARK, { glow: on ? 0x6fffd0 : 0 });
  // Turbine hall and control block.
  const hall = on ? 0xc9c6bd : 0xa9a69e;
  g.box(0.1, 0, 0.35, 1.75, 0.75, 1.4, hall, { top: 0x9a978f });
  g.windows(0.1, 0.12, 0.35, 1.75, 0.55, 1.4, { rows: 2, cols: 8, lit: on ? 0.6 : 0, glow: COOL, seed: 51 });
  g.box(0.3, 0.75, 0.6, 0.6, 0.25, 0.6, 0x8a9aa8, { glow: on ? 0x2a4050 : 0 });
  // Fence posts along the front edge.
  for (let k = 0; k < 9; k++) g.box(-1.9 + k * 0.47, 0.04, 1.88, 0.03, 0.16, 0.03, STEEL);
}

function wind(g: GeoBuilder, _on: boolean): void {
  g.cylinder(0, 0, 0, 0.16, 0.06, CONCRETE, { segments: 8 });
  g.cylinder(0, 0.06, 0, 0.055, 1.58, 0xeef0f2, { segments: 8, rTop: 0.032 });
  // Nacelle facing west (-X); the rotor is drawn separately and turns.
  g.boxC(0.02, 1.58, 0, 0.24, 0.1, 0.1, 0xe3e6e9);
  g.boxC(0.12, 1.68, 0, 0.03, 0.03, 0.03, 0xd03b2f, { glow: 0xff3b2f });
}

/** The rotor of the wind turbine, around its hub (blades in the YZ plane). */
export function buildRotor(g: GeoBuilder): void {
  beam(g, [-0.09, 0, 0], [0.0, 0, 0], 0.07, 0xe9ecef);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const len = 0.62;
    const w0 = 0.045;
    const w1 = 0.012;
    // Blade in the YZ plane at angle a; both windings so it shows from either side.
    const root0: [number, number, number] = [-0.03, c * 0.03 - s * w0, s * 0.03 + c * w0];
    const root1: [number, number, number] = [-0.03, c * 0.03 + s * w0, s * 0.03 - c * w0];
    const tip0: [number, number, number] = [-0.03, c * len - s * w1, s * len + c * w1];
    const tip1: [number, number, number] = [-0.03, c * len + s * w1, s * len - c * w1];
    quad2(g, root0, root1, tip1, tip0, 0xf4f6f8);
  }
}

function solar(g: GeoBuilder, on: boolean): void {
  pad(g, 3, 3, 0x8f9a7a);
  const panel = on ? 0x22406e : 0x2c3a50;
  for (let row = 0; row < 4; row++) {
    const z = -1.25 + row * 0.66;
    const z0 = z;
    const z1 = z + 0.42;
    const x0 = -1.35;
    const x1 = 1.05;
    // Panels tilt toward the south (+Z is low).
    g.quad([x0, 0.42, z0], [x0, 0.16, z1], [x1, 0.16, z1], [x1, 0.42, z0], panel);
    g.quad([x0, 0.42, z0], [x1, 0.42, z0], [x1, 0.16, z1], [x0, 0.16, z1], shade(panel, 0.5));
    for (let k = 1; k < 6; k++) {
      const x = x0 + ((x1 - x0) * k) / 6;
      g.quad([x - 0.008, 0.425, z0], [x - 0.008, 0.165, z1], [x + 0.008, 0.165, z1], [x + 0.008, 0.425, z0], 0x9fb3c8);
    }
    for (const x of [x0 + 0.1, 0, x1 - 0.1]) g.box(x - 0.02, 0.04, z1 - 0.12, 0.04, 0.2, 0.04, STEEL);
  }
  // Inverter house.
  g.box(1.15, 0.04, -1.3, 0.28, 0.32, 0.5, 0xd8d4c8, { top: 0x8a8378 });
  g.box(1.2, 0.18, -1.31, 0.12, 0.08, 0.02, 0x2a3440, { glow: on ? 0x7cf0a0 : 0 });
}

function orbital(g: GeoBuilder, on: boolean): void {
  g.cylinder(0, 0, 0, 1.92, 0.12, 0x8f969d, { segments: 20, cap: 0x9aa1a8 });
  // Support struts.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    beam(g, [Math.cos(a) * 1.35, 0.12, -Math.sin(a) * 1.35], [Math.cos(a) * 1.05, 0.62, -Math.sin(a) * 1.05], 0.08, 0x6b737b);
  }
  // Receiving dish (seen from above: inner faces).
  const profile: Array<[number, number]> = [];
  for (let k = 0; k <= 6; k++) {
    const r = 0.25 + (k / 6) * 1.5;
    profile.push([r, 0.55 + 0.32 * (r / 1.75) ** 2]);
  }
  lathe(g, 0, 0, profile, 0xe3e7eb, { segments: 20, inside: true });
  lathe(g, 0, 0, profile, 0xa6adb4, { segments: 20 });
  // Receiver mast and glowing head.
  g.cylinder(0, 0.5, 0, 0.09, 1.2, 0x6a727a, { segments: 8, rTop: 0.06 });
  g.cylinder(0, 1.7, 0, 0.16, 0.14, 0x9ff3ff, { segments: 10, glow: on ? 0x9ff3ff : 0 });
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.3;
    beam(g, [Math.cos(a) * 1.2, 0.85, -Math.sin(a) * 1.2], [0, 1.7, 0], 0.035, 0x7a828a);
  }
  // Control bunker.
  g.box(1.25, 0.12, 1.2, 0.6, 0.3, 0.6, 0xc7c2b6, { glow: 0 });
  g.windows(1.25, 0.16, 1.2, 0.6, 0.22, 0.6, { rows: 1, cols: 3, lit: on ? 0.8 : 0, glow: COOL, seed: 61 });
}

function fusion(g: GeoBuilder, on: boolean): void {
  pad(g, 4, 4, 0x8e949b);
  // Support legs and the tokamak ring.
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    g.boxC(Math.cos(a) * 1.15, 0.04, -Math.sin(a) * 1.15, 0.12, 0.62, 0.12, 0x5b636c);
  }
  torus(g, 0, 0.9, 0, 1.15, 0.34, on ? 0x7c8794 : 0x666e78, { segments: 20, sides: 8 });
  // Plasma window around the inside of the ring.
  torus(g, 0, 0.9, 0, 0.82, 0.07, on ? 0xb9f4ff : 0x5a6a74, { segments: 20, sides: 4, glow: on ? 0x8fe8ff : 0 });
  // Field coils.
  for (let k = 0; k < 10; k++) {
    const a = ((k + 0.5) / 10) * Math.PI * 2;
    const x = Math.cos(a) * 1.15;
    const z = -Math.sin(a) * 1.15;
    g.boxC(x, 0.5, z, 0.16, 0.8, 0.16, 0xb87333);
  }
  // Central solenoid with a glowing cap.
  g.cylinder(0, 0.04, 0, 0.32, 1.45, 0xb7c0ca, { segments: 12 });
  g.cylinder(0, 1.49, 0, 0.26, 0.08, 0xdff9ff, { segments: 12, glow: on ? 0xa8f0ff : 0 });
  // Cooling blocks with fans in the corners.
  for (const [x, z] of [
    [-1.55, -1.55],
    [1.55, -1.55],
    [-1.55, 1.55],
    [1.55, 1.55],
  ] as const) {
    g.boxC(x, 0.04, z, 0.6, 0.35, 0.6, 0xc2c7cc);
    g.cylinder(x, 0.39, z, 0.2, 0.02, DARK, { segments: 10 });
  }
}

export type ModelFn = (g: GeoBuilder, on: boolean) => void;

export const PLANT_MODELS: Record<string, ModelFn> = {
  [PLANT_KEYS.coal]: coal,
  [PLANT_KEYS.hydro]: hydro,
  [PLANT_KEYS.oil]: oil,
  [PLANT_KEYS.gas]: gas,
  [PLANT_KEYS.nuclear]: nuclear,
  [PLANT_KEYS.wind]: wind,
  [PLANT_KEYS.solar]: solar,
  [PLANT_KEYS.orbital]: orbital,
  [PLANT_KEYS.fusion]: fusion,
};

export interface EffectSpec {
  kind: 'smoke' | 'darkSmoke' | 'steam' | 'fire' | 'spray';
  /** Model-space position. */
  x: number;
  y: number;
  z: number;
  rate: number;
  radius?: number;
}

/** Particle emitters of a working plant, in model space. */
export const PLANT_EFFECTS: Record<string, EffectSpec[]> = {
  [PLANT_KEYS.coal]: [
    { kind: 'darkSmoke', x: 1.25, y: 3.15, z: -1.25, rate: 7, radius: 0.12 },
    { kind: 'smoke', x: 0.65, y: 2.45, z: -1.45, rate: 3, radius: 0.08 },
  ],
  [PLANT_KEYS.oil]: [
    { kind: 'darkSmoke', x: 0.95, y: 2.25, z: -0.4, rate: 5, radius: 0.08 },
    { kind: 'fire', x: -1.2, y: 1.62, z: 1.15, rate: 14, radius: 0.04 },
  ],
  [PLANT_KEYS.gas]: [
    { kind: 'smoke', x: 0.95, y: 1.95, z: -0.75, rate: 3, radius: 0.06 },
    { kind: 'smoke', x: 0.95, y: 1.95, z: 0.15, rate: 3, radius: 0.06 },
  ],
  [PLANT_KEYS.nuclear]: [
    { kind: 'steam', x: -0.95, y: 2.4, z: -0.95, rate: 7, radius: 0.4 },
    { kind: 'steam', x: 0.95, y: 2.4, z: -0.95, rate: 7, radius: 0.4 },
  ],
  [PLANT_KEYS.hydro]: [{ kind: 'spray', x: 0, y: 0.1, z: 1.05, rate: 10, radius: 0.5 }],
  [PLANT_KEYS.fusion]: [
    { kind: 'steam', x: -1.55, y: 0.45, z: 1.55, rate: 2, radius: 0.15 },
    { kind: 'steam', x: 1.55, y: 0.45, z: -1.55, rate: 2, radius: 0.15 },
  ],
};
