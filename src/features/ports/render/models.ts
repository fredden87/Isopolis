/** Hand-crafted procedural models: seaport, airport, naval yard and army base (SPEC 21). */
import type { ClientCore, ClientWorld } from '@core/client';
import { S_CONSTRUCTING, type Structure } from '@core/grid';
import { shade, type GeoBuilder } from '@core/render';
import { hash01 } from '@core/tick';
import { PORT_DEFS } from '../contracts';

const CONCRETE = 0xa9a49a;
const ASPHALT = 0x45484e;
const WHITE = 0xf0f0ea;
const LIGHT = 0xfff1c8;
const LIGHT_GLOW = 0xffd88a;

/** Which side of a footprint touches water most: 0 N, 1 E, 2 S, 3 W. */
export function waterSide(world: ClientWorld, s: { x: number; y: number; w: number; h: number }): number {
  const counts = [0, 0, 0, 0];
  for (let k = 0; k < s.w; k++) {
    if (world.inBounds(s.x + k, s.y - 1) && world.isWater(world.idx(s.x + k, s.y - 1))) counts[0]!++;
    if (world.inBounds(s.x + k, s.y + s.h) && world.isWater(world.idx(s.x + k, s.y + s.h))) counts[2]!++;
  }
  for (let k = 0; k < s.h; k++) {
    if (world.inBounds(s.x + s.w, s.y + k) && world.isWater(world.idx(s.x + s.w, s.y + k))) counts[1]!++;
    if (world.inBounds(s.x - 1, s.y + k) && world.isWater(world.idx(s.x - 1, s.y + k))) counts[3]!++;
  }
  let best = 2;
  for (const d of [2, 0, 1, 3]) if (counts[d]! > counts[best]!) best = d;
  return best;
}

/** Gantry crane with its boom reaching out over the water toward +Z. */
function crane(g: GeoBuilder, x: number, z: number, color: number): void {
  for (const dx of [-0.16, 0.16]) for (const dz of [-0.2, 0.2]) g.box(x + dx - 0.025, 0.06, z + dz - 0.025, 0.05, 0.9, 0.05, color);
  g.box(x - 0.2, 0.9, z - 0.25, 0.4, 0.08, 0.5, color);
  g.box(x - 0.05, 0.98, z - 0.55, 0.1, 0.07, 1.45, shade(color, 0.9));
  g.box(x - 0.09, 0.8, z - 0.08, 0.18, 0.12, 0.16, 0xe8e2d4, { glow: 0xffe2a0 });
  g.box(x - 0.012, 0.6, z + 0.6, 0.024, 0.38, 0.024, 0x2b2b2b);
  g.box(x - 0.03, 1.05, z - 0.53, 0.06, 0.04, 0.04, 0xff4a30, { glow: 0xff2a10 });
}

function containers(g: GeoBuilder, x0: number, z0: number, cols: number, rows: number, seed: number): void {
  const palette = [0xb5482f, 0x2f6ea8, 0x3b8a5a, 0xd2a43a, 0x8b8f96, 0x7a3e8a];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tiers = 1 + Math.floor(hash01(seed, r, c) * 3);
      for (let t = 0; t < tiers; t++) {
        const col = palette[Math.floor(hash01(seed + t, c, r) * palette.length)]!;
        g.box(x0 + c * 0.34, 0.06 + t * 0.13, z0 + r * 0.17, 0.32, 0.12, 0.14, col);
      }
    }
  }
}

