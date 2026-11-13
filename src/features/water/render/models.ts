/** Procedural models of the water structures (model space: footprint centred, ground at Y = 0). */
import { WATER_NONE, WATER_SALT, type Grid, type Structure } from '@core/grid';
import { GLOW, MATERIAL, SIGNAL, WATERWORKS, shade, type GeoBuilder } from '@core/render';
import { WATER_DEFS } from '../contracts';
import { beam, lathe, quad2 } from './shapes';

const CONCRETE = MATERIAL.concrete;
const STEEL = MATERIAL.steel;
const WATER = WATERWORKS.water;
const LAMP = GLOW.lamp;

/** Quarter turns that make the model's +Z side face the most water (any kind, or salt only). */
export function facingWater(world: Grid, s: Structure, saltOnly = false): number {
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
      for (let x = x0; x <= x1; x++) {
        if (!world.inBounds(x, y)) continue;
        const w = world.water.data[world.idx(x, y)] ?? WATER_NONE;
        if (saltOnly ? w === WATER_SALT : w !== WATER_NONE) count++;
      }
    }
    if (count > bestCount) {
      best = rot;
      bestCount = count;
    }
  }
  return best;
}

function pump(g: GeoBuilder, on: boolean): void {
  g.boxC(0, 0, 0, 0.92, 0.04, 0.92, CONCRETE);
  // Brick pump house with a hipped roof.
  g.boxC(-0.08, 0.04, -0.12, 0.55, 0.42, 0.5, WATERWORKS.pump.wall, { top: WATERWORKS.pump.wallTop });
  g.windows(-0.355, 0.1, -0.37, 0.55, 0.3, 0.5, { rows: 1, cols: 2, lit: on ? 0.9 : 0, glow: LAMP, seed: 3 });
  g.pyramid(-0.08, 0.46, -0.12, 0.62, 0.22, 0.57, WATERWORKS.pump.roof);
  // Intake pipe running to the water side (+Z) and a wellhead.
  beam(g, [0.15, 0.12, -0.05], [0.15, 0.12, 0.46], 0.1, WATERWORKS.pump.pipe);
  g.cylinder(0.15, 0.04, 0.3, 0.09, 0.2, WATERWORKS.pump.head, { segments: 8 });
  g.cylinder(0.28, 0.04, -0.3, 0.05, 0.32, STEEL, { segments: 6 });
  g.boxC(0.28, 0.36, -0.3, 0.12, 0.03, 0.03, STEEL);
}

function tower(g: GeoBuilder, on: boolean): void {
  g.boxC(0, 0, 0, 1.9, 0.04, 1.9, MATERIAL.gravel);
  // Four splayed legs with cross bracing.
  const legs: Array<[number, number]> = [
    [-0.48, -0.48],
    [0.48, -0.48],
    [0.48, 0.48],
    [-0.48, 0.48],
  ];
  for (const [x, z] of legs) beam(g, [x * 1.35, 0.04, z * 1.35], [x, 1.35, z], 0.07, WATERWORKS.tower.leg);
  for (let k = 0; k < 4; k++) {
    const [ax, az] = legs[k]!;
    const [bx, bz] = legs[(k + 1) % 4]!;
    beam(g, [ax * 1.2, 0.45, az * 1.2], [bx * 1.2, 0.45, bz * 1.2], 0.035, WATERWORKS.tower.brace);
    beam(g, [ax * 1.2, 0.45, az * 1.2], [bx * 1.06, 0.95, bz * 1.06], 0.03, WATERWORKS.tower.brace);
  }
  // Riser pipe and tank.
  g.cylinder(0, 0.04, 0, 0.08, 1.35, WATERWORKS.tower.riser, { segments: 8 });
  lathe(
    g,
    0,
    0,
    [
      [0.18, 1.25],
      [0.72, 1.45],
      [0.74, 2.05],
      [0.6, 2.25],
      [0.0, 2.42],
    ],
    WATERWORKS.tower.tank,
    { segments: 16 },
  );
  // Band and a maintenance light on the top.
  g.cylinder(0, 1.72, 0, 0.75, 0.06, WATERWORKS.tower.band, { segments: 16 });
  g.cylinder(0, 2.42, 0, 0.04, 0.12, STEEL, { segments: 6 });
  g.boxC(0, 2.54, 0, 0.06, 0.06, 0.06, SIGNAL.red, { glow: on ? GLOW.red : 0 });
}

/** A round clarifier tank with water inside. */
function clarifier(g: GeoBuilder, x: number, z: number, r: number): void {
  g.cylinder(x, 0.04, z, r, 0.24, WATERWORKS.clarifier, { segments: 16, cap: WATERWORKS.clarifierTop });
  g.cylinder(x, 0.28, z, r - 0.05, 0.005, WATER, { segments: 16, cap: shade(WATER, 1.1) });
  g.cylinder(x, 0.28, z, 0.06, 0.12, STEEL, { segments: 6 });
}

