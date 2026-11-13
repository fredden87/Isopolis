/** Small procedural building parts shared by the zone building models (model space, Y up). */
import { GLOW, MATERIAL, NATURE, SIGNAL, TREES, ZONES, shade, type GeoBuilder, type V3 } from '@core/render';
import type { Style } from './palette';

/** Height of one storey in world units. */
export const FLOOR = 0.17;
/** Top of the lot slab; buildings stand on it. */
export const GROUND = 0.025;

/** The lot under a building: a thin slab inset from the footprint edge. */
export function lot(g: GeoBuilder, size: number, color: number): void {
  g.box(-size / 2 + 0.03, 0, -size / 2 + 0.03, size - 0.06, GROUND, size - 0.06, color);
}

export interface BlockOptions {
  wall?: number;
  top?: number;
  rows?: number;
  cols?: number;
  win?: number;
  lit?: number;
  seed?: number;
  /** No windows (sheds, tanks, podium walls). */
  blind?: boolean;
}

/** A building block centred on (cx, cz) standing on y, with a window grid lit at night. */
export function block(g: GeoBuilder, st: Style, cx: number, cz: number, w: number, d: number, y: number, h: number, o: BlockOptions = {}): void {
  g.boxC(cx, y, cz, w, h, d, o.wall ?? st.wall, { top: o.top ?? st.flat });
  if (o.blind) return;
  const rows = o.rows ?? Math.max(1, Math.round(h / FLOOR));
  const cols = o.cols ?? Math.max(1, Math.round(Math.max(w, d) / 0.24));
  g.windows(cx - w / 2, y, cz - d / 2, w, h, d, {
    rows,
    cols,
    color: o.win ?? st.win,
    glow: st.glow,
    lit: o.lit ?? st.lit,
    seed: st.seed + (o.seed ?? 0),
  });
}

/** Pitched roof matching the era: steep gable (brick), low gable (concrete) or a flat roof with a parapet (glass era). */
export function pitchedRoof(g: GeoBuilder, st: Style, cx: number, y: number, cz: number, w: number, d: number, axis: 'x' | 'z'): void {
  if (st.era === 2) {
    parapet(g, cx, y, cz, w, d, st.flat);
    return;
  }
  const h = st.era === 0 ? 0.2 : 0.12;
  g.gable(cx, y, cz, w + 0.06, h, d + 0.06, st.roof, axis);
}

/** Four low walls around a flat roof. */
export function parapet(g: GeoBuilder, cx: number, y: number, cz: number, w: number, d: number, color: number): void {
  const t = 0.03;
  const h = 0.04;
  const c = shade(color, 0.9);
  g.box(cx - w / 2, y, cz - d / 2, w, h, t, c);
  g.box(cx - w / 2, y, cz + d / 2 - t, w, h, t, c);
  g.box(cx - w / 2, y, cz - d / 2 + t, t, h, d - 2 * t, c);
  g.box(cx + w / 2 - t, y, cz - d / 2 + t, t, h, d - 2 * t, c);
}

export function chimney(g: GeoBuilder, x: number, y: number, z: number, h: number, color: number): void {
  g.box(x - 0.03, y, z - 0.03, 0.06, h, 0.06, color);
}

/** Rooftop machinery: a few small boxes. */
export function roofUnits(g: GeoBuilder, cx: number, y: number, cz: number, w: number, d: number, seed: number): void {
  const n = 2 + (seed % 2);
  for (let k = 0; k < n; k++) {
    const fx = ((seed * (k + 3) * 37) % 100) / 100 - 0.5;
    const fz = ((seed * (k + 5) * 53) % 100) / 100 - 0.5;
    g.boxC(cx + fx * w * 0.6, y, cz + fz * d * 0.6, 0.12, 0.07, 0.1, ZONES.acUnit);
  }
}

/** A rooftop water tank on legs (brick and concrete era towers). */
export function waterTank(g: GeoBuilder, x: number, y: number, z: number): void {
  g.box(x - 0.06, y, z - 0.06, 0.12, 0.05, 0.12, ZONES.chimney);
  g.cylinder(x, y + 0.05, z, 0.07, 0.12, ZONES.waterTank, { segments: 6 });
  g.cylinder(x, y + 0.17, z, 0.075, 0.05, ZONES.waterTankRoof, { segments: 6, rTop: 0 });
}

/** Antenna mast with a red light at the top. */
export function antenna(g: GeoBuilder, x: number, y: number, z: number, h: number): void {
  g.box(x - 0.015, y, z - 0.015, 0.03, h, 0.03, MATERIAL.steelPale);
  g.box(x - 0.025, y + h, z - 0.025, 0.05, 0.04, 0.05, SIGNAL.red, { glow: GLOW.red });
}

/** A green roof garden with shrubs. */
export function roofGarden(g: GeoBuilder, cx: number, y: number, cz: number, w: number, d: number, seed: number): void {
  g.boxC(cx, y, cz, w, 0.03, d, ZONES.roofGarden);
  const n = 3;
  for (let k = 0; k < n; k++) {
    const fx = ((seed * (k + 2) * 41) % 100) / 100 - 0.5;
    const fz = ((seed * (k + 7) * 29) % 100) / 100 - 0.5;
    g.cylinder(cx + fx * w * 0.7, y + 0.03, cz + fz * d * 0.7, 0.06, 0.1, ZONES.shrub, { segments: 5, rTop: 0 });
  }
}

/** Solar panels (glass era). */
export function solar(g: GeoBuilder, cx: number, y: number, cz: number, w: number, d: number): void {
  const rows = Math.max(1, Math.round(d / 0.16));
  for (let k = 0; k < rows; k++) {
    const z = cz - d / 2 + (k + 0.5) * (d / rows);
    g.boxC(cx, y, z, w * 0.85, 0.025, (d / rows) * 0.7, ZONES.solarPanel, { top: ZONES.solarPanelTop });
  }
}

