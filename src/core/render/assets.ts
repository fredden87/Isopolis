/**
 * Crafted model assets (docs/BLENDER_ASSETS_PLAN.md): the reader of the built `.glb` files, the
 * role grammar and the store that loads them.
 *
 * A model asset is made offline by a Python generator in Blender (`tools/blender`) and holds
 * flat-shaded triangles with four bytes per vertex instead of colours:
 *   role       index into the asset's role table (a role names a palette colour or a slot),
 *   occlusion  baked ambient occlusion, calibrated to GeoBuilder's scale,
 *   surface    local outline surface number (0 = none),
 *   vari       a random value per part (which windows are lit).
 * `GeoBuilder.asset()` appends such a mesh to the geometry being built and resolves the roles to
 * colours at that moment, so the palette stays the only place where colours live and one mesh
 * serves every wealth tier, the abandoned look and the on / off state.
 *
 * The reader understands exactly the profile `tools/blender/isokit/export.py` writes (glTF 2.0
 * binary, KHR_mesh_quantization, one indexed triangle primitive per node). It works on an
 * ArrayBuffer, so it runs in the browser and in Node without a DOM. This module must not import
 * Three.js: the asset scripts under `scripts/` use it as well.
 */
import * as PALETTE from './palette';

export type V3 = readonly [number, number, number];

/** Which set of models the game draws. */
export type ModelSet = 'crafted' | 'classic';

/** Slot names a view may fill in (keep in step with `tools/blender/isokit/paint.py`). */
export const KNOWN_SLOTS = [
  'wall',
  'wall2',
  'roof',
  'flat',
  'trim',
  'accent',
  'win',
  'glow',
  'lot',
  'sign',
  'body',
  'leaf',
  'trunk',
  'ground',
  'light',
] as const;

/** Version of the asset profile this reader understands (`extras.isopolis`). */
export const ASSET_FORMAT = 1;

// ------------------------------------------------------------------ palette paths

/** Every palette group by name, for role lookups and for the palette export to Blender. */
export function paletteGroups(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(PALETTE)) {
    if (value !== null && typeof value === 'object') out[key] = value;
  }
  return out;
}

/** Colour of a palette path such as `MATERIAL.brick` or `NATURE.flowers.1`, or null. */
export function paletteColour(path: string): number | null {
  let node: unknown = PALETTE;
  for (const key of path.split('.')) {
    if (node === null || typeof node !== 'object') return null;
    node = (node as Record<string, unknown>)[key];
  }
  return typeof node === 'number' ? node : null;
}

// ------------------------------------------------------------------ roles

/** When a role's glow is shown. */
export type GlowMode = 'on' | 'window' | 'always';

export interface RoleSpec {
  name: string;
  /** Slot name when the day colour is a slot, otherwise null. */
  slot: string | null;
  /** Palette colour when the day colour is a palette role. */
  color: number;
  /**
   * Colour while the building is switched off: the palette role of the same name with `Off`
   * appended when there is one (`POWER.coal.brick` -> `POWER.coal.brickOff`), else `color`.
   */
  offColor: number;
  /** Factor the day colour is multiplied by (sRGB, like `shade()`). */
  factor: number;
  /** Slot of the night glow, or null. */
  glowSlot: string | null;
  /** Palette colour of the night glow (0 = none). */
  glow: number;
  glowMode: GlowMode;
}

/**
 * Parses a role name:  colour ["*" factor] ["|" glow ["?" | "!"]]  where a colour is `slot.<name>`
 * or a palette path. Throws when the role is malformed, names an unknown slot or an unknown
 * palette path.
 */
