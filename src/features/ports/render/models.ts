/** Hand-crafted procedural models: seaport, airport, naval yard and army base (SPEC 21). */
import type { ClientCore, ClientWorld } from '@core/client';
import { S_CONSTRUCTING, type Structure } from '@core/grid';
import { GLOW, MATERIAL, NATURE, PORTS, SIGNAL, assetUrls, buildSite, shade, type GeoBuilder } from '@core/render';
import { hash01 } from '@core/tick';
import { PORT_DEFS } from '../contracts';

const CONCRETE = MATERIAL.concrete;
const ASPHALT = MATERIAL.asphalt;
const WHITE = MATERIAL.white;
const LIGHT = GLOW.lens;
const LIGHT_GLOW = GLOW.lamp;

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
  g.box(x - 0.09, 0.8, z - 0.08, 0.18, 0.12, 0.16, PORTS.cabin, { glow: GLOW.warm });
  g.box(x - 0.012, 0.6, z + 0.6, 0.024, 0.38, 0.024, MATERIAL.black);
  g.box(x - 0.03, 1.05, z - 0.53, 0.06, 0.04, 0.04, SIGNAL.redBright, { glow: GLOW.red });
}

function containers(g: GeoBuilder, x0: number, z0: number, cols: number, rows: number, seed: number): void {
  const palette = PORTS.containers;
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
  g.box(-hw, 0.06, hh - 0.12, w, 0.02, 0.1, PORTS.quay);
  g.box(-hw + 0.05, 0.08, hh - 0.2, w - 0.1, 0.004, 0.02, MATERIAL.safetyYellow);
  for (let k = 0; k < Math.round(w * 2); k++) g.box(-hw + 0.2 + k * 0.5, 0.08, hh - 0.08, 0.05, 0.06, 0.05, PORTS.bollard);
  // Warehouses at the back.
  for (const cx of [-hw * 0.5, hw * 0.5]) {
    g.box(cx - hw * 0.42, 0.06, -hh + 0.08, hw * 0.84, 0.42, h * 0.32, PORTS.warehouse);
    g.gable(cx, 0.48, -hh + 0.08 + h * 0.16, hw * 0.88, 0.22, h * 0.34, PORTS.warehouseRoof, 'x');
    g.box(cx - 0.18, 0.06, -hh + 0.08 + h * 0.32, 0.36, 0.3, 0.01, PORTS.warehouseDoor);
  }
  containers(g, -hw + 0.25, -0.15, Math.floor((w - 0.6) / 0.34), 3, 5);
  crane(g, -hw + w * 0.3, hh - 0.35, PORTS.craneOrange);
  crane(g, -hw + w * 0.72, hh - 0.35, PORTS.craneTeal);
  // Light masts.
  for (const lx of [-hw + 0.15, hw - 0.15]) {
    g.box(lx - 0.02, 0.06, -0.05, 0.04, 0.85, 0.04, MATERIAL.steelDark);
    g.box(lx - 0.07, 0.9, -0.08, 0.14, 0.05, 0.1, LIGHT, { glow: LIGHT_GLOW });
  }
}

