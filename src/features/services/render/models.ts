/**
 * Hand-crafted procedural models of the eight service buildings (SPEC 16).
 * Model space: footprint centred on the origin, ground at Y = 0, +Z is the front.
 */
import { GLOW, MATERIAL, NATURE, SERVICES, SIGNAL, VEHICLES, shade, type GeoBuilder, type V3 } from '@core/render';
import { SERVICE_DEFS } from '../contracts';

export type ModelBuilder = (g: GeoBuilder, on: boolean) => void;

const PAVE = MATERIAL.concrete;
const ASPHALT = MATERIAL.asphalt;
const ROOF_GREY = MATERIAL.roofGrey;
const LEAF = NATURE.leaf;
const TRUNK = NATURE.trunk;
const LINE = MATERIAL.marking;

/** Ground slab covering the footprint. */
function slab(g: GeoBuilder, w: number, d: number, color: number): void {
  g.box(-w / 2 + 0.02, 0, -d / 2 + 0.02, w - 0.04, 0.04, d - 0.04, color);
}

function tree(g: GeoBuilder, x: number, z: number, s = 1, leaf: number = LEAF): void {
  g.cylinder(x, 0.04, z, 0.025 * s, 0.14 * s, TRUNK, { segments: 5 });
  g.cylinder(x, 0.14 * s, z, 0.12 * s, 0.3 * s, leaf, { segments: 6, rTop: 0 });
}

function lamp(g: GeoBuilder, x: number, z: number, on: boolean): void {
  g.box(x - 0.012, 0.04, z - 0.012, 0.024, 0.3, 0.024, MATERIAL.iron);
  g.box(x - 0.03, 0.34, z - 0.03, 0.06, 0.04, 0.06, GLOW.lens, { glow: on ? GLOW.warm : 0 });
}

/** A parked car. `along` is the axis of its length. */
function car(g: GeoBuilder, x: number, z: number, body: number, along: 'x' | 'z', beacon = 0): void {
  const long = 0.3;
  const wide = 0.15;
  const [w, d] = along === 'x' ? [long, wide] : [wide, long];
  g.boxC(x, 0.05, z, w, 0.07, d, body);
  const [cw, cd] = along === 'x' ? [0.16, 0.13] : [0.13, 0.16];
  g.boxC(x, 0.12, z, cw, 0.05, cd, MATERIAL.glassDark);
  if (beacon) g.boxC(x, 0.17, z, along === 'x' ? 0.04 : 0.1, 0.02, along === 'x' ? 0.1 : 0.04, beacon, { glow: beacon });
}

/** Double-sided quad (for thin sloped parts such as a slide). */
function sheet(g: GeoBuilder, a: V3, b: V3, c: V3, d: V3, color: number): void {
  g.quad(a, b, c, d, color);
  g.quad(d, c, b, a, shade(color, 0.85));
}

// ------------------------------------------------------------------ police