export function parseRole(name: string): RoleSpec {
  const bar = name.indexOf('|');
  const body = bar < 0 ? name : name.slice(0, bar);
  let glowRef = bar < 0 ? '' : name.slice(bar + 1);
  let glowMode: GlowMode = 'on';
  if (glowRef.endsWith('?')) {
    glowMode = 'window';
    glowRef = glowRef.slice(0, -1);
  } else if (glowRef.endsWith('!')) {
    glowMode = 'always';
    glowRef = glowRef.slice(0, -1);
  }
  const star = body.indexOf('*');
  const ref = star < 0 ? body : body.slice(0, star);
  const factor = star < 0 ? 1 : Number(body.slice(star + 1));
  if (!ref || !Number.isFinite(factor) || factor < 0) throw new Error(`Malformed role "${name}"`);
  const resolve = (r: string): { slot: string | null; color: number } => {
    if (r.startsWith('slot.')) {
      const slot = r.slice(5);
      if (!(KNOWN_SLOTS as readonly string[]).includes(slot)) throw new Error(`Unknown slot in role "${name}"`);
      return { slot, color: 0 };
    }
    const color = paletteColour(r);
    if (color === null) throw new Error(`Unknown palette role "${r}" in "${name}"`);
    return { slot: null, color };
  };
  const day = resolve(ref);
  const glow = glowRef ? resolve(glowRef) : { slot: null, color: 0 };
  const offColor = day.slot ? 0 : (paletteColour(`${ref}Off`) ?? day.color);
  return { name, slot: day.slot, color: day.color, offColor, factor, glowSlot: glow.slot, glow: glow.color, glowMode };
}

// ------------------------------------------------------------------ mesh data

/** One level of detail of a model (or of one of its moving parts) as flat triangle arrays. */
export interface MeshPrimitive {
  /** Number of vertices (three per triangle, not indexed). */
  count: number;
  position: Float32Array;
  /** Face normal per vertex. */
  normal: Float32Array;
  role: Uint8Array;
  /** 0 = open .. 255 = fully occluded. */
  occlusion: Uint8Array;
  surface: Uint8Array;
  vari: Uint8Array;
  /** Bounds of the positions: minX, minY, minZ, maxX, maxY, maxZ. */
  bounds: readonly [number, number, number, number, number, number];
}

export interface MeshAsset {
  /** `<slice>/<file>`, e.g. `zoning/r1_0_0`. */
  name: string;
  /** Budget class (`zone12`, `landmark`, `tree`, ...). */
  kind: string;
  roles: RoleSpec[];
  /** Named points for effects (chimney tops, nozzles, rotor hubs), model space. */
  anchors: Readonly<Record<string, readonly V3[]>>;
  /** Footprint in tiles: [along X, along Z]. */
  footprint: readonly [number, number];
  /** How far the model may reach past its footprint (tiles). */
  overhang: number;
  /** How far the model may reach below the ground (piles standing in water). */
  below: number;
  /** Boxes of the main masses (x0, y0, z0, x1, y1, z1), occluders for procedural neighbours. */
  solids: ReadonlyArray<readonly number[]>;
  /** The body: [lod0, lod1]. */
  lods: readonly [MeshPrimitive, MeshPrimitive];
  /** Moving parts by name (a wind rotor): [lod0, lod1]. */
  nodes: Readonly<Record<string, readonly [MeshPrimitive, MeshPrimitive]>>;
  /** Hash of the sources the file was built from. */
  hash: string;
}

interface GltfAccessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: boolean;
}
interface GltfView {
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}
interface GltfJson {
  nodes?: Array<{ name?: string; mesh?: number; translation?: number[]; scale?: number[] }>;
  meshes?: Array<{ primitives: Array<{ attributes: Record<string, number>; indices?: number; mode?: number }> }>;
  accessors?: GltfAccessor[];
  bufferViews?: GltfView[];
  extras?: Record<string, unknown>;
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMPONENTS: Record<number, { size: number; read: (v: DataView, o: number) => number }> = {
  5120: { size: 1, read: (v, o) => v.getInt8(o) },
  5121: { size: 1, read: (v, o) => v.getUint8(o) },
  5122: { size: 2, read: (v, o) => v.getInt16(o, true) },
  5123: { size: 2, read: (v, o) => v.getUint16(o, true) },
  5125: { size: 4, read: (v, o) => v.getUint32(o, true) },
  5126: { size: 4, read: (v, o) => v.getFloat32(o, true) },
};
const TYPE_SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** Splits a glb into its JSON document and binary chunk. Throws on anything that is not a glb. */
export function readGlb(buffer: ArrayBuffer): { json: GltfJson; bin: DataView } {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error('Not a glb file');
  if (view.getUint32(4, true) !== 2) throw new Error('Unsupported glb version');
  let offset = 12;
  let json: GltfJson | null = null;
  let bin: DataView | null = null;
  while (offset + 8 <= buffer.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + length > buffer.byteLength) throw new Error('Truncated glb chunk');
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, length))) as GltfJson;
    else if (type === CHUNK_BIN) bin = new DataView(buffer, start, length);
    offset = start + length;
  }
  if (!json || !bin) throw new Error('A glb needs a JSON and a BIN chunk');
  return { json, bin };
}