/** Seaport rotated so the quay faces +X instead (for water on the east / west side). */
function seaportSide(g: GeoBuilder, w: number, h: number): void {
  const hw = w / 2;
  const hh = h / 2;
  g.box(-hw, 0, -hh, w, 0.06, h, CONCRETE);
  g.box(hw - 0.12, 0.06, -hh, 0.1, 0.02, h, PORTS.quay);
  g.box(hw - 0.2, 0.08, -hh + 0.05, 0.02, 0.004, h - 0.1, MATERIAL.safetyYellow);
  for (let k = 0; k < Math.round(h * 2); k++) g.box(hw - 0.08, 0.08, -hh + 0.2 + k * 0.5, 0.05, 0.06, 0.05, PORTS.bollard);
  g.box(-hw + 0.08, 0.06, -hh + 0.1, w * 0.3, 0.42, h - 0.2, PORTS.warehouse);
  g.gable(-hw + 0.08 + w * 0.15, 0.48, 0, w * 0.32, 0.22, h - 0.15, PORTS.warehouseRoof, 'z');
  for (let r = 0; r < Math.floor(h / 0.5); r++) {
    for (let t = 0; t < 1 + Math.floor(hash01(r, 9) * 3); t++) {
      g.box(-0.2, 0.06 + t * 0.13, -hh + 0.25 + r * 0.45, 0.14, 0.12, 0.32, PORTS.containers[(r + t) % 4]!);
      g.box(0.05, 0.06 + t * 0.13, -hh + 0.25 + r * 0.45, 0.14, 0.12, 0.32, PORTS.containers[[4, 3, 0, 1][(r + t) % 4]!]!);
    }
  }
  // Cranes with booms toward +X: build them along Z by swapping axes.
  for (const [cz, color] of [
    [-hh + h * 0.3, PORTS.craneOrange],
    [-hh + h * 0.72, PORTS.craneTeal],
  ] as const) {
    const cx = hw - 0.35;
    for (const dx of [-0.2, 0.2]) for (const dz of [-0.16, 0.16]) g.box(cx + dx - 0.025, 0.06, cz + dz - 0.025, 0.05, 0.9, 0.05, color);
    g.box(cx - 0.25, 0.9, cz - 0.2, 0.5, 0.08, 0.4, color);
    g.box(cx - 0.55, 0.98, cz - 0.05, 1.45, 0.07, 0.1, shade(color, 0.9));
    g.box(cx - 0.08, 0.8, cz - 0.09, 0.16, 0.12, 0.18, PORTS.cabin, { glow: GLOW.warm });
    g.box(cx + 0.6, 0.6, cz - 0.012, 0.024, 0.38, 0.024, MATERIAL.black);
  }
}

/** Airport: runway along X on the +Z side, terminal, tower and hangar at the back. */
function airport(g: GeoBuilder, w: number, h: number): void {
  const hw = w / 2;
  const hh = h / 2;
  g.box(-hw, 0, -hh, w, 0.03, h, NATURE.field);
  // Runway with markings and edge lights.
  const rz0 = hh - 1.15;
  const rz1 = hh - 0.25;
  g.box(-hw + 0.05, 0.03, rz0, w - 0.1, 0.02, rz1 - rz0, ASPHALT);
  const mid = (rz0 + rz1) / 2;
  for (let k = 0; k < 9; k++) g.box(-hw + 0.7 + k * 0.52, 0.05, mid - 0.015, 0.28, 0.004, 0.03, WHITE);
  for (const end of [-hw + 0.15, hw - 0.45]) for (let k = 0; k < 5; k++) g.box(end, 0.05, rz0 + 0.1 + k * 0.15, 0.3, 0.004, 0.06, WHITE);
  for (let k = 0; k <= 12; k++) {
    const x = -hw + 0.1 + k * ((w - 0.2) / 12);
    for (const z of [rz0 + 0.03, rz1 - 0.03]) g.box(x - 0.02, 0.05, z - 0.02, 0.04, 0.03, 0.04, LIGHT, { glow: k === 0 || k === 12 ? GLOW.green : GLOW.pale });
  }
  // Taxiway and apron.
  g.box(-hw + 0.4, 0.03, rz0 - 0.45, w - 0.8, 0.015, 0.25, MATERIAL.asphaltWorn);
  g.box(-hw + 0.9, 0.03, -hh + 1.1, w * 0.55, 0.015, rz0 - 0.45 - (-hh + 1.1), MATERIAL.tarmac);
  // Terminal: long glass hall.
  g.box(-hw + 0.9, 0.03, -hh + 0.15, w * 0.55, 0.45, 0.85, PORTS.terminal, { top: PORTS.terminalRoof });
  g.windows(-hw + 0.9, 0.03, -hh + 0.15, w * 0.55, 0.45, 0.85, { rows: 2, cols: 14, lit: 0.8, seed: 3, color: PORTS.terminalWindow });
  g.box(-hw + 0.85, 0.48, -hh + 0.1, w * 0.55 + 0.1, 0.05, 0.95, PORTS.canopy);
  // Jet bridges.
  for (const jx of [-hw + 1.4, -hw + 2.2]) g.box(jx, 0.18, -hh + 1.0, 0.08, 0.08, 0.45, PORTS.jetBridge);
  // Control tower.
  const tx = hw - 0.9;
  const tz = -hh + 0.6;
  g.cylinder(tx, 0.03, tz, 0.14, 1.25, MATERIAL.concretePale, { segments: 8 });
  g.cylinder(tx, 1.28, tz, 0.28, 0.2, PORTS.towerCab, { segments: 8, glow: PORTS.towerCabGlow, rTop: 0.3 });
  g.cylinder(tx, 1.48, tz, 0.3, 0.05, PORTS.towerCap, { segments: 8 });
  g.box(tx - 0.015, 1.53, tz - 0.015, 0.03, 0.22, 0.03, MATERIAL.steelDark);
  g.box(tx - 0.03, 1.75, tz - 0.03, 0.06, 0.05, 0.06, SIGNAL.redBright, { glow: GLOW.red });
  // Hangar with an arched roof.
  const hx = hw - 1.9;
  g.box(hx - 0.55, 0.03, -hh + 0.15, 1.1, 0.4, 0.9, PORTS.hangar);
  g.gable(hx, 0.43, -hh + 0.6, 1.14, 0.18, 0.94, PORTS.hangarRoof, 'z');
  g.box(hx - 0.4, 0.03, -hh + 1.05, 0.8, 0.34, 0.01, PORTS.hangarDoor);
  // A parked airliner on the apron.
  plane(g, -hw + 2.9, 0.06, -hh + 1.55, 0.8);
}