/** Seaport model with the quay on the +Z side (w along X, h along Z). */
function seaport(g: GeoBuilder, w: number, h: number): void {
  const hw = w / 2;
  const hh = h / 2;
  g.box(-hw, 0, -hh, w, 0.06, h, CONCRETE);
  // Quay edge with bollards and a yellow safety line.
  g.box(-hw, 0.06, hh - 0.12, w, 0.02, 0.1, 0x8a857b);
  g.box(-hw + 0.05, 0.08, hh - 0.2, w - 0.1, 0.004, 0.02, 0xf2cf3a);
  for (let k = 0; k < Math.round(w * 2); k++) g.box(-hw + 0.2 + k * 0.5, 0.08, hh - 0.08, 0.05, 0.06, 0.05, 0x2d2f33);
  // Warehouses at the back.
  for (const cx of [-hw * 0.5, hw * 0.5]) {
    g.box(cx - hw * 0.42, 0.06, -hh + 0.08, hw * 0.84, 0.42, h * 0.32, 0x9c6b4c);
    g.gable(cx, 0.48, -hh + 0.08 + h * 0.16, hw * 0.88, 0.22, h * 0.34, 0x5d6670, 'x');
    g.box(cx - 0.18, 0.06, -hh + 0.08 + h * 0.32, 0.36, 0.3, 0.01, 0x2a2c30);
  }
  containers(g, -hw + 0.25, -0.15, Math.floor((w - 0.6) / 0.34), 3, 5);
  crane(g, -hw + w * 0.3, hh - 0.35, 0xd9532b);
  crane(g, -hw + w * 0.72, hh - 0.35, 0x2f8f8a);
  // Light masts.
  for (const lx of [-hw + 0.15, hw - 0.15]) {
    g.box(lx - 0.02, 0.06, -0.05, 0.04, 0.85, 0.04, 0x6c7077);
    g.box(lx - 0.07, 0.9, -0.08, 0.14, 0.05, 0.1, LIGHT, { glow: LIGHT_GLOW });
  }
}

/** Seaport rotated so the quay faces +X instead (for water on the east / west side). */
function seaportSide(g: GeoBuilder, w: number, h: number): void {
  const hw = w / 2;
  const hh = h / 2;
  g.box(-hw, 0, -hh, w, 0.06, h, CONCRETE);
  g.box(hw - 0.12, 0.06, -hh, 0.1, 0.02, h, 0x8a857b);
  g.box(hw - 0.2, 0.08, -hh + 0.05, 0.02, 0.004, h - 0.1, 0xf2cf3a);
  for (let k = 0; k < Math.round(h * 2); k++) g.box(hw - 0.08, 0.08, -hh + 0.2 + k * 0.5, 0.05, 0.06, 0.05, 0x2d2f33);
  g.box(-hw + 0.08, 0.06, -hh + 0.1, w * 0.3, 0.42, h - 0.2, 0x9c6b4c);
  g.gable(-hw + 0.08 + w * 0.15, 0.48, 0, w * 0.32, 0.22, h - 0.15, 0x5d6670, 'z');
  for (let r = 0; r < Math.floor(h / 0.5); r++) {
    for (let t = 0; t < 1 + Math.floor(hash01(r, 9) * 3); t++) {
      g.box(-0.2, 0.06 + t * 0.13, -hh + 0.25 + r * 0.45, 0.14, 0.12, 0.32, [0xb5482f, 0x2f6ea8, 0x3b8a5a, 0xd2a43a][(r + t) % 4]!);
      g.box(0.05, 0.06 + t * 0.13, -hh + 0.25 + r * 0.45, 0.14, 0.12, 0.32, [0x8b8f96, 0xd2a43a, 0xb5482f, 0x2f6ea8][(r + t) % 4]!);
    }
  }
  // Cranes with booms toward +X: build them along Z by swapping axes.
  for (const [cz, color] of [
    [-hh + h * 0.3, 0xd9532b],
    [-hh + h * 0.72, 0x2f8f8a],
  ] as const) {
    const cx = hw - 0.35;
    for (const dx of [-0.2, 0.2]) for (const dz of [-0.16, 0.16]) g.box(cx + dx - 0.025, 0.06, cz + dz - 0.025, 0.05, 0.9, 0.05, color);
    g.box(cx - 0.25, 0.9, cz - 0.2, 0.5, 0.08, 0.4, color);
    g.box(cx - 0.55, 0.98, cz - 0.05, 1.45, 0.07, 0.1, shade(color, 0.9));
    g.box(cx - 0.08, 0.8, cz - 0.09, 0.16, 0.12, 0.18, 0xe8e2d4, { glow: 0xffe2a0 });
    g.box(cx + 0.6, 0.6, cz - 0.012, 0.024, 0.38, 0.024, 0x2b2b2b);
  }
}

