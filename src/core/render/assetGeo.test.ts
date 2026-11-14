import { Color, Group, Matrix4, MeshBasicMaterial, ShaderLib, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import MANIFEST from '../../../tools/blender/manifest.json';
import { loadAsset } from './assetFiles';
import { assetTriangles, parseRole, type MeshPrimitive, type RoleSpec } from './assets';
import { CHUNK_GEO } from './chunks';
import {
  DETAIL_COURSES,
  DETAIL_GRAIN,
  DETAIL_NONE,
  DETAIL_TILES,
  GeoBuilder,
  assetExperiments,
  detailOf,
  detailPattern,
  directionShade,
  setAssetExperiments,
  shade,
  smoothBevelNormals,
  windowLit,
} from './geo';
import { createCityMaterial, createSharedUniforms, getCityDetail, setCityDetail } from './materials';
import { portraitCount, portraitUrl } from './portraits';
import { InstancePools } from './instances';
import { LOD_HYSTERESIS, LOD_ZOOM_CLOSE, LOD_ZOOM_NORMAL, chunkLod, nextLods } from './lod';
import { ZOOM_LEVELS } from './constants';

const house = loadAsset('zoning/r1_0_0');
const SLOTS = { wall: 0xb4634a, wall2: 0xa4553f, roof: 0x7a3b2e, flat: 0x8a8a86, trim: 0x82483a, accent: 0x4f9d5a, win: 0x2f3b4a, glow: 0xffd98a, lot: 0x83b263, sign: 0 };

function attr(geo: BufferGeometry, name: string): ArrayLike<number> {
  return geo.getAttribute(name).array;
}
const tris = (geo: BufferGeometry): number => geo.getAttribute('position').count / 3;
const linear = (hex: number): Color => new Color(hex);

describe('GeoBuilder.asset()', () => {
  it('appends the mesh with its occlusion and reports the right triangle count per level', () => {
    const near = new GeoBuilder();
    near.asset(house, { slots: SLOTS });
    const far = new GeoBuilder({ lod: 1 });
    far.asset(house, { slots: SLOTS });
    expect(tris(near.build())).toBe(assetTriangles(house, 0));
    expect(tris(far.build())).toBe(assetTriangles(house, 1));
    expect(near.lodVaries).toBe(true);
    expect(new GeoBuilder().box(0, 0, 0, 1, 1, 1, 0x808080).lodVaries).toBe(false);
    // Occlusion is passed through unchanged (the bake already holds the game's scale).
    const occ = attr(near.build(), 'occlusion');
    const src = house.lods[0].occlusion;
    for (let i = 0; i < src.length; i += 7) expect(occ[i]).toBeCloseTo(src[i]! / 255, 6);
    expect(Math.max(...Array.from(occ))).toBeLessThanOrEqual(0.76);
  });

  it('places, turns, scales and mirrors like a structure instance', () => {
    const base = attr(new GeoBuilder().asset(house, { slots: SLOTS }).build(), 'position');
    const turned = new GeoBuilder().asset(house, { slots: SLOTS, at: [10, 2, 20], turn: 1, scale: 2 }).build();
    const pos = attr(turned, 'position');
    const nor = attr(turned, 'normal');
    const baseNor = house.lods[0].normal;
    // The same rotation StructureViews applies to an instance: a quarter turn around Y.
    const m = new Matrix4().makeRotationY(Math.PI / 2);
    const e = m.elements;
    for (let i = 0; i < base.length; i += 3) {
      const x = base[i]! * 2;
      const y = base[i + 1]! * 2;
      const z = base[i + 2]! * 2;
      expect(pos[i]).toBeCloseTo(10 + e[0]! * x + e[8]! * z, 4);
      expect(pos[i + 1]).toBeCloseTo(2 + y, 4);
      expect(pos[i + 2]).toBeCloseTo(20 + e[2]! * x + e[10]! * z, 4);
      expect(nor[i]).toBeCloseTo(baseNor[i + 2]!, 4);
      expect(nor[i + 2]).toBeCloseTo(-baseNor[i]!, 4);
    }
    // Mirroring flips X and the winding, so faces still point outward.
    const mirrored = new GeoBuilder().asset(house, { slots: SLOTS, mirror: true }).build();
    const mp = attr(mirrored, 'position');
    const mn = attr(mirrored, 'normal');
    for (let t = 0; t < mp.length; t += 9) {
      const ux = mp[t + 3]! - mp[t]!;
      const uy = mp[t + 4]! - mp[t + 1]!;
      const uz = mp[t + 5]! - mp[t + 2]!;
      const vx = mp[t + 6]! - mp[t]!;
      const vy = mp[t + 7]! - mp[t + 1]!;
      const vz = mp[t + 8]! - mp[t + 2]!;
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      expect(cx * mn[t]! + cy * mn[t + 1]! + cz * mn[t + 2]!).toBeGreaterThan(0);
    }
    expect(Math.min(...Array.from(mp).filter((_, i) => i % 3 === 0))).toBeCloseTo(-Math.max(...Array.from(base).filter((_, i) => i % 3 === 0)), 4);
  });

  it('resolves slots and palette roles to colours with the directional shade of procedural boxes', () => {
    const g = new GeoBuilder().asset(house, { slots: SLOTS }).build();
    const col = attr(g, 'color');
    const nor = attr(g, 'normal');
    const p = house.lods[0];
    const wall = house.roles.findIndex((r) => r.name === 'slot.wall');
    expect(wall).toBeGreaterThanOrEqual(0);
    let checked = 0;
    for (let i = 0; i < p.count; i++) {
      if (p.role[i] !== wall) continue;
      const want = linear(shade(SLOTS.wall, directionShade(nor[i * 3]!, nor[i * 3 + 1]!, nor[i * 3 + 2]!)));
      expect(col[i * 3]).toBeCloseTo(want.r, 5);
      expect(col[i * 3 + 2]).toBeCloseTo(want.b, 5);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
    // The four walls of a box and of an asset get the same factors.
    expect(directionShade(1, 0, 0)).toBeCloseTo(0.92);
    expect(directionShade(-1, 0, 0)).toBeCloseTo(0.8);
    expect(directionShade(0, 0, 1)).toBeCloseTo(1);
    expect(directionShade(0, 0, -1)).toBeCloseTo(0.86);
    expect(directionShade(0, 1, 0)).toBeCloseTo(1.08);
    // Another tier is a recolour of the same mesh; recolor() reaches palette roles only.
    const poor = attr(new GeoBuilder().asset(house, { slots: { ...SLOTS, wall: shade(SLOTS.wall, 0.86) } }).build(), 'color');
    const grey = attr(new GeoBuilder().asset(house, { slots: SLOTS, recolor: () => 0x101010 }).build(), 'color');
    const first = Array.from(p.role).indexOf(wall);
    const frame = house.roles.findIndex((r) => r.slot === null);
    const firstFrame = Array.from(p.role).indexOf(frame);
    expect(poor[first * 3]).toBeLessThan(col[first * 3]!);
    expect(grey[first * 3]).toBeCloseTo(col[first * 3]!, 6);
    expect(grey[firstFrame * 3]).toBeLessThan(col[firstFrame * 3]!);
  });

  it('lights windows by their random value, the lit share and the seed', () => {
    const count = (opts: { lit?: number; seed?: number; on?: boolean; glow?: number }): number => {
      const g = new GeoBuilder().asset(house, { slots: { ...SLOTS, glow: opts.glow ?? SLOTS.glow }, lit: opts.lit, seed: opts.seed, on: opts.on }).build();
      const glow = attr(g, 'glow');
      let n = 0;
      for (let i = 0; i < glow.length; i += 9) if (glow[i]! > 0) n++;
      return n;
    };
    const all = count({ lit: 1 });
    expect(all).toBeGreaterThan(10);
    expect(count({ lit: 0 })).toBe(0);
    const half = count({ lit: 0.5, seed: 3 });
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(all);
    expect(count({ lit: 0.5, seed: 3 })).toBe(half);
    // A building without power and an abandoned one (glow slot 0) stay dark.
    expect(count({ lit: 1, on: false })).toBe(0);
    expect(count({ lit: 1, glow: 0 })).toBe(0);
    expect(windowLit(17, 5, 1)).toBe(true);
    expect(windowLit(17, 5, 0)).toBe(false);
  });

  it('gives the parts fresh outline surfaces per call, and none in chunk layers', () => {
    const g = new GeoBuilder();
    g.asset(house, { slots: SLOTS });
    g.asset(house, { slots: SLOTS, at: [2, 0, 0] });
    const ids = attr(g.build(), 'surfaceId');
    const n = house.lods[0].count;
    const a = new Set(Array.from(ids).slice(0, n));
    const b = new Set(Array.from(ids).slice(n));
    const local = new Set(Array.from(house.lods[0].surface));
    expect(a.size).toBe(local.size);
    expect(a.size).toBeGreaterThan(3);
    for (const id of a) if (id !== 0) expect(b.has(id)).toBe(false);
    const chunk = new GeoBuilder(CHUNK_GEO).asset(house, { slots: SLOTS }).build();
    expect(new Set(Array.from(attr(chunk, 'surfaceId')))).toEqual(new Set([0]));
  });

  it('records the asset as a solid, so a procedural part beside it gets contact shading', () => {
    const occlusionAt = (withAsset: boolean): number => {
      const g = new GeoBuilder();
      if (withAsset) g.asset(house, { slots: SLOTS });
      const before = g.vertexCount;
      // A crate standing against the east wall of the cottage (x = 0.29).
      g.box(0.29, 0, -0.1, 0.12, 0.12, 0.12, 0x808080, { rim: false });
      const occ = attr(g.build(), 'occlusion');
      let sum = 0;
      for (let i = before; i < occ.length; i++) sum += occ[i]!;
      return sum;
    };
    expect(occlusionAt(true)).toBeGreaterThan(occlusionAt(false) + 0.5);
  });

  it('appends fast enough for chunk layers', () => {
    const t0 = performance.now();
    const g = new GeoBuilder(CHUNK_GEO);
    for (let k = 0; k < 400; k++) g.asset(house, { slots: SLOTS, at: [k % 20, 0, (k / 20) | 0], turn: k & 3 });
    g.build();
    const ms = performance.now() - t0;
    expect(g.vertexCount).toBe(400 * house.lods[0].count);
    expect(ms).toBeLessThan(1500);
  });
});

describe('InstancePools levels of detail', () => {
  const build = (lod: 0 | 1): BufferGeometry => new GeoBuilder({ lod }).asset(house, { slots: SLOTS }).build();
  const pools = (): InstancePools => new InstancePools(new MeshBasicMaterial(), () => false);

  it('swaps the geometry of a pool without touching its instances', () => {
    const p = pools();
    const pool = p.get('zb:test', build, { region: [0, 0] });
    const handle = pool.add(new Matrix4().makeTranslation(3, 0, 4));
    expect(p.cost().triangles).toBe(assetTriangles(house, 0));
    p.setLod(1);
    expect(p.cost().triangles).toBe(assetTriangles(house, 1));
    expect(pool.count).toBe(1);
    expect(pool.mesh.instanceMatrix.array[12]).toBe(3);
    p.setLod(0);
    expect(p.cost().triangles).toBe(assetTriangles(house, 0));
    pool.remove(handle);
    expect(pool.count).toBe(0);
  });

  it('keeps landmarks near while mass pools are far, and builds procedural models once', () => {
    const p = pools();
    let builds = 0;
    const plain = (): BufferGeometry => {
      builds++;
      return new GeoBuilder().box(0, 0, 0, 1, 1, 1, 0x808080).build();
    };
    const mass = p.get('zb:a', build);
    const hero = p.get('services.x', build, { hero: true });
    const proc = p.get('props.box', plain);
    for (const pool of [mass, hero, proc]) pool.add(new Matrix4());
    p.setLod(1, 0);
    expect(tris(mass.mesh.geometry)).toBe(assetTriangles(house, 1));
    expect(tris(hero.mesh.geometry)).toBe(assetTriangles(house, 0));
    p.setLod(0, 0);
    p.setLod(1, 1);
    expect(builds).toBe(1);
    expect(p.cost('zb:')).toMatchObject({ instances: 1, pools: 1, models: 1 });
  });

  it('invalidate() rebuilds models in place when the same key builds something else', () => {
    const p = pools();
    let crafted = false;
    const pool = p.get('zb:x', (lod) => (crafted ? build(lod) : new GeoBuilder().box(0, 0, 0, 1, 1, 1, 0x808080, { rim: false }).build()), { region: [1, 0] });
    const other = p.get('services.y', () => new GeoBuilder().box(0, 0, 0, 1, 1, 1, 0x808080, { rim: false }).build());
    const h = pool.add(new Matrix4().makeTranslation(40, 0, 2));
    const before = pool.mesh.geometry;
    const untouched = other.mesh.geometry;
    crafted = true;
    p.invalidate('zb:');
    expect(pool.mesh.geometry).not.toBe(before);
    expect(tris(pool.mesh.geometry)).toBe(assetTriangles(house, 0));
    expect(other.mesh.geometry).toBe(untouched);
    // The instance and its handle survive, and the pool is still attached to the scene.
    expect(pool.count).toBe(1);
    pool.setMatrix(h, new Matrix4().makeTranslation(41, 0, 2));
    expect(pool.mesh.instanceMatrix.array[12]).toBe(41);
    expect(pool.mesh.parent).toBeInstanceOf(Group);
    expect(pool.mesh.boundingSphere).not.toBeNull();
  });
});

describe('level-of-detail policy', () => {
  it('maps presets and zoom levels to near and far models', () => {
    const settle = (q: 'low' | 'medium' | 'high', zoom: number): [number, number] => nextLods(q, zoom, nextLods(q, zoom, [1, 1]));
    const [far, normal, close] = ZOOM_LEVELS;
    for (const zoom of ZOOM_LEVELS) expect(settle('low', zoom)).toEqual([1, 1]);
    expect(settle('medium', far)).toEqual([1, 1]);
    expect(settle('medium', normal)).toEqual([1, 0]);
    expect(settle('medium', close)).toEqual([1, 0]);
    expect(settle('high', far)).toEqual([1, 1]);
    expect(settle('high', normal)).toEqual([0, 0]);
    expect(settle('high', close)).toEqual([0, 0]);
    expect(chunkLod('low')).toBe(1);
    expect(chunkLod('medium')).toBe(1);
    expect(chunkLod('high')).toBe(0);
    expect(LOD_ZOOM_NORMAL).toBeGreaterThan(far);
    expect(LOD_ZOOM_CLOSE).toBeLessThan(close);
  });

  it('does not flicker around a threshold', () => {
    const t = LOD_ZOOM_NORMAL;
    const inside = t * (1 + LOD_HYSTERESIS / 2);
    // Coming from far the level stays far just above the threshold; coming from near it stays near.
    expect(nextLods('high', inside, [1, 1])).toEqual([1, 1]);
    expect(nextLods('high', inside, [0, 0])).toEqual([0, 0]);
    expect(nextLods('high', t * (1 - LOD_HYSTERESIS / 2), [0, 0])).toEqual([0, 0]);
    expect(nextLods('high', t * (1 + LOD_HYSTERESIS * 1.5), [1, 1])).toEqual([0, 0]);
    expect(nextLods('high', t * (1 - LOD_HYSTERESIS * 1.5), [0, 0])).toEqual([1, 1]);
  });
});

describe('experiments of the crafted models (phase 6), all off by default', () => {
  const brick = (): GeoBuilder => new GeoBuilder().asset(house, { slots: SLOTS });

  it('are off unless switched on', () => {
    expect(assetExperiments()).toEqual({ detail: false, smoothBevels: false });
    expect(getCityDetail()).toBe(false);
    expect(brick().build().getAttribute('detail')).toBeUndefined();
    const mat = createCityMaterial(createSharedUniforms());
    expect(mat.defines?.['CITY_DETAIL']).toBeUndefined();
  });

  it('6.1 detail texture: walls take courses, pitched roofs tiles, level ground grain; glass and glow stay plain', () => {
    setAssetExperiments({ detail: true });
    try {
      const g = new GeoBuilder();
      // Geometry before and after the asset has no pattern.
      g.box(5, 0, 5, 1, 1, 1, 0x808080);
      g.asset(house, { slots: SLOTS });
      // The lot dressing of a two-tile home brings a paved drive.
      g.asset(loadAsset('zoning/lot_r_2_1'), { slots: SLOTS, at: [3, 0, 0] });
      g.box(8, 0, 8, 1, 1, 1, 0x808080);
      const geo = g.build();
      const detail = attr(geo, 'detail');
      const normal = attr(geo, 'normal');
      const glow = attr(geo, 'glow');
      expect(detail.length).toBe(geo.getAttribute('position').count);
      const seen = new Set<number>();
      for (let v = 0; v < detail.length; v++) {
        const d = detail[v]!;
        const ny = normal[v * 3 + 1]!;
        seen.add(d);
        if (d === DETAIL_COURSES) expect(Math.abs(ny)).toBeLessThan(0.3);
        if (d === DETAIL_TILES) expect(ny).toBeGreaterThan(0.25);
        if (d === DETAIL_GRAIN) expect(ny).toBeGreaterThan(0.9);
        if (glow[v * 3]! + glow[v * 3 + 1]! + glow[v * 3 + 2]! > 0) expect(d).toBe(DETAIL_NONE);
      }
      expect([...seen].sort()).toEqual([DETAIL_NONE, DETAIL_COURSES, DETAIL_TILES, DETAIL_GRAIN]);
      // The pattern of a role comes from its name; the facing of each face decides whether it applies.
      const role = (name: string): RoleSpec => parseRole(name);
      expect(detailPattern(role('slot.wall'))).toBe(DETAIL_COURSES);
      expect(detailPattern(role('slot.roof'))).toBe(DETAIL_TILES);
      expect(detailPattern(role('slot.lot'))).toBe(DETAIL_GRAIN);
      expect(detailPattern(role('MATERIAL.brick*0.9'))).toBe(DETAIL_COURSES);
      expect(detailPattern(role('MATERIAL.glassDark'))).toBe(DETAIL_NONE);
      expect(detailPattern(role('slot.win|slot.glow?'))).toBe(DETAIL_NONE);
      expect(detailOf(DETAIL_COURSES, 1)).toBe(DETAIL_NONE);
      expect(detailOf(DETAIL_TILES, 1)).toBe(DETAIL_NONE);
      // Same triangles and colours as without the experiment: it only adds the attribute.
      const plain = (() => {
        setAssetExperiments({ detail: false });
        const p = brick().build();
        setAssetExperiments({ detail: true });
        return p;
      })();
      const withDetail = brick().build();
      expect(Array.from(attr(withDetail, 'position'))).toEqual(Array.from(attr(plain, 'position')));
      expect(Array.from(attr(withDetail, 'color'))).toEqual(Array.from(attr(plain, 'color')));
    } finally {
      setAssetExperiments({ detail: false });
    }
  });

  it('6.1 detail texture: the shader has the texture code only while the switch is on', () => {
    const shared = createSharedUniforms();
    const mat = createCityMaterial(shared);
    const off = mat.customProgramCacheKey();
    setCityDetail(true);
    try {
      expect(mat.defines?.['CITY_DETAIL']).toBe('');
      expect(mat.customProgramCacheKey()).not.toBe(off);
      // A material created while it is on has it too.
      expect(createCityMaterial(shared).defines?.['CITY_DETAIL']).toBe('');
      const shader = { uniforms: {} as Record<string, unknown>, vertexShader: ShaderLib.lambert.vertexShader, fragmentShader: ShaderLib.lambert.fragmentShader };
      mat.onBeforeCompile(shader as never, null as never);
      expect(shader.uniforms['uDetail']).toBe(shared.uDetail);
      expect(shader.vertexShader).toContain('#ifdef CITY_DETAIL');
      expect(shader.fragmentShader).toContain('texture2D(uDetail, vCityDetail.xy)');
    } finally {
      setCityDetail(false);
    }
    expect(mat.defines?.['CITY_DETAIL']).toBeUndefined();
    expect(mat.customProgramCacheKey()).toBe(off);
  });

  it('6.2 smooth bevels: a bevel strip takes the normals of the flat faces it joins', () => {
    // Two flat faces at a right angle (+X and +Z) joined by a 0.02 wide bevel strip.
    const quad = (a: number[], b: number[], c: number[], d: number[]): number[] => [...a, ...b, ...c, ...a, ...c, ...d];
    const position = new Float32Array([
      ...quad([1, 0, 0], [1, 0, 0.98], [1, 1, 0.98], [1, 1, 0]),
      ...quad([1, 0, 0.98], [0.98, 0, 1], [0.98, 1, 1], [1, 1, 0.98]),
      ...quad([0.98, 0, 1], [0, 0, 1], [0, 1, 1], [0.98, 1, 1]),
    ]);
    const s = Math.SQRT1_2;
    const normal = new Float32Array([...Array(6).fill([1, 0, 0]).flat(), ...Array(6).fill([s, 0, s]).flat(), ...Array(6).fill([0, 0, 1]).flat()]);
    const count = 18;
    const prim: MeshPrimitive = { count, position, normal, role: new Uint8Array(count), occlusion: new Uint8Array(count), surface: new Uint8Array(count), vari: new Uint8Array(count), bounds: [0, 0, 0, 1, 1, 1] };
    const smooth = smoothBevelNormals(prim);
    // The flat faces keep their normals.
    for (let v = 0; v < 6; v++) expect([smooth[v * 3], smooth[v * 3 + 2]]).toEqual([1, 0]);
    for (let v = 12; v < 18; v++) expect([smooth[v * 3], smooth[v * 3 + 2]]).toEqual([0, 1]);
    // Each vertex of the strip takes the normal of the face it lies on.
    for (let v = 6; v < 12; v++) {
      const onX = position[v * 3] === 1;
      expect([smooth[v * 3], smooth[v * 3 + 1], smooth[v * 3 + 2]]).toEqual(onX ? [1, 0, 0] : [0, 0, 1]);
    }
    expect(smoothBevelNormals(prim)).toBe(smooth);
  });

  it('6.2 smooth bevels: only near hero models change, and only their normals and shading', () => {
    const hero = loadAsset('recreation/stadium');
    expect(hero.kind).toBe('hero');
    const build = (mesh: typeof hero, lod: 0 | 1): BufferGeometry => new GeoBuilder({ lod }).asset(mesh, { slots: SLOTS }).build();
    const flat = build(hero, 0);
    const flatHouse = build(house, 0);
    const flatFar = build(hero, 1);
    setAssetExperiments({ smoothBevels: true });
    try {
      const smooth = build(hero, 0);
      expect(Array.from(attr(smooth, 'position'))).toEqual(Array.from(attr(flat, 'position')));
      const a = attr(flat, 'normal');
      const b = attr(smooth, 'normal');
      let changed = 0;
      for (let v = 0; v < a.length; v += 3) if (a[v] !== b[v] || a[v + 1] !== b[v + 1] || a[v + 2] !== b[v + 2]) changed++;
      expect(changed).toBeGreaterThan(0);
      // Most of the model is flat faces, which stay as they are.
      expect(changed).toBeLessThan(a.length / 3 / 2);
      // Zone buildings and far models are untouched.
      expect(Array.from(attr(build(house, 0), 'normal'))).toEqual(Array.from(attr(flatHouse, 'normal')));
      expect(Array.from(attr(build(hero, 1), 'normal'))).toEqual(Array.from(attr(flatFar, 'normal')));
    } finally {
      setAssetExperiments({ smoothBevels: false });
    }
  });

  it('6.3 portraits: every picture belongs to a registered landmark', () => {
    const landmarks = new Set(MANIFEST.filter((m) => m.kind === 'landmark' || m.kind === 'hero').map((m) => m.name.replace('/', '.')));
    expect(portraitCount()).toBeGreaterThan(0);
    expect(portraitUrl('power.coal')).toMatch(/power\.coal.*\.jpg/);
    expect(portraitUrl('zoning.r1_0_0')).toBeNull();
    for (const key of landmarks) expect(portraitUrl(key), key).not.toBeNull();
    expect(portraitCount()).toBe(landmarks.size);
  });
});
