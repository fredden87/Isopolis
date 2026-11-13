/** Procedural shape helpers for the arcologies slice models (GeoBuilder extensions). */
import { NATURE, TREES, shade, type GeoBuilder, type V3 } from '@core/render';

/** Both windings of a triangle, for thin parts seen from either side. */
export function tri2(g: GeoBuilder, a: V3, b: V3, c: V3, color: number, glow = 0): void {
  g.tri(a, b, c, color, glow);
  g.tri(a, c, b, color, glow);
}

/** Both windings of a quad. */
export function quad2(g: GeoBuilder, a: V3, b: V3, c: V3, d: V3, color: number, glow = 0): void {
  g.quad(a, b, c, d, color, glow);
  g.quad(a, d, c, b, color, glow);
}

/**
 * Surface of revolution through a list of (radius, y) profile points, outward faces.
 * Used for cooling towers, domes and tanks.
 */
export function lathe(
  g: GeoBuilder,
  cx: number,
  cz: number,
  profile: ReadonlyArray<readonly [number, number]>,
  color: number,
  opts: { segments?: number; glow?: number; inside?: boolean; both?: boolean; cap?: number } = {},
): void {
  const n = opts.segments ?? 12;
  for (let p = 0; p < profile.length - 1; p++) {
    const [r0, y0] = profile[p]!;
    const [r1, y1] = profile[p + 1]!;
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2;
      const a1 = ((k + 1) / n) * Math.PI * 2;
      const f = 0.8 + 0.2 * Math.cos(a0 - 0.6);
      const col = shade(color, f);
      const b0: V3 = [cx + Math.cos(a0) * r0, y0, cz - Math.sin(a0) * r0];
      const b1: V3 = [cx + Math.cos(a1) * r0, y0, cz - Math.sin(a1) * r0];
      const t0: V3 = [cx + Math.cos(a0) * r1, y1, cz - Math.sin(a0) * r1];
      const t1: V3 = [cx + Math.cos(a1) * r1, y1, cz - Math.sin(a1) * r1];
      if (opts.inside || opts.both) g.quad(b0, t0, t1, b1, shade(color, 0.7 + 0.25 * Math.cos(a0 + 2.4)), opts.glow ?? 0);
      if (!opts.inside) g.quad(b0, b1, t1, t0, col, opts.glow ?? 0);
    }
  }
  if (opts.cap !== undefined) {
    const [r, y] = profile[profile.length - 1]!;
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2;
      const a1 = ((k + 1) / n) * Math.PI * 2;
      g.tri([cx, y, cz], [cx + Math.cos(a0) * r, y, cz - Math.sin(a0) * r], [cx + Math.cos(a1) * r, y, cz - Math.sin(a1) * r], opts.cap);
    }
  }
}

/** Horizontal torus (ring) centred on (cx, cy, cz). */
export function torus(
  g: GeoBuilder,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  tube: number,
  color: number,
  opts: { segments?: number; sides?: number; glow?: number } = {},
): void {
  const n = opts.segments ?? 16;
  const m = opts.sides ?? 6;
  const point = (u: number, v: number): V3 => {
    const a = (u / n) * Math.PI * 2;
    const b = (v / m) * Math.PI * 2;
    const r = radius + Math.cos(b) * tube;
    return [cx + Math.cos(a) * r, cy + Math.sin(b) * tube, cz - Math.sin(a) * r];
  };
  for (let u = 0; u < n; u++) {
    for (let v = 0; v < m; v++) {
      const f = 0.75 + 0.25 * Math.sin(((v + 0.5) / m) * Math.PI * 2);
      g.quad(point(u, v), point(u + 1, v), point(u + 1, v + 1), point(u, v + 1), shade(color, f), opts.glow ?? 0);
    }
  }
}