/** A small broadleaf tree. */
export function tree(g: GeoBuilder, x: number, z: number, s: number): void {
  g.box(x - 0.02 * s, GROUND, z - 0.02 * s, 0.04 * s, 0.1 * s, 0.04 * s, NATURE.trunk);
  g.cylinder(x, GROUND + 0.08 * s, z, 0.11 * s, 0.2 * s, TREES.oak.dark, { segments: 6, rTop: 0.04 * s });
}

/** A garden pool. */
export function pool(g: GeoBuilder, x: number, z: number, w: number, d: number): void {
  g.boxC(x, GROUND, z, w + 0.04, 0.012, d + 0.04, ZONES.poolEdge);
  g.boxC(x, GROUND, z, w, 0.018, d, ZONES.pool, { top: ZONES.poolTop });
}

/** A striped shop awning on the +z face of a wall at z = zFace, sloping down and out. */
export function awning(g: GeoBuilder, x0: number, x1: number, zFace: number, y: number, depth: number, a: number, b: number): void {
  const n = Math.max(2, Math.round((x1 - x0) / 0.08));
  const dw = (x1 - x0) / n;
  for (let k = 0; k < n; k++) {
    const xa = x0 + k * dw;
    const xb = xa + dw;
    const c = k % 2 === 0 ? a : b;
    g.quad([xb, y, zFace], [xa, y, zFace], [xa, y - 0.06, zFace + depth], [xb, y - 0.06, zFace + depth], c);
  }
}

/** A glowing sign board on the +z face. */
export function sign(g: GeoBuilder, cx: number, y: number, zFace: number, w: number, h: number, color: number, glow: number): void {
  g.box(cx - w / 2, y, zFace, w, h, 0.025, color, { glow: glow || undefined });
}

/** A sawtooth (north-light) roof over x0..x1 by z0..z1 with `teeth` teeth rising toward +z. */
export function sawtooth(
  g: GeoBuilder,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
  teeth: number,
  roof: number,
  glass: number,
  glow: number,
): void {
  const tw = (z1 - z0) / teeth;
  const th = Math.min(0.14, tw * 0.6);
  for (let k = 0; k < teeth; k++) {
    const za = z0 + k * tw;
    const zb = za + tw;
    g.quad([x1, y, za], [x0, y, za], [x0, y + th, zb], [x1, y + th, zb], roof);
    g.quad([x0, y, zb], [x1, y, zb], [x1, y + th, zb], [x0, y + th, zb], glass, glow);
    g.tri([x1, y, za], [x1, y + th, zb], [x1, y, zb], shade(roof, 0.8));
    g.tri([x0, y, za], [x0, y, zb], [x0, y + th, zb], shade(roof, 0.75));
  }
}

/** A cylindrical tank with a cone cap. */
export function tank(g: GeoBuilder, x: number, z: number, r: number, h: number, color: number, y = GROUND): void {
  g.cylinder(x, y, z, r, h, color, { segments: 8 });
  g.cylinder(x, y + h, z, r, r * 0.4, shade(color, 0.9), { segments: 8, rTop: 0 });
}

/** A factory chimney; records its top for the smoke emitters. */
export function smokestack(
  g: GeoBuilder,
  tops: V3[] | null,
  x: number,
  z: number,
  r: number,
  h: number,
  color: number,
  y = GROUND,
): void {
  g.cylinder(x, y, z, r, h, color, { segments: 6, rTop: r * 0.8 });
  g.cylinder(x, y + h * 0.82, z, r * 0.86, h * 0.08, ZONES.tankBand, { segments: 6 });
  tops?.push([x, y + h, z]);
}

/** A row of pipes between two points at height y (along x). */
export function pipeRun(g: GeoBuilder, x0: number, x1: number, z: number, y: number, color: number): void {
  g.box(Math.min(x0, x1), y, z - 0.025, Math.abs(x1 - x0), 0.05, 0.05, color);
  g.box(Math.min(x0, x1) + 0.02, GROUND, z - 0.015, 0.03, y - GROUND, 0.03, shade(color, 0.8));
  g.box(Math.max(x0, x1) - 0.05, GROUND, z - 0.015, 0.03, y - GROUND, 0.03, shade(color, 0.8));
}

/** Boarded-up rubbish around an abandoned building. */
export function debris(g: GeoBuilder, size: number, seed: number): void {
  for (let k = 0; k < 3 + size; k++) {
    const fx = ((seed * (k + 3) * 61) % 100) / 100 - 0.5;
    const fz = ((seed * (k + 11) * 23) % 100) / 100 - 0.5;
    g.boxC(fx * size * 0.85, GROUND, fz * size * 0.85, 0.07 + (k % 3) * 0.03, 0.03 + (k % 2) * 0.02, 0.05, ZONES.debris);
  }
}

/** A lattice crane for construction sites. */
export function crane(g: GeoBuilder, x: number, z: number, h: number, jib: number): void {
  const c = ZONES.crane;
  g.box(x - 0.04, GROUND, z - 0.04, 0.08, h, 0.08, c);
  g.box(x - jib * 0.25, GROUND + h, z - 0.03, jib, 0.06, 0.06, c);
  g.box(x - jib * 0.25 - 0.02, GROUND + h - 0.08, z - 0.06, 0.12, 0.08, 0.12, ZONES.craneWeight);
  g.box(x + jib * 0.75 - 0.03, GROUND + h - 0.25, z - 0.005, 0.01, 0.25, 0.01, ZONES.craneCable);
}
