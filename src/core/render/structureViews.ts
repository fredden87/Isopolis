/**
 * Structure rendering. Slices register a view function per def-key prefix; it maps a
 * structure to a procedural model (a stable key plus a GeoBuilder function). core/
 * instances each distinct model once and keeps the instances in sync with the
 * structure mirror. It also draws the blinking status icons (no power / water / access).
 */
import { CanvasTexture, Group, Matrix4, Quaternion, Sprite, SpriteMaterial, Vector3 } from 'three';
import type { ClientWorld } from '../client/clientWorld';
import { S_NO_ACCESS, S_NO_POWER, S_NO_WATER, type Structure, type StructureDef } from '../grid/structures';
import { HEIGHT_STEP } from './constants';
import { GeoBuilder } from './geo';
import { REGION, type InstancePool, type InstancePools } from './instances';

export interface StructureModel {
  /** Stable key of the geometry: equal keys share one instanced mesh. Include everything the build depends on. */
  key: string;
  /** Builds the model in model space (footprint centred on the origin, ground at Y = 0). */
  build(g: GeoBuilder): void;
  /** Quarter turns around Y (0..3), e.g. to face a road. */
  rotation?: number;
  castShadow?: boolean;
}

export type StructureView = (s: Structure, def: StructureDef, world: ClientWorld) => StructureModel | null;

interface Placed {
  pool: InstancePool;
  handle: number;
  key: string;
  rotation: number;
}

const AXIS_Y = new Vector3(0, 1, 0);

function makeIcon(draw: (c: CanvasRenderingContext2D) => void): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const c = canvas.getContext('2d');
  if (!c) return null;
  c.fillStyle = 'rgba(20,24,32,0.85)';
  c.beginPath();
  c.arc(32, 32, 28, 0, Math.PI * 2);
  c.fill();
  draw(c);
  return new CanvasTexture(canvas);
}

export class StructureViews {
  readonly icons = new Group();
  private views: Array<{ prefix: string; fn: StructureView }> = [];
  private placed = new Map<number, Placed>();
  private iconSprites = new Map<number, Sprite>();
  private iconMaterials: Array<SpriteMaterial | null> = [null, null, null];
  private heights = new Map<number, number>();

  constructor(
    private readonly world: ClientWorld,
    private readonly pools: InstancePools,
  ) {
    this.icons.name = 'structure.icons';
    world.onReset(() => this.rebuildAll());
    world.onStructures((patch) => {
      for (const id of patch.del) this.removeView(id);
      for (const s of patch.add) this.upsert(s);
      for (const s of patch.chg) this.upsert(s);
    });
  }

  /** Registers a view for every def whose key starts with `prefix` (the longest prefix wins). */
  register(prefix: string, fn: StructureView): void {
    this.views.push({ prefix, fn });
    this.views.sort((a, b) => b.prefix.length - a.prefix.length);
    if (this.world.structures.size > 0) this.rebuildAll();
  }

  /** Model height (world units) of a rendered structure, for effects placed on its roof. */
  heightOf(id: number): number {
    return this.heights.get(id) ?? 0.5;
  }

  rebuildAll(): void {
    for (const id of [...this.placed.keys()]) this.removeView(id);
    for (const sprite of this.iconSprites.values()) this.icons.remove(sprite);
    this.iconSprites.clear();
    for (const s of this.world.structures.values()) this.upsert(s);
  }

  private viewFor(key: string): StructureView | null {
    for (const v of this.views) if (key.startsWith(v.prefix)) return v.fn;
    return null;
  }

  /** World Y of the ground under a structure (its lowest corner). */
  baseY(s: Structure): number {
    let min = Infinity;
    for (let cy = s.y; cy <= s.y + s.h; cy++) {
      for (let cx = s.x; cx <= s.x + s.w; cx++) min = Math.min(min, this.world.cornerH(cx, cy));
    }
    return (min === Infinity ? 0 : min) * HEIGHT_STEP;
  }

