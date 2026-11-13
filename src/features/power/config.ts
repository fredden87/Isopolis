/**
 * Power slice constants, structure definitions and the pure rules shared by the
 * simulation and the client (output, ageing, line crossing). SPEC 9.
 */
import type { StructureDef } from '@core/grid';
import { hash01 } from '@core/tick';
import { PLANT_KEYS, SURFACE_POWER_LINE } from './contracts';

/** SPEC 9.1: power line cost per tile. */
export const LINE_COST = 5;
/** SPEC 9.2: flow recompute interval in ticks. */
export const FLOW_INTERVAL = 12;
/** SPEC 9.2: brownout notice threshold (demand / capacity). */
export const BROWNOUT_SHARE = 0.95;
/** SPEC 9.1: ageing curve. Full output until 80% of the life, 60% at the end of it. */
export const AGE_FULL_SHARE = 0.8;
export const AGE_END_OUTPUT = 0.6;
/** SPEC 9.1: years of warning before a plant wears out. */
export const WEAR_WARNING_YEARS = 5;
/** SPEC 9.1: solar output varies by up to this share month to month. */
export const SOLAR_SWING = 0.15;
/** SPEC 9.1: wind output gains this share per height level above the sea. */
export const WIND_LEVELS = 16;

export const SURFACE_POWER_LINE_KIND = {
  id: SURFACE_POWER_LINE,
  key: 'power.line',
  owner: 'power',
  name: 'Power line',
  bulldozeCost: 1,
  crossable: true,
  conductive: true,
  flammability: 20,
} as const;

/** Plant definition helper: `meta.mw` is the nameplate output, `meta.life` the lifespan in years (0 = unlimited). */
function plant(
  key: string,
  name: string,
  year: number,
  size: number,
  mw: number,
  cost: number,
  upkeep: number,
  pollution: number,
  life: number,
  blurb: string,
  extra: Partial<StructureDef> = {},
): StructureDef {
  return {
    key,
    owner: 'power',
    name,
    category: 'plant',
    budget: 'power',
    w: size,
    h: size,
    cost,
    unlockYear: year,
    maintenance: upkeep,
    pollution,
    jobs: Math.round(Math.sqrt(mw) * 6),
    flammability: 35,
    blurb,
    meta: { mw, life },
    ...extra,
  };
}

/** SPEC 9.1, in unlock order. */
export const PLANT_DEFS: readonly StructureDef[] = [
  plant(PLANT_KEYS.coal, 'Coal Plant', 1900, 4, 220, 4500, 45, 220, 50, 'Cheap, dependable and very dirty. 220 MW for 50 years.', {
    flammability: 55,
  }),
  plant(PLANT_KEYS.hydro, 'Hydro Turbine', 1900, 2, 40, 1200, 8, 0, 0, 'Clean power that never wears out. Must touch fresh water. 40 MW.', {
    placement: 'coast',
    flammability: 10,
  }),
  plant(PLANT_KEYS.oil, 'Oil Plant', 1900, 3, 150, 3800, 40, 150, 50, 'Burns oil for 150 MW. Smoky and flammable.', { flammability: 70 }),
  plant(PLANT_KEYS.gas, 'Gas Plant', 1950, 3, 110, 2600, 30, 70, 50, 'Cleaner than coal or oil. 110 MW.', { flammability: 60 }),
  plant(PLANT_KEYS.nuclear, 'Nuclear Plant', 1955, 4, 600, 16000, 120, 10, 50, '600 MW with almost no smoke, and a small risk of meltdown.', {
    flammability: 20,
  }),
  plant(PLANT_KEYS.wind, 'Wind Turbine', 1980, 1, 6, 350, 2, 0, 30, 'Clean but small: 6 MW, more on high ground.', {
    flammability: 15,
  }),
  plant(PLANT_KEYS.solar, 'Solar Farm', 1990, 3, 55, 2400, 10, 0, 40, 'Clean 55 MW; output changes with the weather.', {
    flammability: 15,
  }),
  plant(PLANT_KEYS.orbital, 'Orbital Beam Receiver', 2020, 4, 1400, 30000, 150, 0, 60, 'Collects 1,400 MW beamed down from orbit. The beam can misfire.', {
    flammability: 25,
  }),
  plant(PLANT_KEYS.fusion, 'Fusion Plant', 2050, 4, 2600, 45000, 200, 0, 60, 'A captive star: 2,600 MW of clean power.', { flammability: 15 }),
];