function police(g: GeoBuilder, on: boolean): void {
  const wall = SERVICES.police.wall;
  const navy = SERVICES.police.navy;
  slab(g, 2, 2, PAVE);
  // Main block with a navy parapet.
  g.box(-0.9, 0.04, -0.9, 1.25, 0.62, 1.05, wall, { top: ROOF_GREY });
  g.windows(-0.9, 0.04, -0.9, 1.25, 0.62, 1.05, { rows: 2, lit: on ? 0.6 : 0, seed: 11 });
  g.box(-0.92, 0.66, -0.92, 1.29, 0.05, 1.09, navy, { top: ROOF_GREY });
  // Garage wing with a roller door.
  g.box(0.4, 0.04, -0.9, 0.5, 0.34, 0.9, shade(wall, 0.92), { top: ROOF_GREY });
  g.box(0.46, 0.04, 0.0, 0.38, 0.24, 0.015, SERVICES.police.door);
  // Entrance vestibule, canopy and lit sign.
  g.box(-0.55, 0.04, 0.15, 0.5, 0.3, 0.12, SERVICES.police.porch);
  g.box(-0.62, 0.34, 0.15, 0.64, 0.035, 0.26, navy);
  g.box(-0.52, 0.4, 0.15, 0.44, 0.09, 0.02, SERVICES.police.sign, { glow: on ? GLOW.blue : 0 });
  // The blue light on the roof and a radio mast.
  g.box(-0.06, 0.71, -0.56, 0.14, 0.08, 0.14, SERVICES.police.beacon, { glow: SERVICES.police.beaconGlow, top: SERVICES.police.beaconTop });
  g.box(-0.78, 0.71, -0.8, 0.03, 0.55, 0.03, MATERIAL.steelLight);
  g.box(-0.79, 1.26, -0.81, 0.05, 0.04, 0.05, SIGNAL.red, { glow: GLOW.red });
  // Car park with two patrol cars.
  g.box(0.0, 0.04, 0.2, 0.95, 0.008, 0.72, ASPHALT);
  g.box(0.42, 0.05, 0.3, 0.015, 0.002, 0.5, LINE);
  car(g, 0.24, 0.58, SERVICES.police.car, 'z', SIGNAL.blue);
  car(g, 0.62, 0.58, SERVICES.police.car, 'z', SIGNAL.blue);
  // Flagpole, hedge and a lamp.
  g.box(-0.86, 0.04, 0.74, 0.02, 0.46, 0.02, MATERIAL.pole);
  g.box(-0.84, 0.38, 0.745, 0.15, 0.08, 0.01, navy);
  g.box(-0.95, 0.04, 0.86, 0.85, 0.09, 0.08, NATURE.hedge);
  lamp(g, -0.1, 0.86, on);
}

// ------------------------------------------------------------------ fire

function fireTruck(g: GeoBuilder, x: number, z: number, on: boolean): void {
  const red = SERVICES.fire.red;
  g.boxC(x, 0.05, z - 0.03, 0.17, 0.12, 0.34, red);
  g.boxC(x, 0.05, z + 0.17, 0.17, 0.16, 0.1, red);
  g.boxC(x, 0.15, z + 0.2, 0.15, 0.04, 0.03, MATERIAL.glassDark);
  g.boxC(x, 0.17, z - 0.05, 0.06, 0.02, 0.3, SERVICES.fire.ladder);
  g.boxC(x, 0.21, z + 0.17, 0.12, 0.02, 0.03, GLOW.red, { glow: on ? GLOW.red : 0 });
}

function fire(g: GeoBuilder, on: boolean): void {
  const brick = SERVICES.fire.brick;
  const trim = SERVICES.fire.trim;
  const red = SERVICES.fire.red;
  slab(g, 2, 2, PAVE);
  // Engine hall with three red doors facing the street.
  g.box(-0.92, 0.04, -0.85, 1.35, 0.56, 1.05, brick, { top: MATERIAL.roofSlate });
  g.windows(-0.92, 0.44, -0.85, 1.35, 0.14, 1.05, { rows: 1, lit: on ? 0.55 : 0, seed: 21 });
  g.box(-0.94, 0.38, -0.87, 1.39, 0.04, 1.09, trim, { top: trim });
  for (let k = 0; k < 3; k++) {
    const x0 = -0.87 + k * 0.43;
    g.box(x0, 0.04, 0.2, 0.36, 0.32, 0.016, red, { glow: on ? SERVICES.fire.doorGlow : 0 });
    for (let r = 1; r < 4; r++) g.box(x0, 0.04 + r * 0.08, 0.216, 0.36, 0.008, 0.004, shade(red, 0.7));
  }
  // Hose-drying tower with a hip roof and a warning light.
  g.box(0.5, 0.04, -0.85, 0.34, 1.3, 0.34, brick, { top: MATERIAL.roofSlate });
  g.windows(0.5, 0.55, -0.85, 0.34, 0.75, 0.34, { rows: 3, lit: on ? 0.3 : 0, seed: 23 });
  g.pyramid(0.67, 1.34, -0.68, 0.44, 0.22, 0.44, SERVICES.fire.towerRoof);
  g.box(0.62, 1.56, -0.73, 0.1, 0.06, 0.1, red, { glow: on ? GLOW.red : 0 });
  // Apron, a truck out front, a hydrant.
  g.box(-0.9, 0.04, 0.22, 1.3, 0.008, 0.72, SERVICES.fire.apron);
  fireTruck(g, -0.69, 0.6, on);
  g.cylinder(0.76, 0.04, 0.72, 0.04, 0.1, SERVICES.fire.hydrant, { segments: 6 });
  g.box(0.5, 0.04, 0.3, 0.42, 0.08, 0.06, NATURE.hedge);
  lamp(g, 0.75, 0.9, on);
}