/** Airport: runway along X on the +Z side, terminal, tower and hangar at the back. */
function airport(g: GeoBuilder, w: number, h: number): void {
  const hw = w / 2;
  const hh = h / 2;
  g.box(-hw, 0, -hh, w, 0.03, h, 0x7d9a5e);
  // Runway with markings and edge lights.
  const rz0 = hh - 1.15;
  const rz1 = hh - 0.25;
  g.box(-hw + 0.05, 0.03, rz0, w - 0.1, 0.02, rz1 - rz0, ASPHALT);
  const mid = (rz0 + rz1) / 2;
  for (let k = 0; k < 9; k++) g.box(-hw + 0.7 + k * 0.52, 0.05, mid - 0.015, 0.28, 0.004, 0.03, WHITE);
  for (const end of [-hw + 0.15, hw - 0.45]) for (let k = 0; k < 5; k++) g.box(end, 0.05, rz0 + 0.1 + k * 0.15, 0.3, 0.004, 0.06, WHITE);
  for (let k = 0; k <= 12; k++) {
    const x = -hw + 0.1 + k * ((w - 0.2) / 12);
    for (const z of [rz0 + 0.03, rz1 - 0.03]) g.box(x - 0.02, 0.05, z - 0.02, 0.04, 0.03, 0.04, LIGHT, { glow: k === 0 || k === 12 ? 0x60ff70 : 0xfff0b0 });
  }
  // Taxiway and apron.
  g.box(-hw + 0.4, 0.03, rz0 - 0.45, w - 0.8, 0.015, 0.25, 0x55585e);
  g.box(-hw + 0.9, 0.03, -hh + 1.1, w * 0.55, 0.015, rz0 - 0.45 - (-hh + 1.1), 0x6b6e74);
  // Terminal: long glass hall.
  g.box(-hw + 0.9, 0.03, -hh + 0.15, w * 0.55, 0.45, 0.85, 0x8fb3c8, { top: 0xd8dde2 });
  g.windows(-hw + 0.9, 0.03, -hh + 0.15, w * 0.55, 0.45, 0.85, { rows: 2, cols: 14, lit: 0.8, seed: 3, color: 0x2b4a5e });
  g.box(-hw + 0.85, 0.48, -hh + 0.1, w * 0.55 + 0.1, 0.05, 0.95, 0xe6e8ea);
  // Jet bridges.
  for (const jx of [-hw + 1.4, -hw + 2.2]) g.box(jx, 0.18, -hh + 1.0, 0.08, 0.08, 0.45, 0xc7cbd0);
  // Control tower.
  const tx = hw - 0.9;
  const tz = -hh + 0.6;
  g.cylinder(tx, 0.03, tz, 0.14, 1.25, 0xd8d4cc, { segments: 8 });
  g.cylinder(tx, 1.28, tz, 0.28, 0.2, 0x3a5f78, { segments: 8, glow: 0x9fe0ff, rTop: 0.3 });
  g.cylinder(tx, 1.48, tz, 0.3, 0.05, 0xe8e6e0, { segments: 8 });
  g.box(tx - 0.015, 1.53, tz - 0.015, 0.03, 0.22, 0.03, 0x6c7077);
  g.box(tx - 0.03, 1.75, tz - 0.03, 0.06, 0.05, 0.06, 0xff4a30, { glow: 0xff2a10 });
  // Hangar with an arched roof.
  const hx = hw - 1.9;
  g.box(hx - 0.55, 0.03, -hh + 0.15, 1.1, 0.4, 0.9, 0xb7bcc2);
  g.gable(hx, 0.43, -hh + 0.6, 1.14, 0.18, 0.94, 0x8a9198, 'z');
  g.box(hx - 0.4, 0.03, -hh + 1.05, 0.8, 0.34, 0.01, 0x30343a);
  // A parked airliner on the apron.
  plane(g, -hw + 2.9, 0.06, -hh + 1.55, 0.8);
}

