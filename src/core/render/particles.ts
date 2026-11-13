/**
 * Lightweight CPU particle system for smoke, fire, sparks, dust and spray. One
 * Points object, fixed capacity, additive or alpha blended per kind via colour.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, NormalBlending, Points, ShaderMaterial, Group } from 'three';

export type ParticleKind = 'smoke' | 'darkSmoke' | 'fire' | 'spark' | 'dust' | 'spray' | 'steam';

interface KindSpec {
  additive: boolean;
  color: [number, number, number];
  color2: [number, number, number];
  life: [number, number];
  size: [number, number];
  rise: number;
  spread: number;
  gravity: number;
  alpha: number;
}

const KINDS: Record<ParticleKind, KindSpec> = {
  smoke: { additive: false, color: [0.62, 0.62, 0.64], color2: [0.8, 0.8, 0.82], life: [2.2, 3.6], size: [0.25, 0.9], rise: 0.55, spread: 0.12, gravity: 0, alpha: 0.5 },
  darkSmoke: { additive: false, color: [0.16, 0.15, 0.15], color2: [0.42, 0.4, 0.4], life: [2.4, 4.2], size: [0.3, 1.1], rise: 0.7, spread: 0.16, gravity: 0, alpha: 0.6 },
  steam: { additive: false, color: [0.95, 0.96, 0.98], color2: [1, 1, 1], life: [1.6, 2.8], size: [0.3, 1.0], rise: 0.5, spread: 0.1, gravity: 0, alpha: 0.4 },
  fire: { additive: true, color: [1.0, 0.55, 0.12], color2: [0.9, 0.12, 0.02], life: [0.5, 1.1], size: [0.35, 0.1], rise: 0.9, spread: 0.2, gravity: 0, alpha: 0.9 },
  spark: { additive: true, color: [1.0, 0.85, 0.4], color2: [1.0, 0.3, 0.05], life: [0.4, 0.9], size: [0.1, 0.03], rise: 1.6, spread: 1.4, gravity: -3.5, alpha: 1 },
  dust: { additive: false, color: [0.6, 0.52, 0.4], color2: [0.7, 0.64, 0.54], life: [1.0, 2.0], size: [0.3, 1.0], rise: 0.25, spread: 0.5, gravity: 0, alpha: 0.5 },
  spray: { additive: false, color: [0.75, 0.88, 1.0], color2: [0.9, 0.96, 1.0], life: [0.5, 1.0], size: [0.12, 0.3], rise: 1.2, spread: 0.5, gravity: -3.0, alpha: 0.7 },
};

export interface Emitter {
  x: number;
  y: number;
  z: number;
  kind: ParticleKind;
  /** Particles per second. */
  rate: number;
  /** Random horizontal jitter of the spawn point. */
  radius?: number;
  acc?: number;
}

export class Particles {
  readonly group = new Group();
  private readonly capacity: number;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private vel: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private kind: Uint8Array;
  private s0: Float32Array;
  private s1: Float32Array;
  private cursor = 0;
  private alive = 0;
  private emitters = new Set<Emitter>();
  private readonly normal: Points;
  private readonly additive: Points;
  private readonly kinds = Object.keys(KINDS) as ParticleKind[];
  private wind = 0.15;