// ------------------------------------------------------------------ hospital

function hospital(g: GeoBuilder, on: boolean): void {
  const white = SERVICES.hospital.wall;
  const glass = MATERIAL.glass;
  const cross = SERVICES.hospital.cross;
  slab(g, 3, 3, SERVICES.hospital.lot);
  // Ward tower.
  g.box(-1.3, 0.04, -1.3, 1.5, 1.1, 1.3, white, { top: SERVICES.hospital.roof });
  g.windows(-1.3, 0.04, -1.3, 1.5, 1.1, 1.3, { rows: 6, lit: on ? 0.65 : 0, seed: 31, color: glass });
  // Helipad with an H on the roof.
  g.cylinder(-0.55, 1.14, -0.65, 0.5, 0.03, SERVICES.hospital.helipad, { segments: 14, cap: SERVICES.hospital.helipad });
  g.box(-0.72, 1.172, -0.85, 0.06, 0.01, 0.4, MATERIAL.white);
  g.box(-0.44, 1.172, -0.85, 0.06, 0.01, 0.4, MATERIAL.white);
  g.box(-0.66, 1.172, -0.68, 0.22, 0.01, 0.06, MATERIAL.white);
  for (const [dx, dz] of [
    [-0.45, 0],
    [0.45, 0],
    [0, -0.45],
    [0, 0.45],
  ] as const) {
    g.box(-0.57 + dx, 1.17, -0.67 + dz, 0.04, 0.02, 0.04, SERVICES.hospital.padLight, { glow: on ? SERVICES.hospital.padGlow : 0 });
  }
  // Red cross on the front of the tower.
  g.box(-0.62, 0.66, 0.0, 0.14, 0.36, 0.03, cross, { glow: on ? GLOW.red : 0 });
  g.box(-0.73, 0.77, 0.0, 0.36, 0.14, 0.03, cross, { glow: on ? GLOW.red : 0 });
  // Low treatment wing with a cross painted on its roof.
  g.box(0.25, 0.04, -1.3, 1.15, 0.5, 2.1, SERVICES.hospital.wing, { top: SERVICES.hospital.wingRoof });
  g.windows(0.25, 0.04, -1.3, 1.15, 0.5, 2.1, { rows: 2, lit: on ? 0.6 : 0, seed: 33, color: glass });
  g.box(0.71, 0.542, -0.6, 0.24, 0.01, 0.72, cross);
  g.box(0.47, 0.542, -0.36, 0.72, 0.01, 0.24, cross);
  // Ambulance bay.
  g.box(0.32, 0.32, 0.8, 0.95, 0.04, 0.5, SERVICES.hospital.canopy);
  g.box(0.34, 0.04, 1.26, 0.03, 0.28, 0.03, MATERIAL.steelLight);
  g.box(1.22, 0.04, 1.26, 0.03, 0.28, 0.03, MATERIAL.steelLight);
  g.boxC(0.62, 0.05, 1.05, 0.34, 0.14, 0.16, MATERIAL.white);
  g.boxC(0.62, 0.1, 1.05, 0.345, 0.03, 0.165, cross);
  g.boxC(0.62, 0.2, 1.05, 0.04, 0.02, 0.1, SIGNAL.blue, { glow: on ? SIGNAL.blue : 0 });
  // Visitor car park.
  g.box(-1.4, 0.04, 0.15, 1.5, 0.008, 1.25, ASPHALT);
  for (let k = 0; k < 5; k++) g.box(-1.32 + k * 0.3, 0.049, 0.2, 0.02, 0.002, 0.42, LINE);
  car(g, -1.17, 0.42, VEHICLES.parked[0], 'z');
  car(g, -0.57, 0.42, VEHICLES.parked[1], 'z');
  car(g, -0.27, 1.12, VEHICLES.parked[2], 'z');
  tree(g, -1.25, 1.25);
  tree(g, 1.3, 1.3, 0.9);
  lamp(g, 0.0, 1.32, on);
}

