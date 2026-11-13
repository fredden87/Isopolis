import { Color, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { ClientWorld } from '../client/clientWorld';
import { makeContext } from './chunks';
import { GeoBuilder, MAX_SURFACE_ID, shade } from './geo';

interface Vert {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  occ: number;
  id: number;
  r: number;
}

function verts(geo: BufferGeometry): Vert[] {
  const p = geo.getAttribute('position');
  const n = geo.getAttribute('normal');
  const o = geo.getAttribute('occlusion');
  const s = geo.getAttribute('surfaceId');
  const c = geo.getAttribute('color');
  const out: Vert[] = [];
  for (let i = 0; i < p.count; i++) {
    out.push({ x: p.getX(i), y: p.getY(i), z: p.getZ(i), nx: n.getX(i), ny: n.getY(i), nz: n.getZ(i), occ: o.getX(i), id: s.getX(i), r: c.getX(i) });
  }
  return out;
}

const tris = (geo: BufferGeometry): number => geo.getAttribute('position').count / 3;
const near = (a: number, b: number, e = 1e-4): boolean => Math.abs(a - b) < e;
const isWall = (v: Vert): boolean => Math.abs(v.ny) < 0.1;
const isTop = (v: Vert): boolean => v.ny > 0.9;
const ids = (vs: Vert[]): Set<number> => new Set(vs.map((v) => v.id));
const GREY = 0x808080;

function world(size = 32): ClientWorld {
  const w = new ClientWorld();
  w.reset(size, 2);
  w.heights.data.fill(4);
  return w;
}

/** A small zone building: lot, a tall block and a low wing with windows, a gable, roof units and a door. */
function sampleBuilding(g: GeoBuilder): void {
  const ground = 0.025;
  g.box(-0.47, 0, -0.47, 0.94, ground, 0.94, 0x9a9a8a);
  g.boxC(-0.15, ground, -0.1, 0.5, 0.68, 0.5, 0xc8b8a0, { top: 0x7a7a7a });
  g.windows(-0.4, ground, -0.35, 0.5, 0.68, 0.5, { rows: 4, cols: 2, seed: 3 });
  const hB = 0.34;
  g.boxC(0.25, ground, 0.2, 0.36, hB, 0.4, 0xb0a090);
  g.windows(0.07, ground, 0, 0.36, hB, 0.4, { rows: 2, cols: 2, seed: 5 });
  g.gable(0.25, ground + hB, 0.2, 0.42, 0.15, 0.46, 0x8a3a2a, 'x');
  g.boxC(-0.2, ground + 0.68, -0.15, 0.12, 0.07, 0.1, 0x9aa0a6);
  g.boxC(-0.05, ground + 0.68, 0, 0.12, 0.07, 0.1, 0x9aa0a6);
  g.box(0.21, ground, 0.4, 0.07, 0.13, 0.012, 0x5a4636);
}

describe('GeoBuilder vertex attributes', () => {
  it('emits one occlusion and one surface id per vertex, both in range', () => {
    const g = new GeoBuilder();
    sampleBuilding(g);
    g.pyramid(1, 0, 1, 0.4, 0.3, 0.4, GREY).cylinder(-1, 0, -1, 0.2, 0.5, GREY, { segments: 6 });
    g.quad([2, 0, 2], [3, 0, 2], [3, 0, 3], [2, 0, 3], GREY, 0, [0, 0.5, 1, 0.25]);
    g.scaffold(1, 1, 1);
    const geo = g.build();
    const count = geo.getAttribute('position').count;
    expect(geo.getAttribute('occlusion').count).toBe(count);
    expect(geo.getAttribute('surfaceId').count).toBe(count);
    expect(count).toBeLessThanOrEqual(g.vertexCount);
    for (const v of verts(geo)) {
      expect(v.occ).toBeGreaterThanOrEqual(0);
      expect(v.occ).toBeLessThanOrEqual(1);
      expect(Number.isInteger(v.id)).toBe(true);
      expect(v.id).toBeGreaterThanOrEqual(0);
      expect(v.id).toBeLessThanOrEqual(MAX_SURFACE_ID);
    }
  });
});

describe('GeoBuilder baked occlusion', () => {
  it('darkens the base of walls standing on the ground and leaves the top open', () => {
    const g = new GeoBuilder();
    g.box(-0.3, 0, -0.3, 0.6, 0.8, 0.6, GREY);
    const vs = verts(g.build());
    const base = vs.filter((v) => isWall(v) && near(v.y, 0));
    const high = vs.filter((v) => isWall(v) && v.y > 0.5);
    expect(base.length).toBeGreaterThan(0);
    for (const v of base) expect(v.occ).toBeGreaterThan(0.3);
    for (const v of high) expect(v.occ).toBeLessThan(0.01);
    for (const v of vs.filter(isTop)) expect(v.occ).toBeLessThan(0.01);
    // A tall wall gets a contact band: an extra row of vertices above the base, already open.
    const band = vs.filter((v) => isWall(v) && v.y > 0.05 && v.y < 0.3);
    expect(band.length).toBeGreaterThan(0);
    for (const v of band) expect(v.occ).toBeLessThan(0.01);
  });

  it('bakes nothing with ao: 0 or with baking off', () => {
    const g = new GeoBuilder();
    g.box(-0.3, 0, -0.3, 0.6, 0.8, 0.6, GREY, { ao: 0 });
    g.gable(0, 0.8, 0, 0.66, 0.2, 0.66, GREY, 'x', { ao: 0 });
    g.pyramid(1, 0, 1, 0.4, 0.3, 0.4, GREY, { ao: 0 });
    g.cylinder(-1, 0, -1, 0.2, 0.5, GREY, { ao: 0 });
    g.windows(-0.3, 0, -0.3, 0.6, 0.8, 0.6, { ao: 0 });
    for (const v of verts(g.build())) expect(v.occ).toBe(0);
    const off = new GeoBuilder({ bake: 'off' });
    sampleBuilding(off);
    for (const v of verts(off.build())) expect(v.occ).toBe(0);
  });

  it('darkens a box in the inside corner of two others', () => {
    const scene = (withWalls: boolean): Vert[] => {
      const g = new GeoBuilder({ ground: null });
      if (withWalls) {
        g.box(0, 0, 0, 2, 1, 0.5, GREY);
        g.box(0, 0, 0.5, 0.5, 1, 1.5, GREY);
      }
      g.box(0.5, 0, 0.5, 0.3, 0.3, 0.3, GREY);
      // The front (+Z) face of the small box.
      return verts(g.build()).filter((v) => near(v.nz, 1) && near(v.z, 0.8) && v.x > 0.49 && v.x < 0.81);
    };
    const front = scene(true);
    const corner = front.filter((v) => near(v.x, 0.5));
    const open = front.filter((v) => near(v.x, 0.8));
    expect(corner.length).toBeGreaterThan(0);
    for (const v of corner) expect(v.occ).toBeGreaterThan(0.15);
    for (const v of open) expect(v.occ).toBeLessThan(0.05);
    for (const v of scene(false)) expect(v.occ).toBe(0);
  });

  it('darkens a face close below an overhang', () => {
    const roof = (withSlab: boolean): Vert[] => {
      const g = new GeoBuilder();
      g.box(0, 0, 0, 1, 0.4, 1, GREY);
      if (withSlab) g.box(-0.1, 0.45, -0.1, 1.2, 0.1, 1.2, GREY);
      return verts(g.build()).filter((v) => isTop(v) && near(v.y, 0.4));
    };
    const under = roof(true);
    expect(under.length).toBeGreaterThan(0);
    for (const v of under) expect(v.occ).toBeGreaterThan(0.2);
    for (const v of roof(false)) expect(v.occ).toBe(0);
  });

  it('has no ground term without a ground plane, and chunk builders only bake their own base', () => {
    const g = new GeoBuilder({ ground: null });
    g.box(0, 0, 0, 0.6, 0.8, 0.6, GREY);
    const vs = verts(g.build());
    for (const v of vs) expect(v.occ).toBe(0);
    // Standing on nothing, so no contact band either.
    expect(vs.some((v) => isWall(v) && v.y > 0.05 && v.y < 0.3)).toBe(false);

    const ctx = makeContext(world(), 0, 0);
    const c = ctx.geo();
    c.box(2, 1.4, 2, 0.5, 0.6, 0.5, GREY);
    const cg = c.build();
    const cv = verts(cg);
    // No rim, no band rows and no outline surface on chunk geometry.
    expect(tris(cg)).toBe(10);
    expect(ids(cv)).toEqual(new Set([0]));
    for (const v of cv.filter((v) => isWall(v) && near(v.y, 1.4))) expect(v.occ).toBeGreaterThan(0.1);
    for (const v of cv.filter((v) => isWall(v) && near(v.y, 2))) expect(v.occ).toBe(0);
    for (const v of cv.filter(isTop)) expect(v.occ).toBe(0);
  });
});

describe('GeoBuilder outline surfaces', () => {
  it('gives every part its own id and keeps it for windows and thin parts', () => {
    const g = new GeoBuilder();
    g.box(0, 0, 0, 0.6, 0.8, 0.6, GREY);
    const a = verts(g.build());
    // One part, including its rim, band and contact rows, has a single id.
    expect(ids(a).size).toBe(1);
    const idA = a[0]!.id;
    expect(idA).toBeGreaterThan(0);
    g.windows(0, 0, 0, 0.6, 0.8, 0.6, { rows: 3, cols: 2 });
    expect(ids(verts(g.build()))).toEqual(new Set([idA]));
    // A thin part (a door) keeps the current surface.
    g.box(0.25, 0, 0.6, 0.1, 0.2, 0.012, 0x553322);
    expect(ids(verts(g.build()))).toEqual(new Set([idA]));

    const before = g.vertexCount;
    g.box(2, 0, 2, 0.5, 0.5, 0.5, GREY);
    const b = verts(g.build()).slice(before);
    expect(ids(b).size).toBe(1);
    expect(b[0]!.id).not.toBe(idA);

    const idB = b[0]!.id;
    // Roofs and cylinders are parts too. (The gable covers the top of box B, which is left out.)
    g.gable(2.25, 0.5, 2.25, 0.56, 0.2, 0.56, GREY).pyramid(4, 0, 4, 0.4, 0.3, 0.4, GREY).cylinder(5, 0, 5, 0.2, 0.4, GREY);
    const all = verts(g.build());
    const gid = ids(all.filter((v) => v.y > 0.55 && v.x > 1.5 && v.x < 3));
    const pid = ids(all.filter((v) => v.x > 3.5 && v.x < 4.5));
    const cid = ids(all.filter((v) => v.x > 4.5 && v.x < 5.5));
    for (const s of [gid, pid, cid]) expect(s.size).toBe(1);
    expect(new Set([idA, idB, ...gid, ...pid, ...cid]).size).toBe(5);

    // noSurface(): raw geometry added afterwards has no surface.
    g.noSurface();
    g.quad([6, 0, 6], [7, 0, 6], [7, 0, 7], [6, 0, 7], GREY);
    expect(ids(verts(g.build()).slice(-6))).toEqual(new Set([0]));
  });

  it('does not start surfaces for thin parts or scaffolding, unless forced', () => {
    const g = new GeoBuilder();
    g.box(0, 0, 0, 0.03, 0.5, 0.03, GREY);
    g.box(1, 0, 0, 0.6, 0.02, 0.6, GREY);
    expect(ids(verts(g.build()))).toEqual(new Set([0]));
    g.box(2, 0, 0, 0.03, 0.5, 0.03, GREY, { surface: true });
    const forced = verts(g.build()).slice(-30);
    expect(forced[0]!.id).toBeGreaterThan(0);

    const s = new GeoBuilder();
    s.box(-0.4, 0, -0.4, 0.8, 0.5, 0.8, GREY);
    const id = s.build().getAttribute('surfaceId').getX(0);
    s.scaffold(1, 1, 1);
    expect(ids(verts(s.build()))).toEqual(new Set([id]));
  });
});

describe('GeoBuilder append', () => {
  it('carries occlusion, surface ids and the recorded parts', () => {
    const a = new GeoBuilder();
    a.box(-0.3, 0, -0.3, 0.6, 0.8, 0.6, GREY);
    a.quad([0, 2, 0], [1, 2, 0], [1, 2, 1], [0, 2, 1], GREY, 0, [0.1, 0.2, 0.3, 0.4]);
    const own = verts(a.build());

    const parent = new GeoBuilder();
    parent.box(5, 0, 5, 0.5, 0.5, 0.5, GREY);
    const offset = parent.vertexCount;
    parent.append(a, 2, 0, 0);
    const geo = parent.build();
    expect(geo.getAttribute('occlusion').count).toBe(geo.getAttribute('position').count);
    expect(geo.getAttribute('surfaceId').count).toBe(geo.getAttribute('position').count);
    const appended = verts(geo).slice(offset);
    expect(appended.length).toBe(own.length);
    appended.forEach((v, i) => {
      const o = own[i]!;
      expect(v.x).toBeCloseTo(o.x + 2);
      expect(v.id).toBe(o.id);
      expect(v.occ).toBeCloseTo(o.occ);
    });
    // Baked in the parent's build() as well as given explicitly.
    expect(appended.some((v) => isWall(v) && near(v.y, 0) && v.occ > 0.3)).toBe(true);
    const explicit = new Set(appended.filter((v) => near(v.y, 2)).map((v) => Math.round(v.occ * 10)));
    expect(explicit).toEqual(new Set([1, 2, 3, 4]));
  });
});

describe('GeoBuilder edge darkening', () => {
  it('darkens the roof rim and wall-top band, and can be switched off', () => {
    const lin = (hex: number): number => new Color(hex).r;
    const g = new GeoBuilder({ ground: null });
    g.box(0, 0, 0, 0.6, 0.5, 0.6, GREY, { top: GREY });
    const vs = verts(g.build());
    const top = vs.filter(isTop);
    const corner = top.find((v) => near(v.x, 0) && near(v.z, 0));
    const centreShade = Math.max(...top.map((v) => v.r));
    expect(corner?.r).toBeCloseTo(lin(shade(GREY, 0.86)));
    expect(centreShade).toBeCloseTo(lin(GREY));
    // The +Z wall keeps the plain colour below its band and is darker in the band.
    const front = vs.filter((v) => near(v.nz, 1));
    expect(front.some((v) => near(v.r, lin(GREY)))).toBe(true);
    expect(front.some((v) => v.r < lin(GREY) - 1e-3)).toBe(true);

    const plain = new GeoBuilder({ ground: null });
    plain.box(0, 0, 0, 0.6, 0.5, 0.6, GREY, { top: GREY, rim: false });
    const pg = plain.build();
    expect(new Set(verts(pg).filter(isTop).map((v) => v.r)).size).toBe(1);
    expect(tris(pg)).toBe(10);
  });
});

describe('GeoBuilder cost', () => {
  it('keeps a typical building within a third more triangles and leaves tiny parts alone', () => {
    const base = new GeoBuilder({ bake: 'off', autoRim: false });
    sampleBuilding(base);
    const full = new GeoBuilder();
    sampleBuilding(full);
    const baseTris = tris(base.build());
    const fullTris = tris(full.build());
    expect(baseTris).toBe(base.vertexCount / 3);
    expect(fullTris).toBeGreaterThan(baseTris);
    expect(fullTris).toBeLessThanOrEqual((baseTris * 4) / 3);

    const tiny = new GeoBuilder();
    tiny.box(0, 0, 0, 0.05, 0.6, 0.05, GREY);
    tiny.box(1, 0, 0, 0.5, 0.05, 0.5, GREY);
    expect(tris(tiny.build())).toBe(20);
  });

  it('builds thousands of small boxes quickly', () => {
    let seed = 7;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 4294967296;
    };
    const boxes: Array<[number, number, number, number, number, number]> = [];
    for (let k = 0; k < 3000; k++) {
      boxes.push([(k % 60) * 0.26, rnd() * 0.3, Math.floor(k / 60) * 0.3, 0.1 + rnd() * 0.1, 0.05 + rnd() * 0.5, 0.1 + rnd() * 0.1]);
    }
    const model = new GeoBuilder();
    const ctx = makeContext(world(), 0, 0);
    const chunk = ctx.geo();
    let t = performance.now();
    for (const [x, y, z, w, h, d] of boxes) model.box(x, y, z, w, h, d, GREY);
    const fullGeo = model.build();
    const fullMs = performance.now() - t;
    t = performance.now();
    for (const [x, y, z, w, h, d] of boxes) chunk.box(x, y + 1.4, z, w, h, d, GREY);
    const chunkGeo = chunk.build();
    const chunkMs = performance.now() - t;
    expect(tris(fullGeo)).toBeGreaterThan(3000 * 10 - 1);
    expect(tris(chunkGeo)).toBe(3000 * 10);
    expect(fullMs).toBeLessThan(1500);
    expect(chunkMs).toBeLessThan(500);
  });
});