/** Nameplate output in MW (`meta.mw`). */
export function nameplateMW(def: StructureDef | undefined): number {
  return def?.meta?.['mw'] ?? 0;
}
/** Lifespan in years, 0 when the plant never wears out (`meta.life`). */
export function lifeYears(def: StructureDef | undefined): number {
  return def?.meta?.['life'] ?? 0;
}

/**
 * SPEC 9.1 ageing: share of the nameplate output a plant of `age` years delivers.
 * 1 until 80% of the life, then linear down to 0.6 at the end of life, 0 once worn out.
 */
export function ageFactor(age: number, life: number): number {
  if (life <= 0) return 1;
  if (age >= life) return 0;
  const full = life * AGE_FULL_SHARE;
  if (age <= full) return 1;
  return 1 - (1 - AGE_END_OUTPUT) * ((age - full) / (life - full));
}

/** True when a plant with this lifespan has reached the end of it. */
export function isWornOut(age: number, life: number): boolean {
  return life > 0 && age >= life;
}

/** SPEC 9.1 wind: output multiplier for a turbine whose ground is `levelsAboveSea` height levels above the sea. */
export function windFactor(levelsAboveSea: number): number {
  return 1 + Math.max(0, levelsAboveSea) / WIND_LEVELS;
}

/**
 * SPEC 9.1 solar: city-wide weather multiplier for one month, in 0.85..1.15.
 * A stable hash of the month and the city seed, so it needs no saved state.
 */
export function solarFactor(monthIndex: number, seed: number): number {
  return 1 - SOLAR_SWING + 2 * SOLAR_SWING * hash01(monthIndex, seed, 9091);
}

/** Network surfaces (roads, rails, ...) are every kind from 10 up except the power line itself. */
export function isNetworkKind(kind: number): boolean {
  return kind >= 10 && kind !== SURFACE_POWER_LINE;
}

export type LineAxis = 'h' | 'v' | 'corner' | null;

/** Direction of the dragged line at position k of the tile list (h = east-west, v = north-south). */
export function lineAxisAt(tiles: readonly number[], k: number, size: number): LineAxis {
  const i = tiles[k]!;
  let h = false;
  let v = false;
  for (const n of [tiles[k - 1], tiles[k + 1]]) {
    if (n === undefined) continue;
    const d = Math.abs(n - i);
    if (d === 1 && ((n / size) | 0) === ((i / size) | 0)) h = true;
    else if (d === size) v = true;
  }
  if (h && v) return 'corner';
  return h ? 'h' : v ? 'v' : null;
}

/**
 * SPEC 9.1 / 2.1: may a line pass over the network tile i? Only at a right angle:
 * the network must not continue along the line's own axis.
 * `kindAt(j)` returns the surface kind of tile j (or -1 off the map).
 */
export function crossingAllowed(i: number, axis: LineAxis, size: number, kindAt: (j: number) => number): boolean {
  if (axis === 'corner') return false;
  const x = i % size;
  const net = (dx: number, dy: number): boolean => {
    const xx = x + dx;
    const yy = ((i / size) | 0) + dy;
    if (xx < 0 || yy < 0 || xx >= size || yy >= size) return false;
    return isNetworkKind(kindAt(yy * size + xx));
  };
  const alongH = net(-1, 0) || net(1, 0);
  const alongV = net(0, -1) || net(0, 1);
  if (axis === 'h') return !alongH;
  if (axis === 'v') return !alongV;
  // A single tile: the network under it must be straight (or a lone tile).
  return !(alongH && alongV);
}