// ------------------------------------------------------------------ school

function school(g: GeoBuilder, on: boolean): void {
  const brick = SERVICES.school.brick;
  const roof = SERVICES.school.roof;
  const cream = SERVICES.school.cream;
  const blue = SERVICES.school.blue;
  const yellow = SERVICES.school.yellow;
  slab(g, 3, 2, SERVICES.school.field);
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
  g.box(-0.57, 0.76, -0.44, 0.1, 0.1, 0.006, MATERIAL.whiteWarm, { glow: on ? GLOW.warm : 0 });
  // Porch.
  g.box(-0.62, 0.04, -0.15, 0.42, 0.3, 0.14, cream);
  g.box(-0.66, 0.34, -0.17, 0.5, 0.03, 0.22, roof);
  // Playground: rubber surface, swings, slide, sandpit, hoop and a low fence.
  g.box(-0.1, 0.04, 0.0, 1.5, 0.01, 0.92, MATERIAL.terracotta);
  g.cylinder(1.12, 0.04, 0.68, 0.17, 0.025, SERVICES.school.sandPit, { segments: 10 });
  g.box(0.08, 0.05, 0.2, 0.03, 0.3, 0.03, blue);
  g.box(0.6, 0.05, 0.2, 0.03, 0.3, 0.03, blue);
  g.box(0.08, 0.33, 0.205, 0.55, 0.025, 0.02, blue);
  for (const sx of [0.24, 0.44]) {
    g.box(sx, 0.14, 0.21, 0.006, 0.19, 0.006, MATERIAL.iron);
    g.box(sx + 0.07, 0.14, 0.21, 0.006, 0.19, 0.006, MATERIAL.iron);
    g.box(sx - 0.005, 0.125, 0.19, 0.085, 0.015, 0.05, yellow);
  }
  g.box(0.92, 0.05, 0.12, 0.17, 0.22, 0.17, yellow);
  g.box(0.9, 0.27, 0.1, 0.21, 0.02, 0.21, blue);
  sheet(g, [0.95, 0.06, 0.65], [1.07, 0.06, 0.65], [1.07, 0.27, 0.29], [0.95, 0.27, 0.29], SERVICES.school.slide);
  g.box(0.3, 0.05, 0.82, 0.025, 0.36, 0.025, MATERIAL.steel);
  g.box(0.25, 0.36, 0.8, 0.14, 0.1, 0.012, MATERIAL.white);
  g.box(-0.1, 0.04, 0.95, 1.52, 0.07, 0.015, SERVICES.school.fence);
  g.box(1.41, 0.04, 0.0, 0.015, 0.07, 0.95, SERVICES.school.fence);
  // Flagpole and trees.
  g.box(-0.2, 0.04, 0.55, 0.02, 0.5, 0.02, MATERIAL.pole);
  g.box(-0.18, 0.44, 0.555, 0.14, 0.08, 0.01, SERVICES.school.board);
  tree(g, -1.25, 0.82, 0.9);
  tree(g, -0.6, 0.8, 0.8);
}

// ------------------------------------------------------------------ college