  constructor(capacity = 3000) {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 4);
    this.size = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.kind = new Uint8Array(capacity);
    this.s0 = new Float32Array(capacity);
    this.s1 = new Float32Array(capacity);
    // Two draw passes share the buffers: alpha-blended kinds and additive kinds
    // (the fragment shader discards particles of the other pass via the `mode` flag in alpha).
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.pos, 3));
    geometry.setAttribute('pcolor', new BufferAttribute(this.col, 4));
    geometry.setAttribute('psize', new BufferAttribute(this.size, 1));
    const make = (additive: boolean): Points => {
      const material = new ShaderMaterial({
        uniforms: { uScale: { value: 28 }, uAdditive: { value: additive ? 1 : 0 } },
        vertexShader: `
          attribute vec4 pcolor; attribute float psize;
          uniform float uScale; uniform float uAdditive;
          varying vec4 vColor;
          void main() {
            // Sign of alpha encodes the pass: additive particles store a negative alpha.
            float isAdd = pcolor.a < 0.0 ? 1.0 : 0.0;
            vColor = vec4(pcolor.rgb, abs(pcolor.a));
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = (isAdd == uAdditive && abs(pcolor.a) > 0.001) ? psize * uScale : 0.0;
          }`,
        fragmentShader: `
          varying vec4 vColor;
          void main() {
            vec2 d = gl_PointCoord - 0.5;
            float r = dot(d, d) * 4.0;
            if (r > 1.0) discard;
            gl_FragColor = vec4(vColor.rgb, vColor.a * (1.0 - r));
          }`,
        transparent: true,
        depthWrite: false,
        blending: additive ? AdditiveBlending : NormalBlending,
      });
      const points = new Points(geometry, material);
      points.frustumCulled = false;
      points.renderOrder = additive ? 41 : 40;
      return points;
    };
    this.normal = make(false);
    this.additive = make(true);
    this.group.add(this.normal, this.additive);
    this.group.name = 'particles';
  }

  /** Adds a continuous emitter; keep the returned object to move or remove it. */
  addEmitter(e: Emitter): Emitter {
    e.acc = 0;
    this.emitters.add(e);
    return e;
  }
  removeEmitter(e: Emitter): void {
    this.emitters.delete(e);
  }
  clearEmitters(): void {
    this.emitters.clear();
  }
  get emitterCount(): number {
    return this.emitters.size;
  }

  /** Spawns `count` particles at once. */
  burst(kind: ParticleKind, x: number, y: number, z: number, count: number, radius = 0.2): void {
    for (let k = 0; k < count; k++) this.spawn(kind, x, y, z, radius);
  }

  private spawn(kind: ParticleKind, x: number, y: number, z: number, radius: number): void {
    const spec = KINDS[kind];
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * radius;
    this.pos[i * 3] = x + Math.cos(a) * r;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z + Math.sin(a) * r;
    const va = Math.random() * Math.PI * 2;
    const vs = Math.random() * spec.spread;
    this.vel[i * 3] = Math.cos(va) * vs;
    this.vel[i * 3 + 1] = spec.rise * (0.7 + Math.random() * 0.6);
    this.vel[i * 3 + 2] = Math.sin(va) * vs;
    this.age[i] = 0;
    this.life[i] = spec.life[0] + Math.random() * (spec.life[1] - spec.life[0]);
    this.kind[i] = this.kinds.indexOf(kind);
    this.s0[i] = spec.size[0] * (0.8 + Math.random() * 0.4);
    this.s1[i] = spec.size[1] * (0.8 + Math.random() * 0.4);
  }

  /** `pixelsPerUnit` keeps particle sizes consistent across zoom levels. */
  update(dt: number, pixelsPerUnit: number): void {
    for (const e of this.emitters) {
      e.acc = (e.acc ?? 0) + e.rate * dt;
      while (e.acc >= 1) {
        e.acc -= 1;
        this.spawn(e.kind, e.x, e.y, e.z, e.radius ?? 0.1);
      }
    }
    let alive = 0;
    const { pos, vel, age, life, col, size } = this;
    for (let i = 0; i < this.capacity; i++) {
      const l = life[i]!;
      if (l <= 0) continue;
      const a = age[i]! + dt;
      if (a >= l) {
        life[i] = 0;
        col[i * 4 + 3] = 0;
        size[i] = 0;
        continue;
      }
      age[i] = a;
      alive++;
      const spec = KINDS[this.kinds[this.kind[i]!]!];
      vel[i * 3 + 1] = vel[i * 3 + 1]! + spec.gravity * dt;
      pos[i * 3] = pos[i * 3]! + (vel[i * 3]! + (spec.additive ? 0 : this.wind)) * dt;
      pos[i * 3 + 1] = pos[i * 3 + 1]! + vel[i * 3 + 1]! * dt;
      pos[i * 3 + 2] = pos[i * 3 + 2]! + vel[i * 3 + 2]! * dt;
      const t = a / l;
      col[i * 4] = spec.color[0] + (spec.color2[0] - spec.color[0]) * t;
      col[i * 4 + 1] = spec.color[1] + (spec.color2[1] - spec.color[1]) * t;
      col[i * 4 + 2] = spec.color[2] + (spec.color2[2] - spec.color[2]) * t;
      const fade = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      col[i * 4 + 3] = spec.alpha * fade * (spec.additive ? -1 : 1);
      size[i] = this.s0[i]! + (this.s1[i]! - this.s0[i]!) * t;
    }
    this.alive = alive;
    const visible = alive > 0;
    this.group.visible = visible;
    if (!visible) return;
    const g = this.normal.geometry;
    (g.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('pcolor') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('psize') as BufferAttribute).needsUpdate = true;
    (this.normal.material as ShaderMaterial).uniforms['uScale']!.value = pixelsPerUnit;
    (this.additive.material as ShaderMaterial).uniforms['uScale']!.value = pixelsPerUnit;
  }

  get aliveCount(): number {
    return this.alive;
  }
}