/** Small airliner pointing along +X, scale 1 ≈ 0.9 tiles long. */
export function plane(g: GeoBuilder, x: number, y: number, z: number, s = 1): void {
  g.box(x - 0.45 * s, y + 0.04 * s, z - 0.06 * s, 0.9 * s, 0.12 * s, 0.12 * s, 0xf2f3f5);
  g.box(x + 0.45 * s, y + 0.06 * s, z - 0.04 * s, 0.06 * s, 0.08 * s, 0.08 * s, 0xd8dbe0);
  g.box(x - 0.1 * s, y + 0.07 * s, z - 0.45 * s, 0.22 * s, 0.03 * s, 0.9 * s, 0xdfe3e8);
  g.box(x - 0.45 * s, y + 0.08 * s, z - 0.18 * s, 0.12 * s, 0.02 * s, 0.36 * s, 0xdfe3e8);
  g.box(x - 0.45 * s, y + 0.15 * s, z - 0.01 * s, 0.12 * s, 0.16 * s, 0.02 * s, 0x2f6ea8);
  g.box(x + 0.15 * s, y + 0.1 * s, z - 0.065 * s, 0.25 * s, 0.03 * s, 0.13 * s, 0x27384d, { glow: 0xffe6a8 });
  g.box(x - 0.03 * s, y + 0.075 * s, z - 0.47 * s, 0.04 * s, 0.03 * s, 0.03 * s, 0xc0392b, { glow: 0xff3020 });
  g.box(x - 0.03 * s, y + 0.075 * s, z + 0.44 * s, 0.04 * s, 0.03 * s, 0.03 * s, 0x2f9e4f, { glow: 0x40ff60 });
}

function navalYard(g: GeoBuilder): void {
  g.box(-3, 0, -3, 6, 0.06, 6, 0x9a968c);
  // Dock basin open to +Z with a grey warship.
  g.box(-1.6, 0.0, 0.2, 2.2, 0.065, 2.8, 0x2c5f86);
  g.box(-1.75, 0.06, 0.2, 0.15, 0.12, 2.8, 0x77736b);
  g.box(0.6, 0.06, 0.2, 0.15, 0.12, 2.8, 0x77736b);
  g.box(-1.15, 0.03, 0.5, 1.2, 0.22, 2.2, 0x6f7781);
  g.box(-0.95, 0.25, 1.0, 0.8, 0.22, 0.8, 0x8a929c);
  g.box(-0.7, 0.47, 1.25, 0.3, 0.25, 0.3, 0x8a929c);
  g.box(-0.57, 0.72, 1.38, 0.04, 0.3, 0.04, 0x4b5058);
  g.box(-0.6, 1.02, 1.37, 0.1, 0.03, 0.06, 0xff4a30, { glow: 0xff2a10 });
  g.box(-0.7, 0.25, 0.6, 0.2, 0.08, 0.3, 0x5b626b);
  // Barracks and offices.
  for (const bz of [-2.7, -1.9, -1.1]) {
    g.box(-2.7, 0.06, bz, 1.6, 0.36, 0.6, 0xc8c1ae);
    g.gable(-1.9, 0.42, bz + 0.3, 1.64, 0.18, 0.62, 0x6f6252, 'x');
    g.windows(-2.7, 0.06, bz, 1.6, 0.36, 0.6, { rows: 1, cols: 6, lit: 0.6, seed: 31 + Math.round(bz * 10) });
  }
  g.box(1.0, 0.06, -2.7, 1.7, 0.7, 1.2, 0xd6d2c8);
  g.windows(1.0, 0.06, -2.7, 1.7, 0.7, 1.2, { rows: 3, cols: 8, lit: 0.55, seed: 7 });
  // Crane on the dock.
  crane(g, 1.4, 1.3, 0x5e6a76);
  // Flag.
  g.box(2.4, 0.06, -0.6, 0.03, 0.9, 0.03, 0xd8d8d8);
  g.box(2.43, 0.78, -0.6, 0.3, 0.16, 0.01, 0x24508f);
  // Perimeter fence.
  fence(g, 3);
}