/** Reads an accessor into a plain number array (components of all elements in order). */
function readAccessor(json: GltfJson, bin: DataView, index: number): { data: number[]; size: number; normalized: boolean; component: number } {
  const acc = json.accessors?.[index];
  const bv = acc ? json.bufferViews?.[acc.bufferView] : undefined;
  const comp = acc ? COMPONENTS[acc.componentType] : undefined;
  const size = acc ? TYPE_SIZE[acc.type] : undefined;
  if (!acc || !bv || !comp || !size) throw new Error(`Bad accessor ${index}`);
  const stride = bv.byteStride ?? comp.size * size;
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  if (acc.count > 0 && base + stride * (acc.count - 1) + comp.size * size > bin.byteLength) throw new Error(`Accessor ${index} runs past the buffer`);
  const data = new Array<number>(acc.count * size);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < size; c++) data[i * size + c] = comp.read(bin, base + i * stride + c * comp.size);
  }
  return { data, size, normalized: acc.normalized ?? false, component: acc.componentType };
}

function readPrimitive(json: GltfJson, bin: DataView, nodeIndex: number): MeshPrimitive {
  const node = json.nodes![nodeIndex]!;
  const prim = node.mesh === undefined ? undefined : json.meshes?.[node.mesh]?.primitives[0];
  if (!prim) throw new Error(`Node ${node.name ?? nodeIndex} has no mesh`);
  if ((prim.mode ?? 4) !== 4) throw new Error('Only triangle primitives are supported');
  const need = (name: string): number => {
    const a = prim.attributes[name];
    if (a === undefined) throw new Error(`Missing attribute ${name}`);
    return a;
  };
  const p = readAccessor(json, bin, need('POSITION'));
  const n = readAccessor(json, bin, need('NORMAL'));
  const role = readAccessor(json, bin, need('_ROLE')).data;
  const occ = readAccessor(json, bin, need('_OCCLUSION')).data;
  const surf = readAccessor(json, bin, need('_SURFACE')).data;
  const vari = readAccessor(json, bin, need('_VAR')).data;
  const vertices = p.data.length / 3;
  const indices = prim.indices === undefined ? null : readAccessor(json, bin, prim.indices).data;
  const count = indices ? indices.length : vertices;
  if (count % 3 !== 0) throw new Error('Triangle list with a vertex count that is not a multiple of three');
  const t = node.translation ?? [0, 0, 0];
  const s = node.scale ?? [1, 1, 1];
  const nScale = n.normalized ? (n.component === 5120 ? 1 / 127 : n.component === 5122 ? 1 / 32767 : 1) : 1;
  const out: MeshPrimitive = {
    count,
    position: new Float32Array(count * 3),
    normal: new Float32Array(count * 3),
    role: new Uint8Array(count),
    occlusion: new Uint8Array(count),
    surface: new Uint8Array(count),
    vari: new Uint8Array(count),
    bounds: [0, 0, 0, 0, 0, 0],
  };
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const v = indices ? indices[i]! : i;
    if (v >= vertices) throw new Error('Index out of range');
    let nx = n.data[v * 3]! * nScale;
    let ny = n.data[v * 3 + 1]! * nScale;
    let nz = n.data[v * 3 + 2]! * nScale;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (let c = 0; c < 3; c++) {
      const value = p.data[v * 3 + c]! * s[c]! + t[c]!;
      out.position[i * 3 + c] = value;
      if (value < lo[c]!) lo[c] = value;
      if (value > hi[c]!) hi[c] = value;
    }
    out.normal[i * 3] = nx;
    out.normal[i * 3 + 1] = ny;
    out.normal[i * 3 + 2] = nz;
    out.role[i] = role[v]!;
    out.occlusion[i] = occ[v]!;
    out.surface[i] = surf[v]!;
    out.vari[i] = vari[v]!;
  }
  out.bounds = count > 0 ? [lo[0]!, lo[1]!, lo[2]!, hi[0]!, hi[1]!, hi[2]!] : [0, 0, 0, 0, 0, 0];
  return out;
}

