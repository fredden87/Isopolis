/**
 * GeoBuilder: accumulates flat-shaded, vertex-coloured low-poly geometry. Every
 * procedural model and chunk layer in the game is built with it.
 *
 * Model space for structures: the footprint is centred on the origin in XZ, Y is up
 * and the ground is at Y = 0. One unit is one tile.
 * Colours are sRGB hex numbers. `glow` is the colour a face emits at night.
 */
import { BufferAttribute, BufferGeometry, Color } from 'three';

const colorCache = new Map<number, [number, number, number]>();
const scratch = new Color();
function linear(hex: number): [number, number, number] {
  let c = colorCache.get(hex);
  if (!c) {
    scratch.setHex(hex);
    c = [scratch.r, scratch.g, scratch.b];
    colorCache.set(hex, c);
  }
  return c;
}

/** Multiplies an sRGB hex colour by a factor (per channel, clamped). */
export function shade(hex: number, f: number): number {
  const r = Math.max(0, Math.min(255, Math.round(((hex >> 16) & 255) * f)));
  const g = Math.max(0, Math.min(255, Math.round(((hex >> 8) & 255) * f)));
  const b = Math.max(0, Math.min(255, Math.round((hex & 255) * f)));
  return (r << 16) | (g << 8) | b;
}
/** Linear blend of two sRGB hex colours. */
export function mixColor(a: number, b: number, t: number): number {
  const r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
  const g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
  const bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
  return (r << 16) | (g << 8) | bl;
}

export type V3 = readonly [number, number, number];

export interface BoxOptions {
  /** Colour of the top face (defaults to the box colour). */
  top?: number;
  /** Night emission colour of the four side faces. */
  glow?: number;
  /** Skip the bottom face (default true: boxes sit on something). */
  bottom?: boolean;
}