function college(g: GeoBuilder, on: boolean): void {
  const stone = SERVICES.college.stone;
  const slate = SERVICES.college.slate;
  const copper = SERVICES.college.copper;
  const path = SERVICES.college.path;
  slab(g, 4, 4, SERVICES.college.lawn);
  g.box(-0.12, 0.042, -0.7, 0.24, 0.008, 2.66, path);
  g.box(-1.1, 0.042, 0.2, 2.2, 0.008, 0.24, path);
  // Great hall with a pitched slate roof.
  g.box(-1.6, 0.04, -1.85, 3.2, 0.62, 0.85, stone);
  g.windows(-1.6, 0.04, -1.85, 3.2, 0.62, 0.85, { rows: 2, lit: on ? 0.55 : 0, seed: 51 });
  g.gable(0, 0.66, -1.425, 3.28, 0.32, 0.93, slate, 'x');
  // Clock tower with a copper spire.
  g.box(-0.25, 0.04, -1.2, 0.5, 1.45, 0.5, stone, { top: stone });
  g.windows(-0.25, 0.7, -1.2, 0.5, 0.5, 0.5, { rows: 2, cols: 2, lit: on ? 0.45 : 0, seed: 53 });
  g.box(-0.13, 1.24, -0.705, 0.26, 0.17, 0.012, MATERIAL.whiteWarm, { glow: on ? GLOW.warm : 0 });
  g.box(0.243, 1.24, -1.08, 0.012, 0.17, 0.26, MATERIAL.whiteWarm, { glow: on ? GLOW.warm : 0 });
  g.box(-0.28, 1.49, -1.23, 0.56, 0.06, 0.56, slate);
  g.pyramid(0, 1.55, -0.95, 0.5, 0.72, 0.5, copper);
  // Old west wing.
  g.box(-1.85, 0.04, -0.7, 0.75, 0.5, 2.45, stone);
  g.windows(-1.85, 0.04, -0.7, 0.75, 0.5, 2.45, { rows: 2, lit: on ? 0.5 : 0, seed: 55 });
  g.gable(-1.475, 0.54, 0.525, 0.83, 0.28, 2.53, slate, 'z');
  // Modern science block in glass.
  g.box(1.1, 0.04, -0.6, 0.75, 0.82, 2.2, SERVICES.college.lab, { top: SERVICES.college.labRoof });
  g.windows(1.1, 0.04, -0.6, 0.75, 0.82, 2.2, { rows: 4, lit: on ? 0.7 : 0, seed: 57, color: SERVICES.college.labGlass });
  g.box(1.3, 0.86, -0.2, 0.3, 0.1, 0.4, SERVICES.college.plant);
  // Quad: fountain and trees.
  g.cylinder(0, 0.04, 0.32, 0.24, 0.06, SERVICES.college.fountainRim, { segments: 10 });
  g.cylinder(0, 0.06, 0.32, 0.19, 0.02, SERVICES.college.fountain, { segments: 10 });
  g.cylinder(0, 0.06, 0.32, 0.03, 0.14, SERVICES.college.jet, { segments: 5 });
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
  const stone = SERVICES.library.stone;
  const cornice = SERVICES.library.cornice;
  const column = SERVICES.library.column;
  const copper = SERVICES.library.copper;
  slab(g, 2, 2, SERVICES.library.lot);
  // Front steps.
  g.box(-0.6, 0.04, 0.45, 1.2, 0.04, 0.38, SERVICES.library.stepLow);
  g.box(-0.55, 0.08, 0.45, 1.1, 0.04, 0.28, SERVICES.library.stepHigh);
  // Reading hall.
  g.box(-0.85, 0.04, -0.9, 1.7, 0.6, 1.35, stone);
  g.windows(-0.85, 0.04, -0.9, 1.7, 0.6, 1.35, { rows: 1, lit: on ? 0.75 : 0, seed: 61, color: SERVICES.library.window, glow: GLOW.lamp });
  g.box(-0.9, 0.64, -0.95, 1.8, 0.06, 1.45, cornice);
  // Portico.
  for (let k = 0; k < 4; k++) g.cylinder(-0.45 + k * 0.3, 0.12, 0.66, 0.045, 0.52, column, { segments: 6 });
  g.box(-0.56, 0.64, 0.45, 1.12, 0.07, 0.34, cornice);
  g.gable(0, 0.71, 0.62, 1.12, 0.2, 0.34, SERVICES.library.pediment, 'z');
  // Drum and copper dome.
  g.cylinder(0, 0.7, -0.25, 0.36, 0.1, SERVICES.library.drum, { segments: 12 });
  g.cylinder(0, 0.8, -0.25, 0.34, 0.2, copper, { segments: 12, rTop: 0.13 });
  g.cylinder(0, 1.0, -0.25, 0.13, 0.1, copper, { segments: 8, rTop: 0 });
  g.box(-0.02, 1.06, -0.27, 0.04, 0.08, 0.04, SERVICES.library.lantern, { glow: on ? GLOW.lamp : 0 });
  // Lamps and benches.
  lamp(g, -0.8, 0.8, on);
  lamp(g, 0.8, 0.8, on);
  g.box(-0.85, 0.04, 0.55, 0.2, 0.05, 0.07, MATERIAL.wood);
  g.box(0.65, 0.04, 0.55, 0.2, 0.05, 0.07, MATERIAL.wood);
}

