/** Underground pipes with joints, drawn in the underground view. SPEC 10. */
import type { ClientCore } from '@core/client';
import { WATERWORKS, type ChunkContext, type V3 } from '@core/render';
import type { BufferGeometry } from 'three';
import { WATER_LAYERS } from '../contracts';
import { beam } from './shapes';

const DEPTH = 0.32;
const WET = WATERWORKS.pipes.wet;
const DRY = WATERWORKS.pipes.dry;
const JOINT_WET = WATERWORKS.pipes.jointWet;
const JOINT_DRY = WATERWORKS.pipes.jointDry;

function buildPipes(ctx: ChunkContext): BufferGeometry | null {
  const w = ctx.world;
  if (!w.hasLayer(WATER_LAYERS.pipes)) return null;
  const pipes = w.layer<Uint8Array>(WATER_LAYERS.pipes).data;
  const watered = w.hasLayer(WATER_LAYERS.watered) ? w.layer<Uint8Array>(WATER_LAYERS.watered).data : null;
  const sd = w.structure.data;
  const g = ctx.geo();
  const at = (x: number, y: number): V3 => [x + 0.5, ctx.tileY(x, y) - DEPTH, y + 0.5];
  const linked = (x: number, y: number): 'pipe' | 'structure' | null => {
    if (!w.inBounds(x, y)) return null;
    const j = w.idx(x, y);
    if (pipes[j] === 1) return 'pipe';
    return sd[j] !== 0 ? 'structure' : null;
  };
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = w.idx(x, y);
      if (pipes[i] !== 1) continue;
      const wet = watered ? watered[i] === 1 : false;
      const color = wet ? WET : DRY;
      const c = at(x, y);
      let links = 0;
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ] as const) {
        const kind = linked(x + dx, y + dy);
        if (!kind) continue;
        links++;
        if (kind === 'pipe') {
          // Each pipe span is drawn once, from the west / north tile.
          if (dx > 0 || dy > 0) beam(g, c, at(x + dx, y + dy), 0.1, color);
        } else {
          // Riser up into the structure above.
          const edge: V3 = [c[0] + dx * 0.5, c[1], c[2] + dy * 0.5];
          beam(g, c, edge, 0.1, color);
          g.boxC(edge[0], edge[1] - 0.04, edge[2], 0.16, DEPTH - 0.02, 0.16, wet ? JOINT_WET : JOINT_DRY);
        }
      }
      // Joint collar (bigger at junctions).
      const s = links > 2 ? 0.2 : 0.15;
      g.boxC(c[0], c[1] - s / 2, c[2], s, s, s, wet ? JOINT_WET : JOINT_DRY, { glow: wet ? WATERWORKS.pipes.jointGlow : 0 });
    }
  }
  return g.isEmpty ? null : g.build();
}

export function registerPipeLayer(client: ClientCore): void {
  client.render.chunks.register({
    id: 'water.pipes',
    pass: 'underground',
    deps: [WATER_LAYERS.pipes, WATER_LAYERS.watered, 'heights'],
    structures: true,
    material: client.render.makeMaterial({ underground: true }),
    build: buildPipes,
  });
}
