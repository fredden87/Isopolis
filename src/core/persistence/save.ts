/**
 * Save-file framework (simulation side, no DOM). core/ serializes the grid, clock,
 * RNG, treasury and structures; every slice registers a versioned serializer for its
 * own state. Files are versioned at both levels so older saves can be migrated.
 */
import type { LayerData, LayerType } from '../grid/layers';
import { allocLayer } from '../grid/layers';
import type { Structure } from '../grid/structures';
import type { SimCore } from '../sim/simCore';

export const SAVE_FORMAT = 'isopolis-save';
/** Version of the core part of the save file. Bump it and add a CORE_MIGRATIONS entry when it changes. */
export const SAVE_VERSION = 2;

export interface SliceSerializer<T = unknown> {
  /** Slice key; also the key under `slices` in the save file. */
  key: string;
  /** Current version of this slice's data. */
  version: number;
  save(): T;
  /** Restores state. Called after CoreEvents.Reset, with data already migrated to `version`. */
  load(data: T): void;
  /** Upgrades data written by an older version of the slice. */
  migrate?(data: unknown, fromVersion: number): T;
}

export interface SaveMeta {
  name: string;
  year: number;
  month: number;
  population: number;
  funds: number;
  size: number;
  /** Wall-clock timestamp, set by the client when the file is stored. */
  savedAt: number;
}

export interface SavedLayer {
  type: LayerType;
  data: LayerData;
}

export interface SaveData {
  format: typeof SAVE_FORMAT;
  version: number;
  meta: SaveMeta;
  core: {
    size: number;
    seaLevel: number;
    tick: number;
    startYear: number;
    rng: [number, number, number, number];
    city: { name: string; founded: boolean; difficulty: number; seed: number };
    treasury: unknown;
    layers: Record<string, SavedLayer>;
    structures: { nextId: number; list: Structure[] };
    /** Multiplayer: player id -> name, for notices that name the player. Absent in single player. */
    players?: Array<[number, string]>;
  };
  slices: Record<string, { v: number; data: unknown }>;
}

export class PersistenceRegistry {
  private list: SliceSerializer[] = [];

  register<T>(s: SliceSerializer<T>): void {
    if (this.list.some((e) => e.key === s.key)) throw new Error(`Serializer ${s.key} is already registered`);
    this.list.push(s as SliceSerializer);
  }
  all(): readonly SliceSerializer[] {
    return this.list;
  }
}

/** Upgrades the core part of a save from version N to N + 1. */
const CORE_MIGRATIONS: Record<number, (save: Record<string, unknown>) => void> = {
  // v1 kept the city name in meta.cityName and had no map seed in core.city.
  1: (save) => {
    const meta = save['meta'] as Record<string, unknown>;
    if (meta['name'] === undefined) meta['name'] = meta['cityName'] ?? 'Isopolis';
    delete meta['cityName'];
    const core = save['core'] as Record<string, unknown>;
    const city = core['city'] as Record<string, unknown>;
    if (city['seed'] === undefined) city['seed'] = 1;
    if (city['name'] === undefined) city['name'] = meta['name'];
  },
};

export function serialize(sim: SimCore, population = 0): SaveData {
  const layers: Record<string, SavedLayer> = {};
  for (const layer of sim.world.layers.values()) {
    if (layer.spec.persist === false) continue;
    layers[layer.id] = { type: layer.spec.type, data: layer.data.slice() };
  }
  const slices: SaveData['slices'] = {};
  for (const s of sim.persistence.all()) slices[s.key] = { v: s.version, data: s.save() };
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    meta: {
      name: sim.city.name,
      year: sim.clock.year,
      month: sim.clock.month,
      population,
      funds: sim.treasury.funds,
      size: sim.world.size,
      savedAt: 0,
    },
    core: {
      size: sim.world.size,
      seaLevel: sim.world.seaLevel,
      tick: sim.clock.tick,
      startYear: sim.clock.startYear,
      rng: sim.rng.state,
      city: { ...sim.city },
      treasury: sim.treasury.save(),
      layers,
      structures: sim.structures.save(),
      ...(sim.players.size > 0 ? { players: [...sim.players.entries()].sort((a, b) => a[0] - b[0]) } : {}),
    },
    slices,
  };
}

/** Validates and migrates a parsed save in place. Throws a readable Error when it is unusable. */
export function migrateSave(input: unknown): SaveData {
  if (!input || typeof input !== 'object') throw new Error('Not a save file');
  const save = input as Record<string, unknown>;
  if (save['format'] !== SAVE_FORMAT) throw new Error('Not an Isopolis save file');
  let version = Number(save['version']);
  if (!Number.isInteger(version) || version < 1) throw new Error('Save file has no valid version');
  if (version > SAVE_VERSION) throw new Error(`Save file is from a newer version (${version})`);
  while (version < SAVE_VERSION) {
    const step = CORE_MIGRATIONS[version];
    if (!step) throw new Error(`Cannot migrate save version ${version}`);
    step(save);
    version++;
    save['version'] = version;
  }
  const core = save['core'] as SaveData['core'] | undefined;
  if (!core || !core.layers || !core.structures || ![64, 128, 256].includes(core.size)) {
    throw new Error('Save file is damaged');
  }
  if (!save['slices']) save['slices'] = {};
  return save as unknown as SaveData;
}