// ------------------------------------------------------------------ museum

function museum(g: GeoBuilder, on: boolean): void {
  const marble = SERVICES.museum.marble;
  slab(g, 3, 3, SERVICES.museum.lot);
  // Three-step platform.
  g.box(-1.35, 0.04, -1.35, 2.7, 0.06, 2.6, SERVICES.museum.steps[0]);
  g.box(-1.25, 0.1, -1.25, 2.5, 0.06, 2.4, SERVICES.museum.steps[1]);
  g.box(-1.15, 0.16, -1.15, 2.3, 0.06, 2.2, SERVICES.museum.steps[2]);
  // Inner hall and its bronze door.
  g.box(-0.9, 0.22, -1.0, 1.8, 0.62, 1.55, SERVICES.museum.hall);
  g.box(-0.15, 0.22, 0.55, 0.3, 0.42, 0.014, SERVICES.museum.door, { glow: on ? SERVICES.museum.doorGlow : 0 });
  // Colonnade: six columns in front, four on each side.
  for (let k = 0; k < 6; k++) g.cylinder(-1.0 + k * 0.4, 0.22, 0.85, 0.06, 0.62, marble, { segments: 8 });
  for (const x of [-1.03, 1.03]) {
    for (const z of [-0.85, -0.42, 0.0, 0.42]) g.cylinder(x, 0.22, z, 0.055, 0.62, marble, { segments: 8 });
  }
  // Entablature, frieze and pediment.
  g.box(-1.15, 0.84, -1.15, 2.3, 0.12, 2.2, SERVICES.museum.entablature);
  g.box(-1.16, 0.88, -1.16, 2.32, 0.04, 2.22, SERVICES.museum.frieze);
  g.gable(0, 0.96, -0.05, 2.3, 0.38, 2.2, SERVICES.museum.pediment, 'z');
  // Exhibition banners.
  g.box(-0.66, 0.36, 0.84, 0.14, 0.36, 0.012, SERVICES.museum.bannerRed, { glow: on ? SERVICES.museum.bannerRedGlow : 0 });
  g.box(0.52, 0.36, 0.84, 0.14, 0.36, 0.012, SERVICES.museum.bannerBlue, { glow: on ? SERVICES.museum.bannerBlueGlow : 0 });
  // Forecourt statues on plinths and lamps.
  for (const x of [-1.2, 1.2]) {
    g.box(x - 0.08, 0.04, 1.28, 0.16, 0.14, 0.16, SERVICES.museum.plinth);
    g.cylinder(x, 0.18, 1.36, 0.035, 0.16, SERVICES.museum.statue, { segments: 6 });
    g.cylinder(x, 0.34, 1.36, 0.045, 0.06, SERVICES.museum.statue, { segments: 6 });
  }
  lamp(g, -0.6, 1.38, on);
  lamp(g, 0.6, 1.38, on);
}

// ------------------------------------------------------------------ prison

