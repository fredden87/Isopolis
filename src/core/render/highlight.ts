/** Placement feedback: hovered tile, drag previews, invalid tiles and footprint ghosts. */
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial } from 'three';
import type { ClientWorld } from '../client/clientWorld';
import { terrainDiagonal } from './chunks';
import { HEIGHT_STEP } from './constants';

export interface HighlightCell {
  /** Tile index. */
  i: number;
  /** false paints the tile red. */
  ok: boolean;
}

const OK_COLOR: [number, number, number] = [0.45, 0.85, 1.0];
const BAD_COLOR: [number, number, number] = [1.0, 0.25, 0.2];
const HOVER_COLOR: [number, number, number] = [1.0, 1.0, 1.0];

export class Highlight {
  readonly group = new Group();
  private readonly mesh: Mesh;
  private readonly ghost: Mesh;
  private cells: HighlightCell[] = [];
  private hover = -1;
  private dirty = false;
  private ghostBox: { x: number; y: number; w: number; h: number; height: number; ok: boolean } | null = null;

  constructor(private readonly world: ClientWorld) {
    const material = new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new Mesh(new BufferGeometry(), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 30;
    this.ghost = new Mesh(
      new BufferGeometry(),
      new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false, side: DoubleSide }),
    );
    this.ghost.frustumCulled = false;
    this.ghost.renderOrder = 31;
    this.group.add(this.mesh, this.ghost);
    this.group.name = 'highlight';
    world.onReset(() => this.clear());
  }

  /** Tile under the cursor (or -1). */
  setHover(i: number): void {
    if (i === this.hover) return;
    this.hover = i;
    this.dirty = true;
  }

  /** Tiles affected by the current drag / stamp. */
  setCells(cells: HighlightCell[]): void {
    this.cells = cells;
    this.dirty = true;
  }

  /** Translucent box showing a building footprint and height. Pass null to hide it. */
  setGhost(box: { x: number; y: number; w: number; h: number; height?: number; ok: boolean } | null): void {
    this.ghostBox = box ? { ...box, height: box.height ?? 0.6 } : null;
    this.dirty = true;
  }

  clear(): void {
    this.cells = [];
    this.hover = -1;
    this.ghostBox = null;
    this.dirty = true;
  }

  update(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const world = this.world;
    const size = world.size;
    const pos: number[] = [];
    const col: number[] = [];
    const lift = 0.035;
    const addTile = (i: number, c: [number, number, number]): void => {
      if (i < 0 || i >= size * size) return;
      const x = i % size;
      const y = (i / size) | 0;
      let hNW = world.cornerH(x, y);
      let hNE = world.cornerH(x + 1, y);
      let hSW = world.cornerH(x, y + 1);
      let hSE = world.cornerH(x + 1, y + 1);
      if (world.isWater(i)) {
        const wl = world.waterLevel.data[i] ?? 0;
        hNW = Math.max(hNW, wl);
        hNE = Math.max(hNE, wl);
        hSW = Math.max(hSW, wl);
        hSE = Math.max(hSE, wl);
      }
      const a = [x, hNW * HEIGHT_STEP + lift, y];
      const b = [x + 1, hNE * HEIGHT_STEP + lift, y];
      const cc = [x + 1, hSE * HEIGHT_STEP + lift, y + 1];
      const d = [x, hSW * HEIGHT_STEP + lift, y + 1];
      const tris = terrainDiagonal(hNW, hNE, hSW, hSE) ? [a, d, cc, a, cc, b] : [a, d, b, b, d, cc];
      for (const v of tris) {
        pos.push(v[0]!, v[1]!, v[2]!);
        col.push(c[0], c[1], c[2]);
      }
    };
    for (const cell of this.cells) addTile(cell.i, cell.ok ? OK_COLOR : BAD_COLOR);
    if (this.hover >= 0 && this.cells.length === 0 && !this.ghostBox) addTile(this.hover, HOVER_COLOR);
    const g = this.mesh.geometry;
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    g.setDrawRange(0, pos.length / 3);
    this.mesh.visible = pos.length > 0;

    const gb = this.ghostBox;
    this.ghost.visible = gb !== null;
    if (gb) {
      let base = 0;
      for (let cy = gb.y; cy <= gb.y + gb.h; cy++) {
        for (let cx = gb.x; cx <= gb.x + gb.w; cx++) base = Math.max(base, world.cornerH(cx, cy));
      }
      const y0 = base * HEIGHT_STEP + 0.02;
      const y1 = y0 + gb.height;
      const x0 = gb.x;
      const x1 = gb.x + gb.w;
      const z0 = gb.y;
      const z1 = gb.y + gb.h;
      const c = gb.ok ? OK_COLOR : BAD_COLOR;
      const p: number[] = [];
      const cl: number[] = [];
      const quad = (q: number[][], f: number): void => {
        for (const k of [0, 1, 2, 0, 2, 3]) {
          p.push(q[k]![0]!, q[k]![1]!, q[k]![2]!);
          cl.push(c[0] * f, c[1] * f, c[2] * f);
        }
      };
      quad([[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], 1);
      quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0.8);
      quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], 0.7);
      quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], 0.75);
      quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], 0.65);
      const gg = this.ghost.geometry;
      gg.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
      gg.setAttribute('color', new BufferAttribute(new Float32Array(cl), 3));
    }
  }
}