/**
 * Checks a migrated save against the simulation it is about to replace, without changing
 * anything: layer sizes and types, the clock, the RNG state, structures and slice versions.
 * Throws a readable Error on the first problem.
 */
export function validateSave(sim: SimCore, save: SaveData): void {
  const core = save.core;
  const size = core.size;
  if (!Number.isInteger(core.tick) || core.tick < 0 || !Number.isInteger(core.startYear)) throw new Error('Save file is damaged (clock)');
  if (!Number.isInteger(core.seaLevel) || core.seaLevel < 0 || core.seaLevel > 31) throw new Error('Save file is damaged (sea level)');
  if (!Array.isArray(core.rng) || core.rng.length !== 4 || core.rng.some((v) => !Number.isInteger(v))) throw new Error('Save file is damaged (random state)');
  if (!core.city || typeof core.city.name !== 'string' || typeof core.city.founded !== 'boolean') throw new Error('Save file is damaged (city)');
  for (const layer of sim.world.layers.values()) {
    if (layer.spec.persist === false) continue;
    const saved = core.layers[layer.id];
    if (!saved) continue;
    const expected = layer.spec.corner ? (size + 1) * (size + 1) : size * size;
    if (!ArrayBuffer.isView(saved.data) || (saved.data as ArrayLike<number>).length !== expected) {
      throw new Error(`Save file is damaged (layer ${layer.id})`);
    }
  }
  const structures = core.structures;
  if (!structures || !Array.isArray(structures.list) || !Number.isInteger(structures.nextId)) throw new Error('Save file is damaged (structures)');
  for (const s of structures.list) {
    const ok =
      s &&
      typeof s.key === 'string' &&
      Number.isInteger(s.id) &&
      s.id > 0 &&
      Number.isInteger(s.x) &&
      Number.isInteger(s.y) &&
      Number.isInteger(s.w) &&
      Number.isInteger(s.h) &&
      s.w > 0 &&
      s.h > 0 &&
      s.x >= 0 &&
      s.y >= 0 &&
      s.x + s.w <= size &&
      s.y + s.h <= size;
    if (!ok) throw new Error('Save file is damaged (structure)');
  }
  for (const s of sim.persistence.all()) {
    const entry = save.slices[s.key];
    if (!entry) continue;
    if (!Number.isInteger(entry.v) || entry.v < 1) throw new Error(`Save file is damaged (${s.key})`);
    if (entry.v > s.version) throw new Error(`Save data of ${s.key} is from a newer version`);
    if (entry.v < s.version && !s.migrate) throw new Error(`Slice ${s.key} cannot migrate save data from version ${entry.v}`);
  }
}

/** Loads a save into the simulation. The caller emits Reset before and Rebuild after. */
export function deserialize(sim: SimCore, save: SaveData): void {
  const core = save.core;
  for (const layer of sim.world.layers.values()) {
    if (layer.spec.persist === false) continue;
    const saved = core.layers[layer.id];
    if (!saved) continue;
    const src = saved.data as ArrayLike<number>;
    if (src.length !== layer.data.length) throw new Error(`Save file is damaged (layer ${layer.id})`);
    if (saved.type === layer.spec.type) {
      layer.data.set(src);
    } else {
      const conv = allocLayer(layer.spec.type, src.length);
      for (let i = 0; i < src.length; i++) conv[i] = src[i] ?? 0;
      layer.data.set(conv);
    }
    layer.touchAll();
  }
  sim.clock.tick = core.tick;
  sim.clock.startYear = core.startYear;
  sim.rng.state = core.rng;
  sim.city = { ...core.city };
  sim.treasury.load(core.treasury);
  sim.structures.load(core.structures);
  sim.players.clear();
  for (const [id, name] of Array.isArray(core.players) ? core.players : []) {
    if (Number.isInteger(id) && typeof name === 'string') sim.players.set(id, name.slice(0, 24));
  }
  for (const s of sim.persistence.all()) {
    const entry = save.slices[s.key];
    if (!entry) continue;
    let data = entry.data;
    if (entry.v < s.version) {
      if (!s.migrate) throw new Error(`Slice ${s.key} cannot migrate save data from version ${entry.v}`);
      data = s.migrate(data, entry.v);
    } else if (entry.v > s.version) {
      throw new Error(`Save data of ${s.key} is from a newer version`);
    }
    s.load(data);
  }
}