/** Small airliner pointing along +X, scale 1 ≈ 0.9 tiles long. */
export function plane(g: GeoBuilder, x: number, y: number, z: number, s = 1): void {
  g.box(x - 0.45 * s, y + 0.04 * s, z - 0.06 * s, 0.9 * s, 0.12 * s, 0.12 * s, PORTS.plane.body);
  g.box(x + 0.45 * s, y + 0.06 * s, z - 0.04 * s, 0.06 * s, 0.08 * s, 0.08 * s, PORTS.plane.nose);
  g.box(x - 0.1 * s, y + 0.07 * s, z - 0.45 * s, 0.22 * s, 0.03 * s, 0.9 * s, PORTS.plane.wing);
  g.box(x - 0.45 * s, y + 0.08 * s, z - 0.18 * s, 0.12 * s, 0.02 * s, 0.36 * s, PORTS.plane.wing);
  g.box(x - 0.45 * s, y + 0.15 * s, z - 0.01 * s, 0.12 * s, 0.16 * s, 0.02 * s, PORTS.plane.tail);
  g.box(x + 0.15 * s, y + 0.1 * s, z - 0.065 * s, 0.25 * s, 0.03 * s, 0.13 * s, PORTS.plane.cockpit, { glow: GLOW.warm });
  g.box(x - 0.03 * s, y + 0.075 * s, z - 0.47 * s, 0.04 * s, 0.03 * s, 0.03 * s, SIGNAL.red, { glow: GLOW.red });
  g.box(x - 0.03 * s, y + 0.075 * s, z + 0.44 * s, 0.04 * s, 0.03 * s, 0.03 * s, SIGNAL.green, { glow: GLOW.green });
}

