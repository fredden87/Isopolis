/** Neighbour constants, the name generator and the trade bonus formula. SPEC 20. */
import { hash3 } from '@core/tick';

export const EDGE_NAMES = ['North', 'East', 'South', 'West'] as const;

/** SPEC 20: starting population 2,000–40,000, growing 1–3% per year. */
export const POP_MIN = 2000;
export const POP_MAX = 40000;
export const GROWTH_MIN = 0.01;
export const GROWTH_SPREAD = 0.02;

/** An edge is "open sea" when at least this share of its tiles is salt water (Isopolis design). */
export const OVERSEAS_SHARE = 0.5;

// Original syllables for two-part town names (Isopolis design).
const HEADS = ['Ash', 'Bram', 'Cinder', 'Dun', 'Elder', 'Fen', 'Gull', 'Hollin', 'Ivor', 'Kest', 'Lark', 'Marl', 'Nettle', 'Orrin', 'Pell', 'Quarry', 'Rook', 'Sedge', 'Tarn', 'Umber', 'Vell', 'Wick', 'Yarrow', 'Zephyr', 'Brindle', 'Coppice', 'Drift', 'Ember'];
const TAILS = ['ford', 'mere', 'stead', 'holm', 'by', 'ton', 'haven', 'cliff', 'moor', 'dale', 'field', 'gate', 'port', 'bury', 'croft', 'wold', 'hythe', 'combe'];
const PREFIXES = ['', '', '', '', 'Upper ', 'Lower ', 'Great ', 'Little ', 'New ', 'Old '];

/** Deterministic, original town name for the neighbour on `edge` of a map with this seed. */
export function neighborName(seed: number, edge: number, attempt = 0): string {
  const h = hash3(seed, edge * 7 + 1, attempt * 13 + 5);
  const head = HEADS[h % HEADS.length]!;
  const tail = TAILS[(h >>> 8) % TAILS.length]!;
  const prefix = PREFIXES[(h >>> 16) % PREFIXES.length]!;
  return `${prefix}${head}${tail}`;
}

/** Four distinct names, north, east, south, west. */
export function neighborNames(seed: number): string[] {
  const out: string[] = [];
  for (let e = 0; e < 4; e++) {
    let name = neighborName(seed, e);
    for (let k = 1; out.includes(name) && k < 20; k++) name = neighborName(seed, e, k);
    out.push(name);
  }
  return out;
}

/** Starting population of the neighbour on `edge`, rounded to 10. */
export function startPopulation(seed: number, edge: number): number {
  const f = hash3(seed, edge + 101, 77) / 4294967296;
  return Math.round((POP_MIN + f * (POP_MAX - POP_MIN)) / 10) * 10;
}

export interface LinkTotals {
  road: number;
  highway: number;
  rail: number;
}

/**
 * SPEC 20 trade bonus: c = min(25, 2·roads + 5·highways + 3·rails),
 * i = min(25, 2·roads + 4·highways + 6·rails + 8 if overseas and a seaport exists),
 * r = min(10, links).
 */
export function tradeBonus(t: LinkTotals, overseasPort: boolean): { r: number; c: number; i: number } {
  const links = t.road + t.highway + t.rail;
  return {
    r: Math.min(10, links),
    c: Math.min(25, 2 * t.road + 5 * t.highway + 3 * t.rail),
    i: Math.min(25, 2 * t.road + 4 * t.highway + 6 * t.rail + (overseasPort ? 8 : 0)),
  };
}
