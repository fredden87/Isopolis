/**
 * Cities on disk (docs/MULTIPLAYER_SERVER_PLAN.md step 4.2): `<dir>/cities/<id>.json` holds the
 * save (the save codec's JSON, as File ▸ Save writes it) and `<id>.meta.json` the city's server
 * state (owner, players, options). Both are written atomically: a temporary file, then a rename.
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CITY_ID, type CityOptions } from '../src/core/net/wire';

export interface CityMeta {
  id: string;
  /** SHA-256 (hex) of the owner token, or null before anyone owns the city. */
  ownerHash: string | null;
  /** The owner's player id. */
  ownerId: number | null;
  options: CityOptions;
  /** Players seen in this city (names and colours come back after a restart). */
  players: Array<{ id: number; name: string; color: string }>;
  created: number;
  saved: number;
}

export interface StoredCity {
  save: string;
  meta: CityMeta;
}

export interface CityStore {
  load(id: string): Promise<StoredCity | null>;
  write(id: string, save: string, meta: CityMeta): Promise<void>;
  /** Ids of the cities on disk. */
  list(): Promise<string[]>;
  remove(id: string): Promise<void>;
}

let tmpCounter = 0;

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
  try {
    await writeFile(tmp, text, 'utf8');
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** A store in `<dataDir>/cities`. */
export class FileCityStore implements CityStore {
  private readonly dir: string;
  /** Writes to one city never overlap (the later one waits). */
  private chains = new Map<string, Promise<void>>();

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'cities');
  }

  private file(id: string, suffix: string): string {
    if (!CITY_ID.test(id)) throw new Error(`Bad city id ${id.slice(0, 40)}`);
    return join(this.dir, `${id}${suffix}`);
  }

  async load(id: string): Promise<StoredCity | null> {
    let save: string;
    let metaText: string;
    try {
      [save, metaText] = await Promise.all([readFile(this.file(id, '.json'), 'utf8'), readFile(this.file(id, '.meta.json'), 'utf8')]);
    } catch {
      return null;
    }
    const meta = JSON.parse(metaText) as CityMeta;
    if (!meta || typeof meta !== 'object' || meta.id !== id) throw new Error(`City ${id}: damaged meta file`);
    return { save, meta };
  }

  write(id: string, save: string, meta: CityMeta): Promise<void> {
    const prev = this.chains.get(id) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        await mkdir(this.dir, { recursive: true });
        await writeAtomic(this.file(id, '.json'), save);
        await writeAtomic(this.file(id, '.meta.json'), JSON.stringify(meta));
      });
    this.chains.set(id, next);
    void next.finally(() => {
      if (this.chains.get(id) === next) this.chains.delete(id);
    }).catch(() => undefined);
    return next;
  }

  async list(): Promise<string[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return [];
    }
    return names
      .filter((n) => n.endsWith('.meta.json'))
      .map((n) => n.slice(0, -'.meta.json'.length))
      .filter((id) => CITY_ID.test(id))
      .sort();
  }

  async remove(id: string): Promise<void> {
    await rm(this.file(id, '.json'), { force: true });
    await rm(this.file(id, '.meta.json'), { force: true });
  }
}

/** A store in memory (tests, and a server without a data directory). */
export class MemoryCityStore implements CityStore {
  readonly cities = new Map<string, StoredCity>();
  async load(id: string): Promise<StoredCity | null> {
    const c = this.cities.get(id);
    return c ? { save: c.save, meta: structuredClone(c.meta) } : null;
  }
  async write(id: string, save: string, meta: CityMeta): Promise<void> {
    this.cities.set(id, { save, meta: structuredClone(meta) });
  }
  async list(): Promise<string[]> {
    return [...this.cities.keys()].sort();
  }
  async remove(id: string): Promise<void> {
    this.cities.delete(id);
  }
}