function navalYard(g: GeoBuilder): void {
  g.box(-3, 0, -3, 6, 0.06, 6, MATERIAL.gravel);
  // Dock basin open to +Z with a grey warship.
  g.box(-1.6, 0.0, 0.2, 2.2, 0.065, 2.8, PORTS.naval.dock);
  g.box(-1.75, 0.06, 0.2, 0.15, 0.12, 2.8, PORTS.naval.dockWall);
  g.box(0.6, 0.06, 0.2, 0.15, 0.12, 2.8, PORTS.naval.dockWall);
  g.box(-1.15, 0.03, 0.5, 1.2, 0.22, 2.2, PORTS.naval.hull);
  g.box(-0.95, 0.25, 1.0, 0.8, 0.22, 0.8, PORTS.naval.superstructure);
  g.box(-0.7, 0.47, 1.25, 0.3, 0.25, 0.3, PORTS.naval.superstructure);
  g.box(-0.57, 0.72, 1.38, 0.04, 0.3, 0.04, PORTS.naval.mast);
  g.box(-0.6, 1.02, 1.37, 0.1, 0.03, 0.06, SIGNAL.redBright, { glow: GLOW.red });
  g.box(-0.7, 0.25, 0.6, 0.2, 0.08, 0.3, PORTS.naval.gun);
  // Barracks and offices.
  for (const bz of [-2.7, -1.9, -1.1]) {
    g.box(-2.7, 0.06, bz, 1.6, 0.36, 0.6, PORTS.naval.shed);
    g.gable(-1.9, 0.42, bz + 0.3, 1.64, 0.18, 0.62, PORTS.naval.shedRoof, 'x');
    g.windows(-2.7, 0.06, bz, 1.6, 0.36, 0.6, { rows: 1, cols: 6, lit: 0.6, seed: 31 + Math.round(bz * 10) });
  }
  g.box(1.0, 0.06, -2.7, 1.7, 0.7, 1.2, PORTS.naval.hall);
  g.windows(1.0, 0.06, -2.7, 1.7, 0.7, 1.2, { rows: 3, cols: 8, lit: 0.55, seed: 7 });
  // Crane on the dock.
  crane(g, 1.4, 1.3, PORTS.craneGrey);
  // Flag.
  g.box(2.4, 0.06, -0.6, 0.03, 0.9, 0.03, MATERIAL.pole);
  g.box(2.43, 0.78, -0.6, 0.3, 0.16, 0.01, PORTS.naval.flag);
  // Perimeter fence.
  fence(g, 3);
}

function armyBase(g: GeoBuilder): void {
  g.box(-3, 0, -3, 6, 0.04, 6, PORTS.army.ground);
  g.box(-1.0, 0.04, -1.0, 2.0, 0.01, 2.0, PORTS.army.parade);
  // Barracks rows.
  for (const bz of [-2.7, -2.0]) {
    for (const bx of [-2.7, -0.6]) {
      g.box(bx, 0.04, bz, 1.6, 0.32, 0.5, PORTS.army.barracks);
      g.gable(bx + 0.8, 0.36, bz + 0.25, 1.64, 0.14, 0.52, PORTS.army.barracksRoof, 'x');
      g.windows(bx, 0.04, bz, 1.6, 0.32, 0.5, { rows: 1, cols: 6, lit: 0.5, seed: 50 + Math.round(bx * 7 + bz * 3) });
    }
  }
  // Vehicle depot with tanks.
  g.box(1.3, 0.04, -2.8, 1.5, 0.45, 1.3, PORTS.army.hq);
  g.box(1.3, 0.49, -2.8, 1.5, 0.04, 1.3, PORTS.army.hqTop);
  for (let k = 0; k < 4; k++) {
    const tx = -2.5 + k * 0.6;
    g.box(tx, 0.04, 1.6, 0.42, 0.12, 0.26, PORTS.army.tank);
    g.box(tx + 0.1, 0.16, 1.65, 0.2, 0.07, 0.16, PORTS.army.turret);
    g.box(tx + 0.28, 0.19, 1.71, 0.3, 0.025, 0.04, PORTS.army.gun);
  }
  // Water tower.
  g.cylinder(2.1, 0.04, 1.6, 0.05, 0.7, PORTS.army.radarMast, { segments: 6 });
  g.cylinder(2.1, 0.7, 1.6, 0.3, 0.32, PORTS.army.radar, { segments: 10 });
  // Watchtowers with floodlights on two corners.
  for (const [wx, wz] of [
    [-2.8, 2.8],
    [2.8, -0.2],
  ] as const) {
    for (const dx of [-0.08, 0.08]) for (const dz of [-0.08, 0.08]) g.box(wx + dx - 0.015, 0.04, wz + dz - 0.015, 0.03, 0.7, 0.03, PORTS.army.towerLeg);
    g.box(wx - 0.14, 0.74, wz - 0.14, 0.28, 0.16, 0.28, PORTS.army.towerHut);
    g.box(wx - 0.06, 0.9, wz - 0.06, 0.12, 0.05, 0.12, LIGHT, { glow: LIGHT_GLOW });
  }
  // Flag on the parade ground.
  g.box(-0.015, 0.05, -0.015, 0.03, 0.9, 0.03, MATERIAL.pole);
  g.box(0.015, 0.77, -0.005, 0.32, 0.16, 0.01, PORTS.army.flag);
  fence(g, 3);
}

