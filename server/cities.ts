/**
 * The server's cities (docs/MULTIPLAYER_SERVER_PLAN.md step 4.1): the default city `main`, plus
 * named cities created from a player's upload (Multiplayer ▸ Host on the city server…), each with
 * a 128-bit random id. Cities on disk are known from the start and run again on their next join.
 * At most `maxCities` run at once; an idle city's worker stops and starts again from disk.
 */
import { createHash, randomBytes } from 'node:crypto';
import { CITY_ID, REFUSE_CODE } from '../src/core/net/wire';
import { City, JoinRefused, type CityClient, type CitySettings } from './city';
import type { CityStore } from './store';

export const DEFAULT_CITY = 'main';
export const MAX_CITIES = 12;

export interface CitiesSettings {
  workerFile: string | URL;
  store?: CityStore | null;
  log?: (msg: string) => void;
  maxCities?: number;
  /** Settings for every city (limits and timers; tests shorten them). */
  city?: Partial<Omit<CitySettings, 'id' | 'workerFile' | 'store' | 'log'>>;
}

export class Cities {
  private cities = new Map<string, City>();
  private known = new Set<string>([DEFAULT_CITY]);
  private loaded: Promise<void>;

  constructor(private readonly s: CitiesSettings) {
    this.loaded = (s.store?.list() ?? Promise.resolve([])).then(
      (ids) => {
        for (const id of ids) this.known.add(id);
      },
      () => undefined,
    );
  }

  /** Resolves once the cities on disk are known. */
  ready(): Promise<void> {
    return this.loaded;
  }

  /** The city with this id, or null (an unknown id, or a malformed one). */
  get(id: string): City | null {
    if (!CITY_ID.test(id) || !this.known.has(id)) return null;
    let city = this.cities.get(id);
    if (!city) {
      city = new City({ ...this.s.city, id, workerFile: this.s.workerFile, store: this.s.store ?? null, log: this.s.log });
      this.cities.set(id, city);
    }
    return city;
  }

  /** Cities whose worker runs or starts now. */
  running(): number {
    let n = 0;
    for (const [id, c] of this.cities) if (c.status === 'running' || c.status === 'starting' || this.creating.has(id)) n++;
    return n;
  }

  /** Uploads being created: they hold a place among the running cities from the start. */
  private creating = new Set<string>();

  private checkCapacity(city: City): void {
    if (city.status === 'running' || city.status === 'starting') return;
    const max = this.s.maxCities ?? MAX_CITIES;
    if (this.running() >= max) throw new JoinRefused(REFUSE_CODE.FULL, `The server already runs ${max} cities. Try again later.`);
  }

  async join(city: City, client: CityClient, name: string, owner: string): Promise<void> {
    await this.loaded;
    this.checkCapacity(city);
    await city.join(client, name, owner);
  }

  async resume(city: City, client: CityClient, token: string): Promise<void> {
    await this.loaded;
    this.checkCapacity(city);
    await city.resume(client, token);
  }

  /**
   * Creates a city from an uploaded save. Resolves with its id and the owner token once its
   * simulation has loaded the save; rejects (and forgets the city) when the save is unusable.
   */
  async create(save: string): Promise<{ id: string; owner: string }> {
    await this.loaded;
    const max = this.s.maxCities ?? MAX_CITIES;
    if (this.running() >= max) throw new Error(`The server already runs ${max} cities. Try again later.`);
    const id = randomBytes(16).toString('hex');
    const owner = randomBytes(16).toString('hex');
    this.known.add(id);
    const city = this.get(id)!;
    // Counted from now on, so uploads that come at once cannot all pass the check above.
    this.creating.add(id);
    try {
      await city.seed(save, { hash: createHash('sha256').update(owner).digest('hex') });
      await city.ensureRunning();
    } catch (err) {
      this.known.delete(id);
      this.cities.delete(id);
      await this.s.store?.remove(id).catch(() => undefined);
      throw err;
    } finally {
      this.creating.delete(id);
    }
    return { id, owner };
  }

  /** For /mp/health. */
  summary(): Array<ReturnType<City['summary']>> {
    const out: Array<ReturnType<City['summary']>> = [];
    for (const id of this.known) {
      const c = this.cities.get(id);
      if (c) out.push(c.summary());
      else out.push({ id, status: 'off', name: '', players: 0, slots: 0, queue: 0, year: null });
    }
    return out;
  }

  /** A city's summary (the menu shows it before joining), or null. */
  info(id: string): ReturnType<City['summary']> | null {
    if (!CITY_ID.test(id) || !this.known.has(id)) return null;
    return this.cities.get(id)?.summary() ?? { id, status: 'off', name: '', players: 0, slots: 0, queue: 0, year: null };
  }

  /** Saves and stops every city (server shutdown). */
  async closeAll(): Promise<void> {
    await Promise.all([...this.cities.values()].map((c) => (c.status === 'running' ? c.stop('shutdown') : Promise.resolve())));
  }
}