function armyBase(g: GeoBuilder): void {
  g.box(-3, 0, -3, 6, 0.04, 6, 0x8c8a6a);
  g.box(-1.0, 0.04, -1.0, 2.0, 0.01, 2.0, 0xa59f86);
  // Barracks rows.
  for (const bz of [-2.7, -2.0]) {
    for (const bx of [-2.7, -0.6]) {
      g.box(bx, 0.04, bz, 1.6, 0.32, 0.5, 0x6b7356);
      g.gable(bx + 0.8, 0.36, bz + 0.25, 1.64, 0.14, 0.52, 0x4a5040, 'x');
      g.windows(bx, 0.04, bz, 1.6, 0.32, 0.5, { rows: 1, cols: 6, lit: 0.5, seed: 50 + Math.round(bx * 7 + bz * 3) });
    }
  }
  // Vehicle depot with tanks.
  g.box(1.3, 0.04, -2.8, 1.5, 0.45, 1.3, 0x7b7f72);
  g.box(1.3, 0.49, -2.8, 1.5, 0.04, 1.3, 0x55594d);
  for (let k = 0; k < 4; k++) {
    const tx = -2.5 + k * 0.6;
    g.box(tx, 0.04, 1.6, 0.42, 0.12, 0.26, 0x4f5a3a);
    g.box(tx + 0.1, 0.16, 1.65, 0.2, 0.07, 0.16, 0x5c6844);
    g.box(tx + 0.28, 0.19, 1.71, 0.3, 0.025, 0.04, 0x3e4630);
  }
  // Water tower.
  g.cylinder(2.1, 0.04, 1.6, 0.05, 0.7, 0x7a7d80, { segments: 6 });
  g.cylinder(2.1, 0.7, 1.6, 0.3, 0.32, 0x9aa0a6, { segments: 10 });
  // Watchtowers with floodlights on two corners.
  for (const [wx, wz] of [
    [-2.8, 2.8],
    [2.8, -0.2],
  ] as const) {
    for (const dx of [-0.08, 0.08]) for (const dz of [-0.08, 0.08]) g.box(wx + dx - 0.015, 0.04, wz + dz - 0.015, 0.03, 0.7, 0.03, 0x5a5a52);
    g.box(wx - 0.14, 0.74, wz - 0.14, 0.28, 0.16, 0.28, 0x6b6b60);
    g.box(wx - 0.06, 0.9, wz - 0.06, 0.12, 0.05, 0.12, LIGHT, { glow: LIGHT_GLOW });
  }
  // Flag on the parade ground.
  g.box(-0.015, 0.05, -0.015, 0.03, 0.9, 0.03, 0xd8d8d8);
  g.box(0.015, 0.77, -0.005, 0.32, 0.16, 0.01, 0x3b6e3a);
  fence(g, 3);
}

function fence(g: GeoBuilder, r: number): void {
  const c = 0x9a9a92;
  g.box(-r, 0.04, -r, 2 * r, 0.12, 0.02, c);
  g.box(-r, 0.04, r - 0.02, 2 * r, 0.12, 0.02, c);
  g.box(-r, 0.04, -r, 0.02, 0.12, 2 * r, c);
  g.box(r - 0.02, 0.04, -r, 0.02, 0.12, 2 * r, c);
}

function construction(g: GeoBuilder, w: number, h: number): void {
  g.boxC(0, 0, 0, w * 0.97, 0.04, h * 0.97, 0x9b8f7a);
  g.boxC(-w * 0.15, 0.04, 0, w * 0.4, 0.3, h * 0.5, 0xb6aa92);
  g.scaffold(w * 0.9, 0.7, h * 0.9);
}

export function registerPortModels(client: ClientCore): void {
  client.render.structures.register('ports.', (s: Structure, def, world) => {
    if (s.state & S_CONSTRUCTING) return { key: `ports.build:${s.w}x${s.h}`, build: (g) => construction(g, s.w, s.h) };
    switch (def.key) {
      case PORT_DEFS.seaport: {
        const side = waterSide(world, s);
        // Non-square footprint: only half turns keep it in place.
        if (side === 0 || side === 2) return { key: `${def.key}:z`, rotation: side === 0 ? 2 : 0, build: (g) => seaport(g, s.w, s.h) };
        return { key: `${def.key}:x`, rotation: side === 3 ? 2 : 0, build: (g) => seaportSide(g, s.w, s.h) };
      }
      case PORT_DEFS.airport:
        return { key: def.key, build: (g) => airport(g, s.w, s.h) };
      case PORT_DEFS.navy: {
        const side = waterSide(world, s);
        return { key: def.key, rotation: [2, 1, 0, 3][side] ?? 0, build: navalYard };
      }
      case PORT_DEFS.army:
        return { key: def.key, build: armyBase };
      default:
        return null;
    }
  });
}
