/**
 * Hand-crafted procedural models of the nine power plants. Model space: footprint
 * centred on the origin, ground at Y = 0, one unit per tile.
 */
import { WATER_FRESH, type Grid, type Structure } from '@core/grid';
import { GLOW, MATERIAL, POWER, SIGNAL, shade, type GeoBuilder } from '@core/render';
import { PLANT_KEYS } from '../contracts';
import { beam, lathe, quad2, torus } from './shapes';

const CONCRETE = MATERIAL.concrete;
const STEEL = MATERIAL.steel;
const DARK = MATERIAL.iron;

/** Window glow colours. */
const WARM = GLOW.lamp;
const COOL = GLOW.cool;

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

function pad(g: GeoBuilder, w: number, d: number, color: number = CONCRETE): void {
  g.boxC(0, 0, 0, w - 0.06, 0.04, d - 0.06, color);
}

function stripedStack(g: GeoBuilder, x: number, z: number, r: number, h: number, color: number): void {
  g.cylinder(x, 0, z, r, h, color, { rTop: r * 0.72, segments: 10 });
  // Red and white aviation bands near the top.
  const rt = r * 0.72;
  for (let k = 0; k < 2; k++) {
    const y = h - 0.32 + k * 0.16;
    g.cylinder(x, y, z, rt + 0.012, 0.07, k === 0 ? POWER.stripe : MATERIAL.white, { segments: 10, glow: k === 0 ? POWER.stripeGlow : 0 });
  }
}

function coal(g: GeoBuilder, on: boolean): void {
  pad(g, 4, 4, POWER.coal.pad);
  const brick = on ? POWER.coal.brick : POWER.coal.brickOff;
  g.box(-1.85, 0, -1.7, 2.3, 1.25, 1.7, brick, { top: POWER.coal.brickTop });
  g.windows(-1.85, 0.25, -1.7, 2.3, 0.9, 1.7, { rows: 3, cols: 7, lit: on ? 0.7 : 0, glow: WARM, seed: 11 });
  g.gable(-0.7, 1.25, -0.85, 2.3, 0.35, 1.7, POWER.coal.roof, 'x');
  g.box(-1.85, 0, 0.15, 2.3, 0.75, 1.5, POWER.coal.shed, { top: POWER.coal.shedTop });
  g.windows(-1.85, 0.12, 0.15, 2.3, 0.55, 1.5, { rows: 2, cols: 8, lit: on ? 0.5 : 0, glow: WARM, seed: 12 });
  stripedStack(g, 1.25, -1.25, 0.26, 3.1, POWER.coal.stack);
  stripedStack(g, 0.65, -1.45, 0.17, 2.4, POWER.coal.stackSmall);
  // Coal heaps and a conveyor to the boiler house.
  g.pyramid(1.15, 0.04, 0.85, 1.2, 0.5, 1.1, POWER.coal.heap);
  g.pyramid(1.45, 0.04, 1.45, 0.8, 0.32, 0.7, POWER.coal.heapSmall);
  beam(g, [1.0, 0.45, 0.6], [0.45, 1.05, -0.1], 0.1, POWER.coal.conveyor);
  for (const [x, z] of [
    [0.95, 0.55],
    [0.7, 0.2],
  ] as const) {
    g.box(x - 0.03, 0, z - 0.03, 0.06, 0.6, 0.06, STEEL);
  }
  // Transformer yard.
  for (let k = 0; k < 3; k++) {
    g.box(0.6 + k * 0.4, 0.04, -0.35, 0.22, 0.28, 0.22, POWER.coal.hopper, { glow: on ? POWER.coal.hopperGlow : 0 });
    g.box(0.68 + k * 0.4, 0.32, -0.27, 0.05, 0.14, 0.05, POWER.coal.vent);
  }
}

