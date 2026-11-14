import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { budgetOf } from './assetBudgets';
import { AssetStore, anchorPoints, assetTriangles, assetUrls, decodeAsset, inflateModel, paletteColour, parseRole, readGlb, type MeshAsset } from './assets';
import { loadModel } from './assetFiles';
import { GeoBuilder } from './geo';
import { MATERIAL } from './palette';

const REFERENCE = 'core/occlusion_reference';
const HOUSE = 'zoning/r1_0_0';

describe('model asset reader', () => {
  it('decodes the committed profile: both levels of detail, roles, anchors and footprint', () => {
    const buffer = loadModel(HOUSE);
    const asset = decodeAsset(buffer);
    const extras = readGlb(buffer).json.extras as { tris: number[]; roles: string[] };
    expect(asset.name).toBe('zoning/r1_0_0');
    expect(asset.kind).toBe('zone12');
    expect(asset.footprint).toEqual([1, 1]);
    expect(assetTriangles(asset, 0)).toBe(extras.tris[0]);
    expect(assetTriangles(asset, 1)).toBe(extras.tris[1]);
    expect(assetTriangles(asset, 1)).toBeLessThan(assetTriangles(asset, 0));
    expect(asset.roles.map((r) => r.name)).toEqual(extras.roles);
    expect(asset.anchors['chimney']).toHaveLength(1);
    expect(asset.hash).toMatch(/^[0-9a-f]{16}$/);
    const lod0 = asset.lods[0];
    expect(lod0.position.length).toBe(lod0.count * 3);
    expect(lod0.role.length).toBe(lod0.count);
    // Flat shading: unit face normals, the same on the three vertices of a triangle.
    for (let t = 0; t < lod0.count; t += 3) {
      const len = Math.hypot(lod0.normal[t * 3]!, lod0.normal[t * 3 + 1]!, lod0.normal[t * 3 + 2]!);
      expect(len).toBeCloseTo(1, 4);
      expect(lod0.normal[t * 3]).toBe(lod0.normal[(t + 1) * 3]);
      expect(lod0.role[t]).toBe(lod0.role[t + 2]);
    }
    // The contract: nothing below the ground, no bottom faces, inside the footprint.
    expect(lod0.bounds[1]).toBeGreaterThanOrEqual(-0.002);
    for (let t = 0; t < lod0.count; t++) expect(lod0.normal[t * 3 + 1]).toBeGreaterThan(-0.9);
    expect(Math.max(-lod0.bounds[0], lod0.bounds[3], -lod0.bounds[2], lod0.bounds[5])).toBeLessThanOrEqual(0.5);
    expect(assetTriangles(asset, 0)).toBeLessThanOrEqual(budgetOf(asset.kind, asset.footprint)![0]);
  });

  it('refuses files that are not model assets', () => {
    expect(() => decodeAsset(new ArrayBuffer(8))).toThrow(/glb/);
    const bytes = new Uint8Array(loadModel(HOUSE));
    bytes[0] = 0;
    expect(() => decodeAsset(bytes.buffer)).toThrow(/glb/);
    expect(() => decodeAsset(loadModel(HOUSE).slice(0, 400))).toThrow();
  });

  it('turns anchors with the model', () => {
    const asset = decodeAsset(loadModel(HOUSE));
    const [p] = anchorPoints(asset, 'chimney');
    const [q] = anchorPoints(asset, 'chimney', 1, [10, 2, 20]);
    // One quarter turn takes +X to -Z, like a structure's rotation.
    expect(q![0]).toBeCloseTo(10 + p![2], 5);
    expect(q![1]).toBeCloseTo(2 + p![1], 5);
    expect(q![2]).toBeCloseTo(20 - p![0], 5);
    expect(anchorPoints(asset, 'nothing')).toEqual([]);
    expect(anchorPoints(null, 'chimney')).toEqual([]);
  });
});