function treatment(g: GeoBuilder, on: boolean): void {
  g.boxC(0, 0, 0, 1.94, 0.04, 1.94, WATERWORKS.treatment.ground);
  clarifier(g, -0.42, -0.42, 0.46);
  clarifier(g, 0.45, -0.42, 0.42);
  // Aeration basins with walkways.
  g.box(-0.9, 0.04, 0.12, 1.0, 0.2, 0.75, WATERWORKS.treatment.basin);
  g.box(-0.86, 0.24, 0.16, 0.92, 0.005, 0.67, WATERWORKS.treatment.sludge);
  g.box(-0.42, 0.24, 0.12, 0.04, 0.03, 0.75, STEEL);
  // Control building.
  g.box(0.25, 0.04, 0.2, 0.62, 0.42, 0.62, WATERWORKS.treatment.hall, { top: WATERWORKS.treatment.hallTop });
  g.windows(0.25, 0.1, 0.2, 0.62, 0.3, 0.62, { rows: 1, cols: 3, lit: on ? 0.75 : 0, glow: LAMP, seed: 7 });
  g.cylinder(0.75, 0.04, 0.85, 0.05, 0.5, STEEL, { segments: 6 });
  g.boxC(0.75, 0.54, 0.85, 0.08, 0.05, 0.08, MATERIAL.glassDark, { glow: on ? GLOW.pale : 0 });
}

/** The rotating scraper bridge of a clarifier (animated). */
export function buildScraper(g: GeoBuilder): void {
  g.boxC(0, 0.33, 0, 0.84, 0.035, 0.06, MATERIAL.caution);
  g.boxC(0.38, 0.29, 0, 0.05, 0.08, 0.08, MATERIAL.steelDark);
}

function desalination(g: GeoBuilder, on: boolean): void {
  g.boxC(0, 0, 0, 2.94, 0.04, 2.94, MATERIAL.gravel);
  // Main hall (inland side, -Z) with a saw-tooth roof.
  const hall = on ? WATERWORKS.desal.hall : WATERWORKS.desal.hallOff;
  g.box(-1.4, 0.04, -1.4, 2.8, 0.7, 1.15, hall, { top: WATERWORKS.desal.hallTop });
  g.windows(-1.4, 0.12, -1.4, 2.8, 0.5, 1.15, { rows: 2, cols: 12, lit: on ? 0.6 : 0, glow: GLOW.cool, seed: 13 });
  for (let k = 0; k < 4; k++) {
    const x0 = -1.4 + k * 0.7;
    g.quad([x0, 0.74, -0.25], [x0 + 0.7, 0.74, -0.25], [x0 + 0.7, 1.0, -0.8], [x0, 1.0, -0.8], WATERWORKS.desal.membrane);
    g.quad([x0, 1.0, -0.8], [x0 + 0.7, 1.0, -0.8], [x0 + 0.7, 0.74, -0.8], [x0, 0.74, -0.8], WATERWORKS.desal.membraneBack, on ? WATERWORKS.desal.membraneGlow : 0);
  }
  // Rows of pressure vessels (reverse osmosis racks).
  for (let row = 0; row < 3; row++) {
    const z = 0.05 + row * 0.32;
    g.box(-1.3, 0.04, z - 0.02, 0.05, 0.3, 0.05, STEEL);
    g.box(0.5, 0.04, z - 0.02, 0.05, 0.3, 0.05, STEEL);
    for (let k = 0; k < 2; k++) beam(g, [-1.32, 0.14 + k * 0.12, z], [0.55, 0.14 + k * 0.12, z], 0.09, WATERWORKS.desal.pipe);
  }
  // Brine tank and the intake / outfall pipes to the sea (+Z).
  g.cylinder(1.0, 0.04, 0.35, 0.35, 0.55, WATERWORKS.desal.tank, { segments: 14, cap: WATERWORKS.desal.tankTop });
  beam(g, [0.9, 0.12, 0.7], [0.9, 0.06, 1.55], 0.14, WATERWORKS.pump.pipe);
  beam(g, [1.25, 0.12, 0.7], [1.25, 0.06, 1.55], 0.1, WATERWORKS.desal.outfall);
  quad2(g, [0.8, 0.03, 1.42], [1.35, 0.03, 1.42], [1.35, 0.03, 1.5], [0.8, 0.03, 1.5], WATERWORKS.desal.spill);
}

export type ModelFn = (g: GeoBuilder, on: boolean) => void;

export const WATER_MODELS: Record<string, ModelFn> = {
  [WATER_DEFS.pump]: pump,
  [WATER_DEFS.tower]: tower,
  [WATER_DEFS.treatment]: treatment,
  [WATER_DEFS.desalination]: desalination,
};

/** Rotation of a structure's model so its water side faces the water. */
export function modelRotation(world: Grid, s: Structure): number {
  if (s.key === WATER_DEFS.pump) return facingWater(world, s);
  if (s.key === WATER_DEFS.desalination) return facingWater(world, s, true);
  return 0;
}