function hydro(g: GeoBuilder, on: boolean): void {
  pad(g, 2, 2, POWER.hydro.pad);
  // Dam wall on the water side (+Z).
  g.box(-1, 0, 0.45, 2, 0.95, 0.45, POWER.hydro.dam, { top: POWER.hydro.damTop });
  for (let k = 0; k < 3; k++) {
    const x = -0.62 + k * 0.62;
    // Spillway gates with water pouring out.
    g.box(x - 0.15, 0.25, 0.9, 0.3, 0.55, 0.04, POWER.hydro.gate);
    quad2(g, [x - 0.13, 0.3, 0.95], [x + 0.13, 0.3, 0.95], [x + 0.13, 0.02, 1.0], [x - 0.13, 0.02, 1.0], POWER.hydro.spill);
  }
  // Powerhouse with tall windows.
  const wall = on ? POWER.hydro.hall : POWER.hydro.hallOff;
  g.box(-0.85, 0, -0.85, 1.7, 0.7, 1.2, wall, { top: POWER.hydro.hallTop });
  g.windows(-0.85, 0.1, -0.85, 1.7, 0.5, 1.2, { rows: 1, cols: 6, lit: on ? 0.8 : 0, glow: COOL, seed: 21 });
  g.gable(0, 0.7, -0.25, 1.7, 0.25, 1.2, POWER.hydro.roof, 'x');
  // Gantry crane on the dam crest.
  g.box(-0.9, 0.95, 0.5, 0.06, 0.35, 0.06, MATERIAL.caution);
  g.box(0.84, 0.95, 0.5, 0.06, 0.35, 0.06, MATERIAL.caution);
  g.box(-0.9, 1.27, 0.5, 1.8, 0.06, 0.08, MATERIAL.caution);
}

function oil(g: GeoBuilder, on: boolean): void {
  pad(g, 3, 3, POWER.oil.pad);
  for (const [x, z] of [
    [-0.85, -0.85],
    [-0.85, 0.1],
    [0.1, -0.85],
  ] as const) {
    g.cylinder(x, 0.04, z, 0.4, 0.55, POWER.oil.tank, { segments: 12, cap: POWER.oil.tankTop });
    g.cylinder(x, 0.59, z, 0.3, 0.08, POWER.oil.tankTop, { segments: 12, rTop: 0.05 });
    g.box(x + 0.36, 0.04, z - 0.03, 0.04, 0.55, 0.06, POWER.oil.ladder);
  }
  const hall = on ? POWER.oil.hall : POWER.oil.hallOff;
  g.box(-0.3, 0, 0.3, 1.7, 0.8, 1.05, hall, { top: POWER.oil.hallTop });
  g.windows(-0.3, 0.12, 0.3, 1.7, 0.6, 1.05, { rows: 2, cols: 7, lit: on ? 0.6 : 0, glow: WARM, seed: 31 });
  stripedStack(g, 0.95, -0.4, 0.17, 2.2, POWER.oil.stack);
  // Flare stack.
  g.cylinder(-1.2, 0, 1.15, 0.05, 1.5, POWER.oil.flare, { segments: 6 });
  g.cylinder(-1.2, 1.5, 1.15, 0.08, 0.08, POWER.oil.flareTip, { segments: 6, glow: on ? GLOW.fire : 0 });
  // Pipe rack between the tanks and the hall.
  beam(g, [-0.45, 0.35, -0.85], [0.2, 0.35, 0.35], 0.06, POWER.oil.pipe);
  beam(g, [-0.85, 0.3, 0.5], [-0.3, 0.3, 0.7], 0.06, POWER.oil.pipe);
}