/** Decodes a built model file. Throws with a readable message when the file breaks the profile. */
export function decodeAsset(buffer: ArrayBuffer): MeshAsset {
  const { json, bin } = readGlb(buffer);
  const extras = json.extras ?? {};
  if (extras['isopolis'] !== ASSET_FORMAT) throw new Error('Not an Isopolis model asset (extras.isopolis)');
  const name = String(extras['name'] ?? '');
  const roleNames = extras['roles'];
  if (!Array.isArray(roleNames)) throw new Error('extras.roles is missing');
  const roles = roleNames.map((r) => parseRole(String(r)));
  const byName = new Map<string, number>();
  (json.nodes ?? []).forEach((node, i) => {
    if (node.name) byName.set(node.name, i);
  });
  const level = (prefix: string): [MeshPrimitive, MeshPrimitive] => {
    const a = byName.get(`${prefix}lod0`);
    const b = byName.get(`${prefix}lod1`);
    if (a === undefined || b === undefined) throw new Error(`Missing node ${prefix}lod0 / ${prefix}lod1`);
    return [readPrimitive(json, bin, a), readPrimitive(json, bin, b)];
  };
  const lods = level('');
  const nodes: Record<string, [MeshPrimitive, MeshPrimitive]> = {};
  for (const nodeName of byName.keys()) {
    if (nodeName.endsWith('.lod0')) nodes[nodeName.slice(0, -5)] = level(`${nodeName.slice(0, -4)}`);
  }
  for (const prim of [lods[0], lods[1], ...Object.values(nodes).flat()]) {
    for (let i = 0; i < prim.count; i++) if (prim.role[i]! >= roles.length) throw new Error('A vertex names a role outside the role table');
  }
  const footprint = extras['footprint'];
  if (!Array.isArray(footprint) || footprint.length !== 2) throw new Error('extras.footprint is missing');
  const anchors: Record<string, V3[]> = {};
  for (const [key, list] of Object.entries((extras['anchors'] ?? {}) as Record<string, number[][]>)) {
    anchors[key] = list.map((p) => [Number(p[0]), Number(p[1]), Number(p[2])] as const);
  }
  return {
    name,
    kind: String(extras['kind'] ?? ''),
    roles,
    anchors,
    footprint: [Number(footprint[0]), Number(footprint[1])],
    overhang: Number(extras['overhang'] ?? 0),
    below: Number(extras['below'] ?? 0),
    solids: ((extras['solids'] ?? []) as number[][]).filter((b) => Array.isArray(b) && b.length === 6),
    lods,
    nodes,
    hash: String(extras['hash'] ?? ''),
  };
}

/** Triangle count of one level of detail, moving parts included. */
export function assetTriangles(asset: MeshAsset, lod: 0 | 1): number {
  let n = asset.lods[lod].count / 3;
  for (const node of Object.values(asset.nodes)) n += node[lod].count / 3;
  return n;
}

/**
 * Model-space anchor points turned by `turn` quarter turns and moved to `at`, the same transform
 * `GeoBuilder.asset()` and a structure's rotation apply.
 */
export function anchorPoints(asset: MeshAsset | null, name: string, turn = 0, at: V3 = [0, 0, 0]): V3[] {
  const list = asset?.anchors[name];
  if (!list) return [];
  const a = (turn * Math.PI) / 2;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return list.map(([x, y, z]) => [at[0] + x * cos + z * sin, at[1] + y, at[2] - x * sin + z * cos] as const);
}