  private upsert(s: Structure): void {
    const def = this.world.defs.get(s.key);
    const view = def ? this.viewFor(s.key) : null;
    const model = def && view ? view(s, def, this.world) : null;
    const cur = this.placed.get(s.id);
    if (!model) {
      if (cur) this.removeView(s.id);
      this.updateIcon(s);
      return;
    }
    const rotation = model.rotation ?? 0;
    if (cur && cur.key === model.key && cur.rotation === rotation) {
      this.updateIcon(s);
      return;
    }
    if (cur) cur.pool.remove(cur.handle);
    let height = 0.5;
    const pool = this.pools.get(
      model.key,
      () => {
        const g = new GeoBuilder();
        model.build(g);
        return g.build();
      },
      { region: [Math.floor(s.x / REGION), Math.floor(s.y / REGION)], castShadow: model.castShadow ?? true },
    );
    const box = pool.mesh.geometry.boundingBox;
    if (box) height = box.max.y;
    this.heights.set(s.id, height);
    const m = new Matrix4().compose(
      new Vector3(s.x + s.w / 2, this.baseY(s), s.y + s.h / 2),
      new Quaternion().setFromAxisAngle(AXIS_Y, (rotation * Math.PI) / 2),
      new Vector3(1, 1, 1),
    );
    const handle = pool.add(m);
    this.placed.set(s.id, { pool, handle, key: model.key, rotation });
    this.updateIcon(s);
  }

  private removeView(id: number): void {
    const cur = this.placed.get(id);
    if (cur) {
      cur.pool.remove(cur.handle);
      this.placed.delete(id);
    }
    this.heights.delete(id);
    const sprite = this.iconSprites.get(id);
    if (sprite) {
      this.icons.remove(sprite);
      this.iconSprites.delete(id);
    }
  }

  private iconMaterial(kind: number): SpriteMaterial | null {
    let m = this.iconMaterials[kind] ?? null;
    if (m) return m;
    const tex = makeIcon((c) => {
      if (kind === 0) {
        c.fillStyle = '#ffd23f';
        c.beginPath();
        c.moveTo(36, 8);
        c.lineTo(18, 36);
        c.lineTo(30, 36);
        c.lineTo(26, 56);
        c.lineTo(46, 26);
        c.lineTo(34, 26);
        c.closePath();
        c.fill();
      } else if (kind === 1) {
        c.fillStyle = '#58b8ff';
        c.beginPath();
        c.moveTo(32, 10);
        c.bezierCurveTo(46, 30, 48, 36, 48, 42);
        c.arc(32, 42, 16, 0, Math.PI, false);
        c.bezierCurveTo(16, 36, 18, 30, 32, 10);
        c.fill();
      } else {
        c.fillStyle = '#d7dbe2';
        c.fillRect(27, 10, 10, 44);
        c.fillStyle = '#e25555';
        c.fillRect(14, 28, 36, 8);
      }
    });
    if (!tex) return null;
    m = new SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    this.iconMaterials[kind] = m;
    return m;
  }

  private updateIcon(s: Structure): void {
    const quietWater = s.level < (this.world.defs.get(s.key)?.needsWaterFromLevel ?? 0);
    const kind = s.state & S_NO_POWER ? 0 : s.state & S_NO_WATER && !quietWater ? 1 : s.state & S_NO_ACCESS ? 2 : -1;
    let sprite = this.iconSprites.get(s.id);
    if (kind < 0) {
      if (sprite) {
        this.icons.remove(sprite);
        this.iconSprites.delete(s.id);
      }
      return;
    }
    const mat = this.iconMaterial(kind);
    if (!mat) return;
    if (!sprite) {
      if (this.iconSprites.size >= 600) return;
      sprite = new Sprite(mat);
      sprite.renderOrder = 50;
      this.icons.add(sprite);
      this.iconSprites.set(s.id, sprite);
    }
    sprite.material = mat;
    sprite.position.set(s.x + s.w / 2, this.baseY(s) + this.heightOf(s.id) + 0.35, s.y + s.h / 2);
  }

  /** Keeps icons a constant size on screen and makes them blink. */
  update(time: number, pixelsPerUnit: number): void {
    if (this.iconSprites.size === 0) return;
    const scale = 20 / pixelsPerUnit;
    const visible = Math.floor(time * 2) % 2 === 0;
    this.icons.visible = visible;
    if (!visible) return;
    for (const sprite of this.iconSprites.values()) sprite.scale.set(scale, scale, 1);
  }
}