function gas(g: GeoBuilder, on: boolean): void {
  pad(g, 3, 3, POWER.gas.pad);
  const hall = on ? POWER.gas.hall : POWER.gas.hallOff;
  g.box(-1.35, 0, -1.2, 1.9, 0.75, 1.15, hall, { top: POWER.gas.hallTop });
  g.windows(-1.35, 0.1, -1.2, 1.9, 0.55, 1.15, { rows: 2, cols: 8, lit: on ? 0.55 : 0, glow: COOL, seed: 41 });
  // Barrel roof made of three slopes.
  g.gable(-0.4, 0.75, -0.625, 1.9, 0.22, 1.15, POWER.gas.roof, 'x');
  for (const z of [-0.75, 0.15]) {
    g.cylinder(0.95, 0, z, 0.14, 1.9, POWER.gas.stack, { segments: 10, rTop: 0.12 });
    g.cylinder(0.95, 1.75, z, 0.135, 0.06, POWER.gas.stackBand, { segments: 10 });
  }
  // Gas holder.
  g.cylinder(-0.75, 0, 0.75, 0.55, 0.62, POWER.gas.holder, { segments: 14, cap: POWER.gas.holderTop });
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    g.box(-0.75 + Math.cos(a) * 0.58 - 0.025, 0, 0.75 - Math.sin(a) * 0.58 - 0.025, 0.05, 0.8, 0.05, STEEL);
  }
  // Transformers with glowing insulators.
  for (let k = 0; k < 3; k++) {
    g.box(0.25 + k * 0.38, 0.04, 0.95, 0.24, 0.26, 0.26, POWER.gas.unit);
    g.box(0.33 + k * 0.38, 0.3, 1.03, 0.06, 0.12, 0.06, POWER.gas.unitVent, { glow: on ? POWER.gas.unitGlow : 0 });
  }
}

function nuclear(g: GeoBuilder, on: boolean): void {
  pad(g, 4, 4, POWER.nuclear.pad);
  const tower = on ? POWER.nuclear.tower : POWER.nuclear.towerOff;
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
    POWER.nuclear.dome,
    { segments: 14 },
  );
  g.box(-0.95, 0, 0.3, 0.1, 0.4, 0.1, DARK, { glow: on ? POWER.nuclear.ventGlow : 0 });
  // Turbine hall and control block.
  const hall = on ? POWER.nuclear.hall : POWER.nuclear.hallOff;
  g.box(0.1, 0, 0.35, 1.75, 0.75, 1.4, hall, { top: POWER.nuclear.hallTop });
  g.windows(0.1, 0.12, 0.35, 1.75, 0.55, 1.4, { rows: 2, cols: 8, lit: on ? 0.6 : 0, glow: COOL, seed: 51 });
  g.box(0.3, 0.75, 0.6, 0.6, 0.25, 0.6, POWER.nuclear.control, { glow: on ? POWER.nuclear.controlGlow : 0 });
  // Fence posts along the front edge.
  for (let k = 0; k < 9; k++) g.box(-1.9 + k * 0.47, 0.04, 1.88, 0.03, 0.16, 0.03, STEEL);
}

function wind(g: GeoBuilder, _on: boolean): void {
  g.cylinder(0, 0, 0, 0.16, 0.06, CONCRETE, { segments: 8 });
  g.cylinder(0, 0.06, 0, 0.055, 1.58, POWER.wind.tower, { segments: 8, rTop: 0.032 });
  // Nacelle facing west (-X); the rotor is drawn separately and turns.
  g.boxC(0.02, 1.58, 0, 0.24, 0.1, 0.1, POWER.wind.nacelle);
  g.boxC(0.12, 1.68, 0, 0.03, 0.03, 0.03, SIGNAL.red, { glow: GLOW.red });
}

/** The rotor of the wind turbine, around its hub (blades in the YZ plane). */
export function buildRotor(g: GeoBuilder): void {
  beam(g, [-0.09, 0, 0], [0.0, 0, 0], 0.07, POWER.wind.hub);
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
    quad2(g, root0, root1, tip1, tip0, POWER.wind.blade);
  }
}

function solar(g: GeoBuilder, on: boolean): void {
  pad(g, 3, 3, POWER.solar.ground);
  const panel = on ? POWER.solar.panel : POWER.solar.panelOff;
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
      g.quad([x - 0.008, 0.425, z0], [x - 0.008, 0.165, z1], [x + 0.008, 0.165, z1], [x + 0.008, 0.425, z0], POWER.solar.frame);
    }
    for (const x of [x0 + 0.1, 0, x1 - 0.1]) g.box(x - 0.02, 0.04, z1 - 0.12, 0.04, 0.2, 0.04, STEEL);
  }
  // Inverter house.
  g.box(1.15, 0.04, -1.3, 0.28, 0.32, 0.5, POWER.solar.inverter, { top: POWER.solar.inverterTop });
  g.box(1.2, 0.18, -1.31, 0.12, 0.08, 0.02, POWER.solar.display, { glow: on ? POWER.solar.displayGlow : 0 });
}

