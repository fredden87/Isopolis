/** Player options, persisted in localStorage. Slices may define their own keys. */
export type Quality = 'low' | 'medium' | 'high';
/** Which models are drawn: the Blender-built ones or the procedural ones they replace. */
export type Models = 'crafted' | 'classic';

export interface CoreSettings {
  autoBudget: boolean;
  autosave: boolean;
  sound: boolean;
  quality: Quality;
  /** Crafted (Blender-built) or classic (procedural) models. */
  models: Models;
  dayNight: boolean;
  bloom: boolean;
  /** Screen-space ambient occlusion (`medium` and `high`). */
  ao: boolean;
  /** Building outlines (`high`). */
  outlines: boolean;
  /** Experiment: tilt-shift blur at the top and bottom of the view. */
  tiltShift: boolean;
  /** Experiment: film-like colour-grading lookup table. */
  lut: boolean;
  /** Experiment (crafted models): detail texture multiplied onto walls, roofs and paving. */
  detailTexture: boolean;
  /** Experiment (crafted models): smooth normals on the bevelled edges of hero models. */
  smoothBevels: boolean;
  /** Experiment (crafted models): building portraits rendered in Blender in the query window. */
  portraits: boolean;
  edgeScroll: boolean;
  smoothZoom: boolean;
}

const DEFAULTS: CoreSettings = {
  autoBudget: false,
  autosave: true,
  sound: true,
  quality: 'medium',
  models: 'crafted',
  dayNight: true,
  bloom: true,
  ao: true,
  outlines: true,
  tiltShift: false,
  lut: false,
  detailTexture: false,
  smoothBevels: false,
  portraits: false,
  edgeScroll: false,
  smoothZoom: false,
};

const STORAGE_KEY = 'isopolis.settings.v1';

export class Settings {
  private values: Record<string, unknown> = { ...DEFAULTS };
  private listeners = new Map<string, Array<(v: unknown) => void>>();

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null) {
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      if (raw) Object.assign(this.values, JSON.parse(raw) as Record<string, unknown>);
    } catch {
      // Corrupt or unavailable storage: keep the defaults.
    }
  }

  /** Declares a slice-specific setting with its default value. */
  define<T>(key: string, fallback: T): void {
    if (this.values[key] === undefined) this.values[key] = fallback;
  }
  get<K extends keyof CoreSettings>(key: K): CoreSettings[K];
  get<T>(key: string): T;
  get(key: string): unknown {
    return this.values[key];
  }
  set<K extends keyof CoreSettings>(key: K, value: CoreSettings[K]): void;
  set<T>(key: string, value: T): void;
  set(key: string, value: unknown): void {
    if (this.values[key] === value) return;
    this.values[key] = value;
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.values));
    } catch {
      // Storage full or blocked: the option still applies for this session.
    }
    const list = this.listeners.get(key);
    if (list) for (const fn of [...list]) fn(value);
  }
  toggle(key: string): boolean {
    const next = !this.values[key];
    this.set(key, next);
    return next;
  }
  /** Subscribes to changes of one key. */
  on<T>(key: string, fn: (value: T) => void): void {
    let list = this.listeners.get(key);
    if (!list) this.listeners.set(key, (list = []));
    list.push(fn as (v: unknown) => void);
  }
}
