import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ClientWorld } from '../client/clientWorld';
import { IsoCamera } from './camera';
import { makeContext, terrainDiagonal } from './chunks';
import { HEIGHT_STEP } from './constants';
import { GeoBuilder, mixColor, shade } from './geo';
import { ramp, RAMPS } from './overlays';
import { pickTile } from './picking';

function world(size = 32): ClientWorld {
  const w = new ClientWorld();
  w.reset(size, 2);
  w.heights.data.fill(4);
  return w;
}

describe('GeoBuilder', () => {
  it('builds flat shaded geometry with colour and glow attributes', () => {
    const g = new GeoBuilder();
    // A plain box: no rim or contact band rows (geo.test.ts covers those).
    g.box(0, 0, 0, 1, 2, 1, 0x808080, { glow: 0xffcc66, rim: false, ao: 0 });
    const geo = g.build();
    expect(geo.getAttribute('position').count).toBe(5 * 6);
    expect(geo.getAttribute('normal').count).toBe(30);
    expect(geo.getAttribute('color').count).toBe(30);
    expect(geo.getAttribute('glow').count).toBe(30);
    expect(geo.boundingBox?.max.y).toBeCloseTo(2);
    expect(g.maxY).toBeCloseTo(2);
    expect(geo.getAttribute('normal').getY(24)).toBeCloseTo(1);
  });

  it('adds roofs, cylinders, windows and scaffolding', () => {
    const g = new GeoBuilder();
    g.gable(0, 1, 0, 1, 0.5, 1, 0xaa3333).pyramid(0, 1, 0, 1, 1, 1, 0x333333).cylinder(0, 0, 0, 0.3, 1, 0x999999, { segments: 6 });
    const before = g.vertexCount;
    g.windows(-0.5, 0, -0.5, 1, 1, 1, { rows: 2, cols: 2 });
    expect(g.vertexCount).toBe(before + 2 * 2 * 4 * 6);
    g.scaffold(1, 1, 1);
    expect(g.vertexCount).toBeGreaterThan(before + 96);
    expect(shade(0x808080, 0.5)).toBe(0x404040);
    expect(mixColor(0x000000, 0xffffff, 0.5)).toBe(0x808080);
  });
});

describe('terrain helpers', () => {
  it('chooses the diagonal across the smaller height difference', () => {
    expect(terrainDiagonal(0, 0, 0, 0)).toBe(true);
    expect(terrainDiagonal(1, 0, 0, 0)).toBe(false);
    expect(terrainDiagonal(0, 1, 0, 0)).toBe(true);
  });

  it('tileQuad follows the terrain', () => {
    const w = world();
    w.heights.data[w.cornerIdx(3, 3)] = 5;
    const ctx = makeContext(w, 0, 0);
    const g = ctx.geo();
    ctx.tileQuad(g, 2, 2, 0xffffff, 0);
    const geo = g.build();
    expect(geo.boundingBox?.max.y).toBeCloseTo(5 * HEIGHT_STEP);
    expect(geo.boundingBox?.min.y).toBeCloseTo(4 * HEIGHT_STEP);
    expect(ctx.tileY(2, 2)).toBeCloseTo(4.25 * HEIGHT_STEP);
  });
});

describe('picking', () => {
  it('finds the tile under a vertical and an oblique ray', () => {
    const w = world();
    const down = pickTile(w, new Vector3(5.5, 50, 7.5), new Vector3(0, -1, 0));
    expect(down?.x).toBe(5);
    expect(down?.y).toBe(7);
    expect(down?.point.y).toBeCloseTo(4 * HEIGHT_STEP);
    const dir = new Vector3(1, -1, 0.5).normalize();
    const hit = pickTile(w, new Vector3(-20, 30, 0), dir);
    expect(hit).not.toBeNull();
    if (!hit) return;
    expect(hit.point.y).toBeCloseTo(4 * HEIGHT_STEP, 3);
    expect(hit.x).toBe(Math.floor(hit.point.x));
    expect(hit.y).toBe(Math.floor(hit.point.z));
    expect(pickTile(w, new Vector3(-50, 50, -50), new Vector3(0, -1, 0))).toBeNull();
  });

  it('hits raised terrain before the ground behind it and water at its surface', () => {
    const w = world();
    for (let cy = 10; cy <= 12; cy++) for (let cx = 10; cx <= 12; cx++) w.heights.data[w.cornerIdx(cx, cy)] = 12;
    const dir = new Vector3(1, -0.6, 0).normalize();
    const hit = pickTile(w, new Vector3(0, 12 * HEIGHT_STEP, 10.5), dir);
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeLessThanOrEqual(10);
    w.heights.data.fill(1);
    w.water.data.fill(1);
    w.waterLevel.data.fill(3);
    const wet = pickTile(w, new Vector3(5.5, 50, 7.5), new Vector3(0, -1, 0));
    expect(wet?.point.y).toBeCloseTo(3 * HEIGHT_STEP);
  });

  it('round-trips through the isometric camera in every rotation', () => {
    const w = world(64);
    const cam = new IsoCamera();
    cam.setViewport(800, 600);
    cam.setBounds(64);
    for (let r = 0; r < 4; r++) {
      cam.focus(20.5, 30.5, 4 * HEIGHT_STEP, true);
      for (let k = 0; k < 60; k++) cam.update(0.1);
      const { origin, dir } = cam.ray(400, 300);
      const hit = pickTile(w, origin, dir);
      expect(hit?.x).toBe(20);
      expect(hit?.y).toBe(30);
      const p = cam.project(new Vector3(20.5, 4 * HEIGHT_STEP, 30.5));
      expect(p.x).toBeCloseTo(400, 0);
      expect(p.y).toBeCloseTo(300, 0);
      cam.rotate(1);
    }
    expect(cam.rotation).toBe(0);
    cam.zoomStep(1);
    expect(cam.zoomLevel).toBe(2);
    cam.zoomStep(1);
    expect(cam.zoomLevel).toBe(2);
    cam.zoomStep(-1);
    cam.zoomStep(-1);
    expect(cam.zoomLevel).toBe(0);
  });
});

describe('overlay ramps', () => {
  it('interpolates colour stops and clamps', () => {
    expect(ramp([0x000000, 0xffffff], 0.5, 0xff)).toBe(0x808080ff);
    expect(ramp(RAMPS.heat, -1) >>> 8).toBe(RAMPS.heat[0]);
    expect(ramp(RAMPS.heat, 2) >>> 8).toBe(RAMPS.heat[4]);
  });
});
