/** Pulsing frame around the inspected tile or building, drawn on top of the scene. */
import type { ClientCore } from '@core/client';
import { CHUNK_GEO, GeoBuilder, HEIGHT_STEP, MARKERS } from '@core/render';
import { BufferGeometry, Mesh, MeshBasicMaterial } from 'three';

export interface InspectMarker {
  /** Frames the tile i (or the building standing on it). */
  show(i: number): void;
  hide(): void;
}

export function createMarker(client: ClientCore): InspectMarker {
  const { render, world } = client;
  const material = new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false });
  const mesh = new Mesh(new BufferGeometry(), material);
  mesh.renderOrder = 60;
  mesh.visible = false;
  mesh.frustumCulled = false;
  render.effectsGroup.add(mesh);
  let current = -1;

  const rebuild = (): void => {
    if (current < 0 || current >= world.tileCount) {
      mesh.visible = false;
      return;
    }
    const s = world.structureAt(current);
    const x0 = s ? s.x : world.xOf(current);
    const y0 = s ? s.y : world.yOf(current);
    const w = s ? s.w : 1;
    const d = s ? s.h : 1;
    // World coordinates: no ground plane at Y = 0 and no outline surfaces.
    const g = new GeoBuilder(CHUNK_GEO);
    const t = 0.06;
    const lift = 0.05;
    const yAt = (cx: number, cy: number): number => world.cornerH(cx, cy) * HEIGHT_STEP + lift;
    const color = MARKERS.query;
    // One edge segment per tile side so the frame follows the slopes.
    for (let k = 0; k < w; k++) {
      for (const cy of [y0, y0 + d]) {
        const a = yAt(x0 + k, cy);
        const b = yAt(x0 + k + 1, cy);
        g.box(x0 + k, Math.min(a, b), cy - t / 2, 1, Math.abs(a - b) + t, t, color, { bottom: true });
      }
    }
    for (let k = 0; k < d; k++) {
      for (const cx of [x0, x0 + w]) {
        const a = yAt(cx, y0 + k);
        const b = yAt(cx, y0 + k + 1);
        g.box(cx - t / 2, Math.min(a, b), y0 + k, t, Math.abs(a - b) + t, 1, color, { bottom: true });
      }
    }
    // Corner posts.
    const post = s ? Math.min(1.6, 0.4 + Math.max(w, d) * 0.25) : 0.4;
    for (const [cx, cy] of [
      [x0, y0],
      [x0 + w, y0],
      [x0, y0 + d],
      [x0 + w, y0 + d],
    ] as const) {
      g.box(cx - t / 2, yAt(cx, cy), cy - t / 2, t, post, t, color, { bottom: true });
    }
    mesh.geometry.dispose();
    mesh.geometry = g.build();
    mesh.visible = true;
  };

  world.onReset(() => {
    current = -1;
    mesh.visible = false;
  });
  world.onStructures(() => {
    if (current >= 0) rebuild();
  });
  render.onFrame((_dt, time) => {
    if (mesh.visible) material.opacity = 0.55 + 0.4 * (0.5 + 0.5 * Math.sin(time * 4));
  });

  return {
    show: (i) => {
      current = i;
      rebuild();
    },
    hide: () => {
      current = -1;
      mesh.visible = false;
    },
  };
}
