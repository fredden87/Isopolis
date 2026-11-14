/** Persistent disaster state, its defaults, (de)serialization and the random-occurrence rules (SPEC 23). */
import { radiansToSteps, wrapAngle } from '@core/sim';
import { DIFFICULTY_FACTOR, DISASTER_INFO, RANDOM_GRACE_MONTHS, RANDOM_MIN_POPULATION, RIOT_CRIME, RIOT_UNEMPLOYMENT, SUMMER_MONTHS } from '../config';
import { DISASTER_KINDS, type DisasterKind } from '../contracts';

const radiansToAngle = (rad: number): number => wrapAngle(Math.round(radiansToSteps(rad)));

/**
 * One disaster in progress. A single record type keeps the save format flat; the meaning of
 * the generic fields depends on the kind:
 *  - movers (tornado, cyclone, mossback): x, y, heading; `travel` = tiles left to go;
 *    `phase` = 0 at sea / wading in, 1 on land, 2 returning; `ox`/`oy` = origin or last sea tile;
 *    `last` = last tile damaged.
 *  - flood: `power` = flood surface level; `last` = reach of the rising water in tiles;
 *    `phase` 0 rising, 1 holding (`travel` = steps left), 2 receding (`travel` = steps since).
 *  - earthquake, meltdown, beamMisfire, airCrash: `travel` = steps until it is over;
 *    earthquake `power` = magnitude × 10.
 *  - fire, riot: live in their layers; the record exists while any tile burns / riots.
 */
export interface ActiveDisaster {
  id: number;
  kind: DisasterKind;
  tile: number;
  /** Steps (2 ticks each) since it started. */
  age: number;
  x: number;
  y: number;
  heading: number;
  travel: number;
  phase: number;
  power: number;
  ox: number;
  oy: number;
  last: number;
}

export interface UnitState {
  unit: 'fire' | 'police';
  tile: number;
  /** Tick at which it was dispatched. */
  since: number;
}

export interface DisasterState {
  /** Master switch for random disasters. */
  enabled: boolean;
  kinds: Record<DisasterKind, boolean>;
  nextId: number;
  active: ActiveDisaster[];
  units: UnitState[];
}

export function allKinds(on: boolean): Record<DisasterKind, boolean> {
  const out = {} as Record<DisasterKind, boolean>;
  for (const k of DISASTER_KINDS) out[k] = on;
  return out;
}

export function defaultState(): DisasterState {
  return { enabled: true, kinds: allKinds(true), nextId: 1, active: [], units: [] };
}

export function newActive(id: number, kind: DisasterKind, tile: number, init: Partial<ActiveDisaster> = {}): ActiveDisaster {
  return { id, kind, tile, age: 0, x: 0, y: 0, heading: 0, travel: 0, phase: 0, power: 0, ox: 0, oy: 0, last: -1, ...init };
}

/** Canonical plain copy (fixed key order, so the state hash is stable). */
export function saveState(s: DisasterState): DisasterState {
  const kinds = {} as Record<DisasterKind, boolean>;
  for (const k of DISASTER_KINDS) kinds[k] = s.kinds[k];
  return {
    enabled: s.enabled,
    kinds,
    nextId: s.nextId,
    active: s.active.map((a) => newActive(a.id, a.kind, a.tile, a)),
    units: s.units.map((u) => ({ unit: u.unit, tile: u.tile, since: u.since })),
  };
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/**
 * Restores state from save data, dropping anything malformed. Version 1 saves stored mover
 * headings in radians; version 2 stores integer angles (256 per turn).
 */
export function loadState(raw: unknown, version = 2): DisasterState {
  const d = (raw ?? {}) as Partial<DisasterState>;
  const s = defaultState();
  s.enabled = d.enabled !== false;
  for (const k of DISASTER_KINDS) s.kinds[k] = d.kinds?.[k] !== false;
  s.nextId = Math.max(1, Math.floor(num(d.nextId, 1)));
  for (const a of Array.isArray(d.active) ? d.active : []) {
    if (!a || !(DISASTER_KINDS as readonly string[]).includes(a.kind)) continue;
    s.active.push(
      newActive(Math.floor(num(a.id, s.nextId)), a.kind, Math.floor(num(a.tile, 0)), {
        age: num(a.age, 0),
        x: num(a.x, 0),
        y: num(a.y, 0),
        heading: version < 2 ? radiansToAngle(num(a.heading, 0)) : wrapAngle(num(a.heading, 0)),
        travel: num(a.travel, 0),
        phase: num(a.phase, 0),
        power: num(a.power, 0),
        ox: num(a.ox, 0),
        oy: num(a.oy, 0),
        last: num(a.last, -1),
      }),
    );
  }
  for (const u of Array.isArray(d.units) ? d.units : []) {
    if (!u || (u.unit !== 'fire' && u.unit !== 'police')) continue;
    s.units.push({ unit: u.unit, tile: Math.floor(num(u.tile, 0)), since: Math.floor(num(u.since, 0)) });
  }
  return s;
}

/** What the random-occurrence roll needs to know about the city. */
export interface ChanceContext {
  /** City fire coverage 0..1. */
  fireCoverage: number;
  /** Average crime 0..255. */
  avgCrime: number;
  /** 0..1 */
  unemployment: number;
  /** 0..11 */
  month: number;
  nuclearPlants: number;
  orbitalReceivers: number;
  airport: boolean;
  /** Water touches land somewhere (coast, river or lake). */
  shore: boolean;
  /** There is salt water (an open sea). */
  sea: boolean;
  /** There is any water. */
  water: boolean;
  /** Somebody lives in the city. */
  residents: boolean;
  /** A flammable building exists. */
  flammable: boolean;
}

/** SPEC 23: chance per year of a random occurrence of `kind`, before the difficulty factor. */
export function yearlyChance(kind: DisasterKind, c: ChanceContext): number {
  const base = DISASTER_INFO[kind].yearly;
  switch (kind) {
    case 'fire':
      return c.flammable ? base * (2 - Math.max(0, Math.min(1, c.fireCoverage))) : 0;
    case 'flood':
      return c.shore ? base : 0;
    case 'cyclone':
      return c.sea ? base : 0;
    case 'riot': {
      if (!c.residents) return 0;
      if (!(c.avgCrime > RIOT_CRIME || c.unemployment > RIOT_UNEMPLOYMENT)) return 0;
      return (SUMMER_MONTHS as readonly number[]).includes(c.month) ? base * 2 : base;
    }
    case 'meltdown':
      return base * c.nuclearPlants;
    case 'beamMisfire':
      return base * c.orbitalReceivers;
    case 'airCrash':
      return c.airport ? base : 0;
    case 'mossback':
      return c.water ? base : 0;
    default:
      return base;
  }
}

/** SPEC 23: random disasters need the master switch, three years of history and 1,500 residents. */
export function randomAllowed(enabled: boolean, monthIndex: number, population: number): boolean {
  return enabled && monthIndex >= RANDOM_GRACE_MONTHS && population >= RANDOM_MIN_POPULATION;
}

/** Chance of `kind` in one monthly roll. */
export function monthlyChance(kind: DisasterKind, c: ChanceContext, difficulty: number): number {
  const factor = DIFFICULTY_FACTOR[difficulty] ?? 1;
  return (yearlyChance(kind, c) * factor) / 12;
}