function prison(g: GeoBuilder, on: boolean): void {
  const wall = SERVICES.prison.wall;
  const wire = SERVICES.prison.wire;
  slab(g, 4, 4, SERVICES.prison.lot);
  // Perimeter wall with a gate on the street side, topped with wire.
  g.box(-1.92, 0.04, -1.92, 3.84, 0.42, 0.1, wall);
  g.box(-1.92, 0.04, 1.82, 1.5, 0.42, 0.1, wall);
  g.box(0.42, 0.04, 1.82, 1.5, 0.42, 0.1, wall);
  g.box(-1.92, 0.04, -1.82, 0.1, 0.42, 3.64, wall);
  g.box(1.82, 0.04, -1.82, 0.1, 0.42, 3.64, wall);
  g.box(-1.92, 0.46, -1.88, 3.84, 0.03, 0.02, wire);
  g.box(-1.88, 0.46, -1.82, 0.02, 0.03, 3.64, wire);
  g.box(1.86, 0.46, -1.82, 0.02, 0.03, 3.64, wire);
  g.box(-0.42, 0.04, 1.84, 0.84, 0.34, 0.06, SERVICES.prison.gate);
  g.box(-0.5, 0.38, 1.8, 1.0, 0.1, 0.14, SERVICES.prison.gateTop);
  // Watchtowers with lit cabins and searchlights.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * 1.74;
      const z = sz * 1.74;
      g.boxC(x, 0.04, z, 0.2, 0.9, 0.2, SERVICES.prison.tower);
      g.boxC(x, 0.94, z, 0.34, 0.18, 0.34, SERVICES.prison.cabin, { glow: on ? GLOW.warm : 0 });
      g.pyramid(x, 1.12, z, 0.42, 0.14, 0.42, SERVICES.prison.cabinRoof);
      g.boxC(x - sx * 0.2, 0.98, z - sz * 0.2, 0.06, 0.06, 0.06, SERVICES.prison.searchlight, { glow: on ? GLOW.pale : 0 });
    }
  }
  // Cell block.
  g.box(-1.4, 0.04, -1.5, 2.4, 0.78, 1.15, SERVICES.prison.block, { top: MATERIAL.roofFlat });
  g.windows(-1.4, 0.04, -1.5, 2.4, 0.78, 1.15, { rows: 4, lit: on ? 0.25 : 0, seed: 71, color: SERVICES.prison.blockWindow, glow: SERVICES.prison.blockGlow });
  g.box(-0.9, 0.82, -1.1, 0.2, 0.1, 0.2, SERVICES.prison.vent);
  g.box(0.3, 0.82, -1.1, 0.2, 0.1, 0.2, SERVICES.prison.vent);
  // Administration block by the gate.
  g.box(0.55, 0.04, 0.55, 0.95, 0.46, 0.9, SERVICES.prison.annex, { top: MATERIAL.roofFlat });
  g.windows(0.55, 0.04, 0.55, 0.95, 0.46, 0.9, { rows: 2, lit: on ? 0.6 : 0, seed: 73 });
  // Exercise yard with a court.
  g.box(-1.5, 0.045, 0.1, 1.2, 0.008, 1.0, SERVICES.prison.yard);
  g.box(-0.91, 0.054, 0.1, 0.02, 0.002, 1.0, MATERIAL.marking);
  g.box(-1.5, 0.054, 0.59, 1.2, 0.002, 0.02, MATERIAL.marking);
  lamp(g, 0.2, 1.3, on);
}

// ------------------------------------------------------------------ construction

/** Generic building site for a w x d footprint. */
export function construction(g: GeoBuilder, w: number, d: number): void {
  slab(g, w, d, MATERIAL.siteGround);
  g.boxC(0, 0.04, 0, w * 0.7, 0.28, d * 0.7, MATERIAL.siteFill, { top: MATERIAL.concreteDark });
  g.scaffold(w * 0.8, 0.55, d * 0.8);
  g.box(w / 2 - 0.35, 0.04, d / 2 - 0.3, 0.2, 0.12, 0.16, MATERIAL.caution);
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
