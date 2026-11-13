/**
 * Data overlays (heatmaps). Slices register an overlay with a colour function per
 * tile; core/ paints it into a one-texel-per-tile texture that the city material
 * blends over the terrain and buildings. One overlay is active at a time.
 */
import { DataTexture, NearestFilter, RGBAFormat, UnsignedByteType } from 'three';
import type { ClientWorld } from '../client/clientWorld';
import type { SharedUniforms } from './materials';

export interface LegendEntry {
  label: string;
  /** CSS colour. */
  color: string;
}

export interface OverlayDef {
  /** Unique id: `power`, `water`, `traffic`, `pollution`, `crime`, `landValue`, `density`, `police`, `fire`, `education`, `health`. */
  id: string;
  label: string;
  /** Position in the overlay list. */
  order?: number;
  /** Synced layers whose changes repaint the overlay. */
  deps: string[];
  /** Repaint when structures change. */
  structures?: boolean;
  /**
   * Colour of tile i as 0xRRGGBBAA (alpha = tint strength; 0 leaves the tile grey).
   * Called for every tile on each repaint: keep it cheap.
   */
  color(i: number, world: ClientWorld): number;
  legend: LegendEntry[];
}

/** Maps t in 0..1 onto a list of 0xRRGGBB stops and returns 0xRRGGBBAA with the given alpha. */
export function ramp(stops: readonly number[], t: number, alpha = 0xd0): number {
  const n = stops.length - 1;
  const c = Math.max(0, Math.min(1, t)) * n;
  const k = Math.min(n - 1, Math.floor(c));
  const f = c - k;
  const a = stops[k] ?? 0;
  const b = stops[k + 1] ?? a;
  const r = Math.round(((a >> 16) & 255) * (1 - f) + ((b >> 16) & 255) * f);
  const g = Math.round(((a >> 8) & 255) * (1 - f) + ((b >> 8) & 255) * f);
  const bl = Math.round((a & 255) * (1 - f) + (b & 255) * f);
  return ((r << 24) | (g << 16) | (bl << 8) | alpha) >>> 0;
}

/** Ready-made colour ramps (low to high). */
export const RAMPS = {
  heat: [0x2b6cb0, 0x38a169, 0xecc94b, 0xdd6b20, 0xc53030],
  good: [0xc53030, 0xdd6b20, 0xecc94b, 0x68d391, 0x2f855a],
  blue: [0xe6f1ff, 0x90cdf4, 0x4299e1, 0x2b6cb0, 0x1a365d],
  smog: [0xf0e6c8, 0xc9a66b, 0x9c6b3a, 0x6b4226, 0x3b2314],
  purple: [0xf3e8ff, 0xd6bcfa, 0x9f7aea, 0x6b46c1, 0x44337a],
} as const;

export class OverlayManager {
  private defs: OverlayDef[] = [];
  private activeId: string | null = null;
  private texture: DataTexture | null = null;
  private pixels: Uint8Array<ArrayBuffer> = new Uint8Array(4);
  private dirty = false;
  private lastPaint = 0;
  private listeners: Array<(def: OverlayDef | null) => void> = [];
  private mixTarget = 0;

  constructor(
    private readonly world: ClientWorld,
    private readonly uniforms: SharedUniforms,
  ) {
    world.onReset(() => this.resize());
    world.onLayer((id) => {
      const def = this.active;
      if (def && def.deps.includes(id)) this.dirty = true;
    });
    world.onStructures(() => {
      if (this.active?.structures) this.dirty = true;
    });
  }

  register(def: OverlayDef): void {
    if (this.defs.some((d) => d.id === def.id)) throw new Error(`Overlay ${def.id} is already registered`);
    this.defs.push(def);
    this.defs.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    for (const fn of this.listeners) fn(this.active);
  }

  list(): readonly OverlayDef[] {
    return this.defs;
  }
  get active(): OverlayDef | null {
    return this.defs.find((d) => d.id === this.activeId) ?? null;
  }

  /** Activates an overlay by id, or turns overlays off with null. */
  set(id: string | null): void {
    const next = id && this.defs.some((d) => d.id === id) ? id : null;
    if (next === this.activeId) return;
    this.activeId = next;
    this.mixTarget = next ? 1 : 0;
    this.dirty = true;
    this.lastPaint = 0;
    for (const fn of this.listeners) fn(this.active);
  }
  toggle(id: string): void {
    this.set(this.activeId === id ? null : id);
  }

  /** Subscribes to activation changes (the UI shows the legend). */
  onChange(fn: (def: OverlayDef | null) => void): void {
    this.listeners.push(fn);
  }

  /** Forces a repaint on the next frame (when the data comes from a read model, not a layer). */
  invalidate(): void {
    this.dirty = true;
  }

  private resize(): void {
    const size = this.world.size;
    this.texture?.dispose();
    this.pixels = new Uint8Array(size * size * 4);
    const tex = new DataTexture(this.pixels, size, size, RGBAFormat, UnsignedByteType);
    tex.magFilter = NearestFilter;
    tex.minFilter = NearestFilter;
    tex.needsUpdate = true;
    this.texture = tex;
    this.uniforms.uOverlay.value = tex;
    this.uniforms.uWorldSize.value = size;
    this.dirty = true;
  }

  /** Repaints the texture if needed (at most ~4 times a second) and animates the blend. */
  update(dt: number, now: number): void {
    const u = this.uniforms.uOverlayMix;
    if (u.value !== this.mixTarget) {
      const step = dt * 6;
      u.value = this.mixTarget > u.value ? Math.min(this.mixTarget, u.value + step) : Math.max(this.mixTarget, u.value - step);
    }
    const def = this.active;
    if (!def || !this.dirty || !this.texture) return;
    if (now - this.lastPaint < 250) return;
    this.lastPaint = now;
    this.dirty = false;
    const world = this.world;
    const px = this.pixels;
    const n = world.tileCount;
    for (let i = 0; i < n; i++) {
      const c = def.color(i, world);
      const o = i * 4;
      px[o] = c >>> 24;
      px[o + 1] = (c >>> 16) & 255;
      px[o + 2] = (c >>> 8) & 255;
      px[o + 3] = c & 255;
    }
    this.texture.needsUpdate = true;
  }
}
