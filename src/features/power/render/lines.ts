/** Chunk layer of pylons and sagging wires that follow the terrain. SPEC 9.1. */
import type { ClientCore } from '@core/client';
import { HEIGHT_STEP, POWER, type ChunkContext, type V3 } from '@core/render';
import type { BufferGeometry } from 'three';
import { isNetworkKind } from '../config';
import { POWER_LAYERS, SURFACE_POWER_LINE } from '../contracts';
import { cable } from './shapes';

const PYLON_H = 0.78;
const ARM = 0.17;
const PYLON = POWER.line.pylon;
const ARM_COLOR = POWER.line.arm;
const WIRE = POWER.line.wire;
const PIER = POWER.line.pier;

function groundY(ctx: ChunkContext, x: number, y: number): number {
  const w = ctx.world;
  const i = w.idx(x, y);
  let gy = ctx.tileY(x, y);
  if (w.isWater(i)) gy = Math.max(gy, (w.waterLevel.data[i] ?? 0) * HEIGHT_STEP);
  return gy;
}

function hasLine(ctx: ChunkContext, lines: Uint8Array, x: number, y: number): boolean {
  const w = ctx.world;
  return w.inBounds(x, y) && lines[w.idx(x, y)] === 1;
}

function buildLines(ctx: ChunkContext): BufferGeometry | null {
  const w = ctx.world;
  if (!w.hasLayer(POWER_LAYERS.lines)) return null;
  const lines = w.layer<Uint8Array>(POWER_LAYERS.lines).data;
  const surface = w.surface.data;
  const g = ctx.geo();
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = w.idx(x, y);
      if (lines[i] !== 1) continue;
      const kind = surface[i] ?? 0;
      const gy = groundY(ctx, x, y);
      const top = gy + PYLON_H;
      const ew = hasLine(ctx, lines, x - 1, y) || hasLine(ctx, lines, x + 1, y);
      const ns = hasLine(ctx, lines, x, y - 1) || hasLine(ctx, lines, x, y + 1);
      const cx = x + 0.5;
      const cz = y + 0.5;
      if (kind === SURFACE_POWER_LINE || !isNetworkKind(kind)) {
        if (w.isWater(i)) {
          const bed = ctx.tileY(x, y);
          g.cylinder(cx, bed, cz, 0.12, gy - bed + 0.08, PIER, { segments: 6 });
        }
        // Lattice-style tapered mast with a cross-arm across the line direction.
        g.cylinder(cx, gy, cz, 0.085, PYLON_H, PYLON, { segments: 4, rTop: 0.028 });
        g.cylinder(cx, gy + PYLON_H * 0.45, cz, 0.06, 0.03, ARM_COLOR, { segments: 4 });
        const armX = ns && !ew;
        const both = ns && ew;
        if (armX || both) g.boxC(cx, top - 0.06, cz, ARM * 2 + 0.06, 0.035, 0.04, ARM_COLOR);
        if (!armX || both) g.boxC(cx, top - 0.06, cz, 0.04, 0.035, ARM * 2 + 0.06, ARM_COLOR);
        for (const s of [-1, 1]) {
          if (armX || both) g.boxC(cx + s * ARM, top - 0.13, cz, 0.025, 0.07, 0.025, POWER.line.insulator);
          if (!armX || both) g.boxC(cx, top - 0.13, cz + s * ARM, 0.025, 0.07, 0.025, POWER.line.insulator);
        }
      }
      // Wires to the east and south neighbours (each span drawn once).
      const attach = top - 0.15;
      if (hasLine(ctx, lines, x + 1, y)) {
        const ny = groundY(ctx, x + 1, y) + PYLON_H - 0.15;
        for (const s of [-1, 1]) {
          const a: V3 = [cx, attach, cz + s * ARM];
          const b: V3 = [cx + 1, ny, cz + s * ARM];
          cable(g, a, b, 0.07, 0.022, WIRE);
        }
      }
      if (hasLine(ctx, lines, x, y + 1)) {
        const ny = groundY(ctx, x, y + 1) + PYLON_H - 0.15;
        for (const s of [-1, 1]) {
          const a: V3 = [cx + s * ARM, attach, cz];
          const b: V3 = [cx + s * ARM, ny, cz + 1];
          cable(g, a, b, 0.07, 0.022, WIRE);
        }
      }
    }
  }
  return g.isEmpty ? null : g.build();
}

export function registerLineLayer(client: ClientCore): void {
  const material = client.render.makeMaterial({ doubleSide: true });
  client.render.chunks.register({
    id: 'power.lines',
    pass: 'surface',
    deps: [POWER_LAYERS.lines, 'heights', 'surface', 'water', 'waterLevel'],
    castShadow: true,
    material,
    build: buildLines,
  });
}