function fence(g: GeoBuilder, r: number): void {
  const c = PORTS.army.fence;
  g.box(-r, 0.04, -r, 2 * r, 0.12, 0.02, c);
  g.box(-r, 0.04, r - 0.02, 2 * r, 0.12, 0.02, c);
  g.box(-r, 0.04, -r, 0.02, 0.12, 2 * r, c);
  g.box(r - 0.02, 0.04, -r, 0.02, 0.12, 2 * r, c);
}

function construction(g: GeoBuilder, w: number, h: number): void {
  g.boxC(0, 0, 0, w * 0.97, 0.04, h * 0.97, MATERIAL.siteGround);
  g.boxC(-w * 0.15, 0.04, 0, w * 0.4, 0.3, h * 0.5, MATERIAL.siteFill);
  g.scaffold(w * 0.9, 0.7, h * 0.9);
}

/**
 * Which model a port structure uses and how it is turned, from the side its water is on
 * (0 north, 1 east, 2 south, 3 west; see waterSide). The seaport's footprint is not square, so it
 * has one model with the quay on +Z and one with the quay on +X, each used at 0 or 2 turns; the
 * naval yard's basin opens to +Z and is turned to the water.
 */
export function portPlacement(key: string, side: number): { model: string; rotation: number } {
  if (key === PORT_DEFS.seaport) {
    if (side === 0 || side === 2) return { model: 'seaport', rotation: side === 0 ? 2 : 0 };
    return { model: 'seaportSide', rotation: side === 3 ? 2 : 0 };
  }
  if (key === PORT_DEFS.navy) return { model: 'navalYard', rotation: [2, 1, 0, 3][side] ?? 0 };
  return { model: key === PORT_DEFS.airport ? 'airport' : 'armyBase', rotation: 0 };
}

/** Built models of this slice (tools/blender/assets/ports), by file. */
const MODEL_FILES = import.meta.glob('./models/*.glb', { query: '?gz', import: 'default', eager: true });
const STRUCTURE_MODELS = ['seaport', 'seaportSide', 'airport', 'navalYard', 'armyBase'];

export function registerPortModels(client: ClientCore): void {
  const { render } = client;
  // Crafted port structures (`ports/<name>`); the procedural models are the fallback. They are
  // late-game buildings, so the pack loads in the background.
  render.assets.register({ id: 'ports.structures', urls: assetUrls('ports', MODEL_FILES, (f) => STRUCTURE_MODELS.includes(f)), pools: ['ports.'] });
  const crafted = (name: string, fallback: (g: GeoBuilder) => void) => (g: GeoBuilder): void => {
    g.assetOr(render.assets.get(`ports/${name}`), { lit: 0.6, seed: 7 }, () => fallback(g));
  };
  client.render.structures.register('ports.', (s: Structure, def, world) => {
    if (s.state & S_CONSTRUCTING) return { key: `ports.build:${s.w}x${s.h}`, build: (g) => void (buildSite(g, render.assets, s.w, s.h, { height: 1.2 }) || construction(g, s.w, s.h)) };
    switch (def.key) {
      case PORT_DEFS.seaport: {
        // Non-square footprint: only half turns keep it in place.
        const place = portPlacement(def.key, waterSide(world, s));
        if (place.model === 'seaport') return { key: `${def.key}:z`, rotation: place.rotation, hero: true, build: crafted('seaport', (g) => seaport(g, s.w, s.h)) };
        return { key: `${def.key}:x`, rotation: place.rotation, hero: true, build: crafted('seaportSide', (g) => seaportSide(g, s.w, s.h)) };
      }
      case PORT_DEFS.airport:
        return { key: def.key, hero: true, build: crafted('airport', (g) => airport(g, s.w, s.h)) };
      case PORT_DEFS.navy: {
        return { key: def.key, rotation: portPlacement(def.key, waterSide(world, s)).rotation, hero: true, build: crafted('navalYard', navalYard) };
      }
      case PORT_DEFS.army:
        return { key: def.key, hero: true, build: crafted('armyBase', armyBase) };
      default:
        return null;
    }
  });
}