describe('roles', () => {
  it('parses palette roles, slots, factors and the three glow modes', () => {
    expect(parseRole('MATERIAL.brick')).toMatchObject({ slot: null, color: MATERIAL.brick, factor: 1, glow: 0 });
    expect(parseRole('slot.wall*0.72')).toMatchObject({ slot: 'wall', factor: 0.72 });
    expect(parseRole('slot.win|slot.glow?')).toMatchObject({ slot: 'win', glowSlot: 'glow', glowMode: 'window' });
    expect(parseRole('GLOW.lens|GLOW.warm')).toMatchObject({ glowMode: 'on' });
    expect(parseRole('SIGNAL.red|GLOW.red!').glowMode).toBe('always');
    expect(paletteColour('NATURE.flowers.1')).toBeTypeOf('number');
    expect(paletteColour('MATERIAL.nothing')).toBeNull();
  });

  it('refuses unknown palette roles and slots, so an asset can never invent a colour', () => {
    expect(() => parseRole('MATERIAL.unobtainium')).toThrow(/Unknown palette role/);
    expect(() => parseRole('slot.sparkle')).toThrow(/Unknown slot/);
    expect(() => parseRole('0xff0000')).toThrow();
    expect(() => parseRole('')).toThrow();
  });
});

describe('occlusion calibration (plan step 1.3)', () => {
  it('agrees with GeoBuilder within 0.05 at matching corners of the reference shapes', () => {
    const asset = decodeAsset(loadModel(REFERENCE));
    // The same shapes as tools/blender/assets/core/occlusion_reference.py.
    const g = new GeoBuilder({ autoRim: false });
    const c = MATERIAL.concrete;
    g.box(-3.5, 0, -0.5, 1, 1, 1, c);
    g.box(-0.5, 0, -0.5, 1, 1, 1, c);
    g.box(0.5, 0, -0.25, 0.5, 0.6, 0.5, c);
    g.box(2.5, 0, -0.5, 1, 1, 1, c);
    g.box(2.35, 1, -0.65, 1.3, 0.1, 1.3, c);
    const geo = g.build();
    const pos = geo.getAttribute('position');
    const nor = geo.getAttribute('normal');
    const occ = geo.getAttribute('occlusion');
    const key = (x: number, y: number, z: number, nx: number, ny: number, nz: number): string =>
      `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}|${Math.round(nx)},${Math.round(ny)},${Math.round(nz)}`;
    const mean = (list: number[]): number => list.reduce((s, v) => s + v, 0) / list.length;
    const collect = (n: number, at: (i: number) => [string, number]): Map<string, number[]> => {
      const map = new Map<string, number[]>();
      for (let i = 0; i < n; i++) {
        const [k, v] = at(i);
        if (!map.has(k)) map.set(k, []);
        map.get(k)!.push(v);
      }
      return map;
    };
    const game = collect(pos.count, (i) => [key(pos.getX(i), pos.getY(i), pos.getZ(i), nor.getX(i), nor.getY(i), nor.getZ(i)), occ.getX(i)]);
    const p = asset.lods[0];
    const baked = collect(p.count, (i) => [
      key(p.position[i * 3]!, p.position[i * 3 + 1]!, p.position[i * 3 + 2]!, p.normal[i * 3]!, p.normal[i * 3 + 1]!, p.normal[i * 3 + 2]!),
      p.occlusion[i]! / 255,
    ]);
    let compared = 0;
    let contacts = 0;
    for (const [k, values] of baked) {
      const ref = game.get(k);
      if (!ref) continue;
      compared++;
      if (mean(ref) > 0.2) contacts++;
      expect(Math.abs(mean(values) - mean(ref)), `corner ${k}`).toBeLessThanOrEqual(0.05);
    }
    // Every corner of the reference exists in both, and the set covers ground contact, an inside
    // corner and an overhang (not only open corners with no occlusion at all).
    expect(compared).toBe(baked.size);
    expect(compared).toBeGreaterThan(80);
    expect(contacts).toBeGreaterThan(25);
  });
});