/** A thin wire from a to b drawn as a crossed pair of ribbons (needs a double-sided material). */
export function wire(g: GeoBuilder, a: V3, b: V3, width: number, color: number): void {
  const w = width / 2;
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dz) || 1;
  const px = (-dz / len) * w;
  const pz = (dx / len) * w;
  g.quad([a[0], a[1] - w, a[2]], [b[0], b[1] - w, b[2]], [b[0], b[1] + w, b[2]], [a[0], a[1] + w, a[2]], color);
  g.quad([a[0] - px, a[1], a[2] - pz], [b[0] - px, b[1], b[2] - pz], [b[0] + px, b[1], b[2] + pz], [a[0] + px, a[1], a[2] + pz], color);
}

/** A sagging cable between two points, split into `parts` straight pieces. */
export function cable(g: GeoBuilder, a: V3, b: V3, sag: number, width: number, color: number, parts = 3): void {
  let prev: V3 = a;
  for (let k = 1; k <= parts; k++) {
    const t = k / parts;
    const drop = 4 * sag * t * (1 - t);
    const p: V3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - drop, a[2] + (b[2] - a[2]) * t];
    wire(g, prev, p, width, color);
    prev = p;
  }
}

/** A box between two points with a square section (struts, pipes, conveyors). */
export function beam(g: GeoBuilder, a: V3, b: V3, thick: number, color: number): void {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  const d: V3 = [dx / len, dy / len, dz / len];
  // Two vectors perpendicular to d.
  const up: V3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(cross(d, up));
  const v = norm(cross(d, u));
  const h = thick / 2;
  const corner = (p: V3, su: number, sv: number): V3 => [p[0] + (u[0] * su + v[0] * sv) * h, p[1] + (u[1] * su + v[1] * sv) * h, p[2] + (u[2] * su + v[2] * sv) * h];
  const ring = (p: V3): V3[] => [corner(p, -1, -1), corner(p, 1, -1), corner(p, 1, 1), corner(p, -1, 1)];
  const ra = ring(a);
  const rb = ring(b);
  for (let k = 0; k < 4; k++) {
    const k1 = (k + 1) % 4;
    g.quad(ra[k]!, ra[k1]!, rb[k1]!, rb[k]!, shade(color, 0.8 + 0.06 * k));
    g.quad(ra[k]!, rb[k]!, rb[k1]!, ra[k1]!, shade(color, 0.8 + 0.06 * k));
  }
}

function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Rotates a model-space offset by `rotation` quarter turns around Y (same convention as structure views). */
export function rotateOffset(x: number, z: number, rotation: number): [number, number] {
  const a = (rotation * Math.PI) / 2;
  const c = Math.round(Math.cos(a));
  const s = Math.round(Math.sin(a));
  return [x * c + z * s, -x * s + z * c];
}

/** A low-poly broadleaf or conifer tree standing at (x, y, z). `seed` varies its size and colour. */
export function tree(g: GeoBuilder, x: number, y: number, z: number, scale: number, seed: number, conifer = false): void {
  const v = ((Math.imul(seed + 1, 2654435761) >>> 0) % 1000) / 1000;
  const s = scale * (0.8 + v * 0.4);
  g.cylinder(x, y, z, 0.025 * s, 0.14 * s, NATURE.trunk, { segments: 5 });
  if (conifer) {
    const c = shade(TREES.fir.dark, 0.9 + v * 0.2);
    g.cylinder(x, y + 0.08 * s, z, 0.13 * s, 0.24 * s, c, { segments: 6, rTop: 0 });
    g.cylinder(x, y + 0.2 * s, z, 0.1 * s, 0.2 * s, shade(c, 1.1), { segments: 6, rTop: 0 });
  } else {
    const c = shade(v > 0.5 ? TREES.oak.dark : TREES.poplar.light, 0.9 + v * 0.2);
    g.cylinder(x, y + 0.11 * s, z, 0.12 * s, 0.12 * s, c, { segments: 6, rTop: 0.15 * s });
    g.cylinder(x, y + 0.23 * s, z, 0.15 * s, 0.1 * s, shade(c, 1.08), { segments: 6, rTop: 0.06 * s });
  }
}