/**
 * Moves hand-typed effect positions onto a crafted model. `specs` is a view's effect table (smoke,
 * steam, spray, ... with model-space positions); the model carries anchors named after the effect
 * kinds. The k-th spec of a kind takes the k-th anchor of that name and keeps its other fields;
 * without a model (or without such an anchor) the spec is returned as it is.
 */
export function anchoredEffects<T extends { kind: string; x: number; y: number; z: number }>(specs: readonly T[], asset: MeshAsset | null): T[] {
  if (!asset) return [...specs];
  const used = new Map<string, number>();
  return specs.map((spec) => {
    const k = used.get(spec.kind) ?? 0;
    used.set(spec.kind, k + 1);
    const p = asset.anchors[spec.kind]?.[k];
    return p ? { ...spec, x: p[0], y: p[1], z: p[2] } : spec;
  });
}

// ------------------------------------------------------------------ store

/** A group of model files that is fetched together. */
export interface AssetPack {
  /** Unique id, e.g. `zoning.start`. */
  id: string;
  /** Asset name -> URL of its `.glb`. */
  urls: Readonly<Record<string, string>>;
  /** Fetched before the first frame (default: in the background, after start-up). */
  startup?: boolean;
  /** Instance pool key prefixes whose geometry depends on this pack. */
  pools?: readonly string[];
  /** Chunk layer ids whose geometry depends on this pack. */
  layers?: readonly string[];
}

/** What changed when a pack arrived or the model set was switched. */
export interface AssetChange {
  pools: readonly string[];
  layers: readonly string[];
}

export type AssetFetcher = (url: string) => Promise<ArrayBuffer>;

const defaultFetcher: AssetFetcher = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
};

/**
 * The production build ships every model gzip-compressed (`x.glb-<hash>.gz`, see vite.config.ts), so the
 * download is small whatever the web server does; the dev server and the tests hand out plain
 * `.glb` files. Both arrive here: a buffer that starts with the gzip magic number is inflated,
 * anything else is returned as it is (also a `.gz` the server already unpacked on the way).
 */
export async function inflateModel(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer;
  if (typeof DecompressionStream === 'undefined') throw new Error('this browser cannot unpack compressed models');
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

/**
 * Turns the result of `import.meta.glob('./render/models/*.glb', { query: '?gz', import:
 * 'default', eager: true })` into the `urls` of a pack: `./render/models/police.glb` becomes
 * `<slice>/police`. `filter` keeps a subset (a pack usually covers part of a folder).
 */
export function assetUrls(slice: string, files: Record<string, unknown>, filter?: (file: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, url] of Object.entries(files)) {
    const file = path.slice(path.lastIndexOf('/') + 1).replace(/\.glb$/, '');
    if (typeof url !== 'string' || (filter && !filter(file))) continue;
    out[`${slice}/${file}`] = url;
  }
  return out;
}

/**
 * Loads model assets and hands them to the views. `get()` returns null while a model is not
 * loaded, when its file is missing or broken, and always in `classic` mode: the caller then
 * builds its procedural model, so there is never a hole in the city.
 */
export class AssetStore {
  private assets = new Map<string, MeshAsset>();
  private packs: AssetPack[] = [];
  private started = new Set<string>();
  private listeners: Array<(change: AssetChange) => void> = [];
  private set: ModelSet = 'crafted';
  private pending: Array<Promise<void>> = [];
  /** Bytes returned by the fetches per pack id (see fetched()). */
  readonly bytes = new Map<string, number>();

  constructor(private readonly fetcher: AssetFetcher = defaultFetcher) {}

  get mode(): ModelSet {
    return this.set;
  }

  /** Switches between crafted and classic models; everything that uses assets is rebuilt. */
  setMode(mode: ModelSet): void {
    if (mode === this.set) return;
    this.set = mode;
    this.emit({ pools: [''], layers: this.packs.flatMap((p) => p.layers ?? []) });
  }

  register(pack: AssetPack): void {
    if (this.packs.some((p) => p.id === pack.id)) throw new Error(`Asset pack ${pack.id} is already registered`);
    this.packs.push(pack);
  }