describe('AssetStore', () => {
  const house = (): MeshAsset => decodeAsset(loadModel(HOUSE));

  it('hands out crafted models only in crafted mode', () => {
    const store = new AssetStore();
    store.add(house());
    expect(store.get('zoning/r1_0_0')?.name).toBe('zoning/r1_0_0');
    const changes: string[][] = [];
    store.onChange((c) => changes.push([...c.pools]));
    store.setMode('classic');
    expect(store.get('zoning/r1_0_0')).toBeNull();
    expect(store.has('zoning/r1_0_0')).toBe(true);
    store.setMode('crafted');
    expect(store.get('zoning/r1_0_0')).not.toBeNull();
    // Switching rebuilds every pool; setting the same mode again does nothing.
    store.setMode('crafted');
    expect(changes).toEqual([[''], ['']]);
  });

  it('loads start-up packs first, the rest afterwards, and reports what to rebuild', async () => {
    const fetched: string[] = [];
    const store = new AssetStore(async (url) => {
      fetched.push(url);
      return loadModel(HOUSE);
    });
    store.register({ id: 'a', urls: { 'zoning/r1_0_0': 'house.glb' }, startup: true, pools: ['zb:'], layers: ['x.layer'] });
    store.register({ id: 'b', urls: { 'zoning/r1_0_0': 'late.glb' }, pools: ['late:'] });
    const changes: Array<readonly string[]> = [];
    store.onChange((c) => changes.push(c.pools));
    await store.loadStartup();
    expect(fetched).toEqual(['house.glb']);
    expect(store.size).toBe(1);
    await store.loadRest();
    await store.whenIdle();
    expect(fetched).toEqual(['house.glb', 'late.glb']);
    expect(changes).toEqual([['zb:'], ['late:']]);
    expect(store.layers()).toEqual(['x.layer']);
    expect(store.bytes.get('a')).toBeGreaterThan(1000);
  });

  it('falls back with a warning when a file is missing or broken, and never rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = new AssetStore(async (url) => {
      if (url === 'missing.glb') throw new Error('HTTP 404');
      return new ArrayBuffer(64);
    });
    store.register({ id: 'a', urls: { 'zoning/r1_0_0': 'missing.glb', 'zoning/r1_1_0': 'broken.glb' }, startup: true });
    const changes: unknown[] = [];
    store.onChange((c) => changes.push(c));
    await expect(store.loadStartup()).resolves.toBeUndefined();
    expect(store.get('zoning/r1_0_0')).toBeNull();
    expect(store.get('zoning/r1_1_0')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]![0])).toContain('procedural model');
    expect(changes).toEqual([]);
    warn.mockRestore();
  });

  it('unpacks the compressed files of a production build and counts the bytes as fetched', async () => {
    const plain = loadModel(HOUSE);
    const packed = gzipSync(new Uint8Array(plain), { level: 9 });
    const compressed = packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer;
    expect(compressed.byteLength).toBeLessThan(plain.byteLength / 3);
    // A plain file passes through untouched; a gzip stream comes back as the same bytes.
    expect(await inflateModel(plain)).toBe(plain);
    const unpacked = await inflateModel(compressed);
    expect(new Uint8Array(unpacked)).toEqual(new Uint8Array(plain));
    expect(decodeAsset(unpacked).name).toBe(HOUSE);
    const store = new AssetStore(async (url) => (url.endsWith('.gz') ? compressed : plain));
    store.register({ id: 'first', urls: { [HOUSE]: 'house.glb.gz' }, startup: true });
    store.register({ id: 'later', urls: { [HOUSE]: 'house.glb' } });
    expect(store.urls()).toEqual({ startup: ['house.glb.gz'], rest: ['house.glb'] });
    await store.loadStartup();
    expect(store.get(HOUSE)?.name).toBe(HOUSE);
    expect(store.fetched()).toEqual({ startup: compressed.byteLength, total: compressed.byteLength });
    await store.loadRest();
    await store.whenIdle();
    expect(store.fetched()).toEqual({ startup: compressed.byteLength, total: compressed.byteLength + plain.byteLength });
  });

  it('names assets after their slice and file', () => {
    const urls = assetUrls('zoning', { './models/r1_0_0.glb': '/a.glb', './models/r3_0_0.glb': '/b.glb' }, (f) => f.startsWith('r1'));
    expect(urls).toEqual({ 'zoning/r1_0_0': '/a.glb' });
  });
});