function orbital(g: GeoBuilder, on: boolean): void {
  g.cylinder(0, 0, 0, 1.92, 0.12, POWER.orbital.base, { segments: 20, cap: POWER.orbital.baseTop });
  // Support struts.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    beam(g, [Math.cos(a) * 1.35, 0.12, -Math.sin(a) * 1.35], [Math.cos(a) * 1.05, 0.62, -Math.sin(a) * 1.05], 0.08, MATERIAL.steelDark);
  }
  // Receiving dish (seen from above: inner faces).
  const profile: Array<[number, number]> = [];
  for (let k = 0; k <= 6; k++) {
    const r = 0.25 + (k / 6) * 1.5;
    profile.push([r, 0.55 + 0.32 * (r / 1.75) ** 2]);
  }
  lathe(g, 0, 0, profile, POWER.orbital.dish, { segments: 20, inside: true });
  lathe(g, 0, 0, profile, POWER.orbital.dishBack, { segments: 20 });
  // Receiver mast and glowing head.
  g.cylinder(0, 0.5, 0, 0.09, 1.2, MATERIAL.steelDark, { segments: 8, rTop: 0.06 });
  g.cylinder(0, 1.7, 0, 0.16, 0.14, POWER.orbital.receiver, { segments: 10, glow: on ? GLOW.cyan : 0 });
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.3;
    beam(g, [Math.cos(a) * 1.2, 0.85, -Math.sin(a) * 1.2], [0, 1.7, 0], 0.035, POWER.orbital.strut);
  }
  // Control bunker.
  g.box(1.25, 0.12, 1.2, 0.6, 0.3, 0.6, POWER.orbital.hut, { glow: 0 });
  g.windows(1.25, 0.16, 1.2, 0.6, 0.22, 0.6, { rows: 1, cols: 3, lit: on ? 0.8 : 0, glow: COOL, seed: 61 });
}

function fusion(g: GeoBuilder, on: boolean): void {
  pad(g, 4, 4, POWER.fusion.pad);
  // Support legs and the tokamak ring.
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    g.boxC(Math.cos(a) * 1.15, 0.04, -Math.sin(a) * 1.15, 0.12, 0.62, 0.12, POWER.fusion.pillar);
  }
  torus(g, 0, 0.9, 0, 1.15, 0.34, on ? POWER.fusion.torus : POWER.fusion.torusOff, { segments: 20, sides: 8 });
  // Plasma window around the inside of the ring.
  torus(g, 0, 0.9, 0, 0.82, 0.07, on ? POWER.fusion.core : POWER.fusion.coreOff, { segments: 20, sides: 4, glow: on ? POWER.fusion.coreGlow : 0 });
  // Field coils.
  for (let k = 0; k < 10; k++) {
    const a = ((k + 0.5) / 10) * Math.PI * 2;
    const x = Math.cos(a) * 1.15;
    const z = -Math.sin(a) * 1.15;
    g.boxC(x, 0.5, z, 0.16, 0.8, 0.16, POWER.fusion.magnet);
  }
  // Central solenoid with a glowing cap.
  g.cylinder(0, 0.04, 0, 0.32, 1.45, POWER.fusion.column, { segments: 12 });
  g.cylinder(0, 1.49, 0, 0.26, 0.08, POWER.fusion.columnTop, { segments: 12, glow: on ? POWER.fusion.columnGlow : 0 });
  // Cooling blocks with fans in the corners.
  for (const [x, z] of [
    [-1.55, -1.55],
    [1.55, -1.55],
    [-1.55, 1.55],
    [1.55, 1.55],
  ] as const) {
    g.boxC(x, 0.04, z, 0.6, 0.35, 0.6, POWER.fusion.hut);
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