  /** The crafted model, or null (classic mode, not loaded, missing, broken). */
  get(name: string): MeshAsset | null {
    return this.set === 'crafted' ? (this.assets.get(name) ?? null) : null;
  }

  /** Whether the file of a model has been loaded, whatever the mode. */
  has(name: string): boolean {
    return this.assets.has(name);
  }

  /** Adds a decoded asset directly (tests, tools). */
  add(asset: MeshAsset): void {
    this.assets.set(asset.name, asset);
  }

  /** Number of loaded assets. */
  get size(): number {
    return this.assets.size;
  }

  /** Ids of the chunk layers that draw assets. */
  layers(): string[] {
    return this.packs.flatMap((p) => p.layers ?? []);
  }

  /** Every registered asset name. */
  names(): string[] {
    return this.packs.flatMap((p) => Object.keys(p.urls));
  }

  /** Called when assets arrive or the model set changes. */
  onChange(fn: (change: AssetChange) => void): void {
    this.listeners.push(fn);
  }

  /** Fetches the start-up packs; resolves when they are in (failures fall back, never reject). */
  loadStartup(): Promise<void> {
    return this.loadPacks(this.packs.filter((p) => p.startup));
  }

  /** Fetches every pack that has not been requested yet, one pack at a time. */
  loadRest(): Promise<void> {
    const rest = this.packs.filter((p) => !this.started.has(p.id));
    let chain: Promise<void> = Promise.resolve();
    for (const pack of rest) {
      this.started.add(pack.id);
      chain = chain.then(() => this.loadPack(pack));
    }
    this.pending.push(chain);
    return chain;
  }

  /** Resolves when every load started so far has finished. */
  async whenIdle(): Promise<void> {
    for (;;) {
      const waiting = this.pending;
      this.pending = [];
      if (waiting.length === 0) return;
      await Promise.all(waiting);
    }
  }

  private loadPacks(packs: AssetPack[]): Promise<void> {
    const fresh = packs.filter((p) => !this.started.has(p.id));
    for (const p of fresh) this.started.add(p.id);
    const all = Promise.all(fresh.map((p) => this.loadPack(p))).then(() => undefined);
    this.pending.push(all);
    return all;
  }

  /** URLs of the model files: those awaited before the first frame, and the others. */
  urls(): { startup: string[]; rest: string[] } {
    const startup = this.packs.filter((p) => p.startup).flatMap((p) => Object.values(p.urls));
    const rest = this.packs.filter((p) => !p.startup).flatMap((p) => Object.values(p.urls));
    return { startup, rest };
  }

  /**
   * Bytes the fetches returned so far: by the packs awaited before the first frame, and in all.
   * These are the compressed sizes in a production build, unless the server declares the gzip
   * encoding itself: then the browser unpacks on the way and the game sees the full size.
   */
  fetched(): { startup: number; total: number } {
    let startup = 0;
    let total = 0;
    for (const pack of this.packs) {
      const n = this.bytes.get(pack.id) ?? 0;
      total += n;
      if (pack.startup) startup += n;
    }
    return { startup, total };
  }

  private async loadPack(pack: AssetPack): Promise<void> {
    let bytes = 0;
    let loaded = 0;
    await Promise.all(
      Object.entries(pack.urls).map(async ([name, url]) => {
        try {
          const fetched = await this.fetcher(url);
          const asset = decodeAsset(await inflateModel(fetched));
          if (asset.name !== name) throw new Error(`the file holds ${asset.name}`);
          bytes += fetched.byteLength;
          this.assets.set(name, asset);
          loaded++;
        } catch (err) {
          console.warn(`Model ${name} could not be loaded (${err instanceof Error ? err.message : String(err)}); using the procedural model.`);
        }
      }),
    );
    this.bytes.set(pack.id, bytes);
    if (loaded > 0 && this.set === 'crafted') this.emit({ pools: pack.pools ?? [], layers: pack.layers ?? [] });
  }

  private emit(change: AssetChange): void {
    for (const fn of [...this.listeners]) fn(change);
  }
}