export class GeoBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private glo: number[] = [];
  private anyGlow = false;

  get vertexCount(): number {
    return this.pos.length / 3;
  }
  get isEmpty(): boolean {
    return this.pos.length === 0;
  }

  /** Adds a triangle (counter-clockwise when seen from outside). */
  tri(a: V3, b: V3, c: V3, color: number, glow = 0): this {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const [r, g, bl] = linear(color);
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(r, g, bl, r, g, bl, r, g, bl);
    if (glow) {
      const [gr, gg, gb] = linear(glow);
      this.glo.push(gr, gg, gb, gr, gg, gb, gr, gg, gb);
      this.anyGlow = true;
    } else {
      this.glo.push(0, 0, 0, 0, 0, 0, 0, 0, 0);
    }
    return this;
  }

  /** Adds a quad a-b-c-d (counter-clockwise when seen from outside). */
  quad(a: V3, b: V3, c: V3, d: V3, color: number, glow = 0): this {
    this.tri(a, b, c, color, glow);
    this.tri(a, c, d, color, glow);
    return this;
  }

  /** Axis-aligned box from its minimum corner. w along X, h up, d along Z. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, opts: BoxOptions = {}): this {
    const x1 = x + w;
    const y1 = y + h;
    const z1 = z + d;
    const glow = opts.glow ?? 0;
    const side = color;
    // +X, -X, +Z, -Z, top, bottom
    this.quad([x1, y, z1], [x1, y, z], [x1, y1, z], [x1, y1, z1], shade(side, 0.92), glow);
    this.quad([x, y, z], [x, y, z1], [x, y1, z1], [x, y1, z], shade(side, 0.8), glow);
    this.quad([x, y, z1], [x1, y, z1], [x1, y1, z1], [x, y1, z1], side, glow);
    this.quad([x1, y, z], [x, y, z], [x, y1, z], [x1, y1, z], shade(side, 0.86), glow);
    this.quad([x, y1, z1], [x1, y1, z1], [x1, y1, z], [x, y1, z], opts.top ?? shade(color, 1.08));
    if (opts.bottom) this.quad([x, y, z], [x1, y, z], [x1, y, z1], [x, y, z1], shade(color, 0.6));
    return this;
  }

  /** Box centred on (cx, cz) standing on y. */
  boxC(cx: number, y: number, cz: number, w: number, h: number, d: number, color: number, opts: BoxOptions = {}): this {
    return this.box(cx - w / 2, y, cz - d / 2, w, h, d, color, opts);
  }

  /** Gable (pitched) roof over a w x d rectangle centred on (cx, cz); ridge along `axis`. */
  gable(cx: number, y: number, cz: number, w: number, h: number, d: number, color: number, axis: 'x' | 'z' = 'x'): this {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    const yt = y + h;
    if (axis === 'x') {
      this.quad([x0, y, z1], [x1, y, z1], [x1, yt, cz], [x0, yt, cz], color);
      this.quad([x1, y, z0], [x0, y, z0], [x0, yt, cz], [x1, yt, cz], shade(color, 0.85));
      this.tri([x1, y, z1], [x1, y, z0], [x1, yt, cz], shade(color, 0.75));
      this.tri([x0, y, z0], [x0, y, z1], [x0, yt, cz], shade(color, 0.7));
    } else {
      this.quad([x1, y, z1], [x1, y, z0], [cx, yt, z0], [cx, yt, z1], color);
      this.quad([x0, y, z0], [x0, y, z1], [cx, yt, z1], [cx, yt, z0], shade(color, 0.85));
      this.tri([x0, y, z1], [x1, y, z1], [cx, yt, z1], shade(color, 0.75));
      this.tri([x1, y, z0], [x0, y, z0], [cx, yt, z0], shade(color, 0.7));
    }
    return this;
  }

  /** Four-sided pyramid (hip roof / spire) over a w x d rectangle centred on (cx, cz). */
  pyramid(cx: number, y: number, cz: number, w: number, h: number, d: number, color: number): this {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    const top: V3 = [cx, y + h, cz];
    this.tri([x0, y, z1], [x1, y, z1], top, color);
    this.tri([x1, y, z1], [x1, y, z0], top, shade(color, 0.9));
    this.tri([x1, y, z0], [x0, y, z0], top, shade(color, 0.8));
    this.tri([x0, y, z0], [x0, y, z1], top, shade(color, 0.72));
    return this;
  }

  /** Vertical cylinder / cone / frustum centred on (cx, cz). rTop = 0 makes a cone. */
  cylinder(
    cx: number,
    y: number,
    cz: number,
    r: number,
    h: number,
    color: number,
    opts: { segments?: number; rTop?: number; glow?: number; cap?: number } = {},
  ): this {
    const n = opts.segments ?? 8;
    const rt = opts.rTop ?? r;
    const y1 = y + h;
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2;
      const a1 = ((k + 1) / n) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const f = 0.78 + 0.22 * Math.cos(a0 - 0.6);
      const col = shade(color, f);
      const b0: V3 = [cx + c0 * r, y, cz - s0 * r];
      const b1: V3 = [cx + c1 * r, y, cz - s1 * r];
      if (rt > 0) {
        const t0: V3 = [cx + c0 * rt, y1, cz - s0 * rt];
        const t1: V3 = [cx + c1 * rt, y1, cz - s1 * rt];
        this.quad(b0, b1, t1, t0, col, opts.glow ?? 0);
        this.tri([cx, y1, cz], t0, t1, opts.cap ?? shade(color, 1.08));
      } else {
        this.tri(b0, b1, [cx, y1, cz], col, opts.glow ?? 0);
      }
    }
    return this;
  }

  /**
   * Rows of windows on the four sides of a box (same arguments as box()). Each window
   * is a small quad just outside the wall: `color` by day, `glow` by night. `lit` in
   * 0..1 is the share of windows that light up (chosen by a stable hash of `seed`).
   */
  windows(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    opts: { color?: number; glow?: number; cols?: number; rows?: number; lit?: number; seed?: number; inset?: number } = {},
  ): this {
    const rows = Math.max(1, opts.rows ?? Math.round(h / 0.16));
    const colsX = Math.max(1, opts.cols ?? Math.round(w / 0.16));
    const colsZ = Math.max(1, opts.cols ?? Math.round(d / 0.16));
    const color = opts.color ?? 0x27384d;
    const glow = opts.glow ?? 0xffd98a;
    const lit = opts.lit ?? 0.55;
    const seed = opts.seed ?? 1;
    const e = 0.004;
    const rh = h / rows;
    const wy = rh * 0.5;
    let n = 0;
    const isLit = (): number => {
      n++;
      const hsh = Math.imul(n * 2654435761 + seed * 40503, 2246822519) >>> 0;
      return hsh / 4294967296 < lit ? glow : 0;
    };
    for (let r = 0; r < rows; r++) {
      const y0 = y + r * rh + rh * 0.28;
      const y1 = y0 + wy;
      const cwx = w / colsX;
      for (let c = 0; c < colsX; c++) {
        const a = x + c * cwx + cwx * 0.22;
        const b = a + cwx * 0.56;
        this.quad([a, y0, z + d + e], [b, y0, z + d + e], [b, y1, z + d + e], [a, y1, z + d + e], color, isLit());
        this.quad([b, y0, z - e], [a, y0, z - e], [a, y1, z - e], [b, y1, z - e], shade(color, 0.85), isLit());
      }
      const cwz = d / colsZ;
      for (let c = 0; c < colsZ; c++) {
        const a = z + c * cwz + cwz * 0.22;
        const b = a + cwz * 0.56;
        this.quad([x + w + e, y0, b], [x + w + e, y0, a], [x + w + e, y1, a], [x + w + e, y1, b], shade(color, 0.92), isLit());
        this.quad([x - e, y0, a], [x - e, y0, b], [x - e, y1, b], [x - e, y1, a], shade(color, 0.8), isLit());
      }
    }
    return this;
  }

  /** Construction scaffolding around a w x d footprint up to height h (thin posts and rails). */
  scaffold(w: number, h: number, d: number, color = 0xc9a25a): this {
    const t = 0.03;
    const x0 = -w / 2 + 0.04;
    const x1 = w / 2 - 0.04;
    const z0 = -d / 2 + 0.04;
    const z1 = d / 2 - 0.04;
    const postsX = Math.max(2, Math.round(w * 3));
    const postsZ = Math.max(2, Math.round(d * 3));
    for (let k = 0; k <= postsX; k++) {
      const x = x0 + ((x1 - x0) * k) / postsX;
      this.box(x - t / 2, 0, z0 - t / 2, t, h, t, color);
      this.box(x - t / 2, 0, z1 - t / 2, t, h, t, color);
    }
    for (let k = 1; k < postsZ; k++) {
      const z = z0 + ((z1 - z0) * k) / postsZ;
      this.box(x0 - t / 2, 0, z - t / 2, t, h, t, color);
      this.box(x1 - t / 2, 0, z - t / 2, t, h, t, color);
    }
    const levels = Math.max(1, Math.round(h / 0.22));
    for (let l = 1; l <= levels; l++) {
      const y = (h * l) / levels - t;
      this.box(x0, y, z0 - t / 2, x1 - x0, t, t, shade(color, 0.9));
      this.box(x0, y, z1 - t / 2, x1 - x0, t, t, shade(color, 0.9));
      this.box(x0 - t / 2, y, z0, t, t, z1 - z0, shade(color, 0.9));
      this.box(x1 - t / 2, y, z0, t, t, z1 - z0, shade(color, 0.9));
    }
    return this;
  }

  /** Appends another builder, optionally translated. */
  append(other: GeoBuilder, dx = 0, dy = 0, dz = 0): this {
    for (let i = 0; i < other.pos.length; i += 3) {
      this.pos.push(other.pos[i]! + dx, other.pos[i + 1]! + dy, other.pos[i + 2]! + dz);
    }
    for (const v of other.nor) this.nor.push(v);
    for (const v of other.col) this.col.push(v);
    for (const v of other.glo) this.glo.push(v);
    this.anyGlow = this.anyGlow || other.anyGlow;
    return this;
  }

  /** Highest Y of the geometry so far (for placing roof details, icons, smoke). */
  get maxY(): number {
    let m = 0;
    for (let i = 1; i < this.pos.length; i += 3) if (this.pos[i]! > m) m = this.pos[i]!;
    return m;
  }

  /** Builds the BufferGeometry (attributes: position, normal, color, glow). */
  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('glow', new BufferAttribute(new Float32Array(this.glo), 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
