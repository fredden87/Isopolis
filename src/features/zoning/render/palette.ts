/** Colour styles of zone buildings by class, era, wealth tier and condition (SPEC 11.4). */
import { mixColor, shade } from '@core/render';
import type { ZoneClass } from '../contracts';

export type BuildMode = 'ok' | 'build' | 'aband';

export interface BuildingSpec {
  cls: ZoneClass;
  /** Displayed stage 1..5. */
  stage: number;
  /** Footprint side in tiles (1..3). */
  size: number;
  /** Shape variant 0..3. */
  shape: number;
  /** Wealth tier 0..2. */
  tier: number;
  /** Era 0 brick (pre-1950), 1 concrete, 2 glass (2000+). */
  era: number;
  mode: BuildMode;
}

export interface Style {
  wall: number;
  wall2: number;
  roof: number;
  flat: number;
  trim: number;
  accent: number;
  win: number;
  glow: number;
  lit: number;
  lot: number;
  sign: number;
  aband: boolean;
  tier: number;
  era: number;
  seed: number;
}

const R_WALLS = [
  [0xb4634a, 0xc98d62, 0xa4553f, 0xd2b48c],
  [0xe2d6bf, 0xd8c4a2, 0xcdb894, 0xead9c2],
  [0xf0e6d6, 0xe8d0b4, 0xdce6d4, 0xf4dcc4],
];
const R_ROOFS = [
  [0x7a3b2e, 0x6b4a3a, 0x8a4b33, 0x5d4636],
  [0x8b5e3c, 0x6f6a64, 0x9a6a46, 0x75624f],
  [0x4f5a52, 0x46524a, 0x5a6b5c, 0x6a5848],
];
const C_WALLS = [
  [0xc7a27c, 0xb88a64, 0xd6c3a5, 0xa97c5a],
  [0xc9ccd0, 0xb7bcc2, 0xd8d6cf, 0xa9b0b8],
  [0x4f86a8, 0x3e7a96, 0x5d9ab8, 0x2f6f8f],
];
const C_ACCENTS = [0x2fa3b5, 0x3a7bd5, 0x46c2c8, 0x2b8a9e];
const C_SIGNS = [0xff5fa2, 0x5ff2e8, 0xffd23f, 0x7fb2ff];
const I_WALLS = [0xb9b2a3, 0xa8a49b, 0xc4b994, 0x9c9488];
const I_ACCENTS = [0xd9b43c, 0x9a5b3a, 0xc9a227, 0xb36b3a];
const I_ROOFS = [0x7d8189, 0x6c7178, 0x8a7d6a, 0x747a70];
const LOTS: Record<ZoneClass, readonly number[]> = {
  r: [0x7aa85a, 0x83b263, 0x8fbd6c],
  c: [0x9d9a93, 0xaaa69d, 0xb6b2a8],
  i: [0x8a877f, 0x918d84, 0x9a958b],
};

/** Stable small hash of the spec, for window patterns. */
export function specSeed(s: BuildingSpec): number {
  const c = s.cls === 'r' ? 1 : s.cls === 'c' ? 2 : 3;
  return ((c * 31 + s.stage) * 31 + s.size) * 97 + s.shape * 13 + s.tier * 7 + s.era * 3;
}

export function styleOf(s: BuildingSpec): Style {
  const v = s.shape & 3;
  const era = Math.max(0, Math.min(2, s.era));
  const tier = Math.max(0, Math.min(2, s.tier));
  const tierShade = tier === 0 ? 0.86 : tier === 1 ? 1 : 1.06;
  let wall: number;
  let wall2: number;
  let roof: number;
  let accent: number;
  let win: number;
  let glow: number;
  let sign = 0;
  if (s.cls === 'r') {
    wall = R_WALLS[era]![v]!;
    wall2 = R_WALLS[era]![(v + 2) & 3]!;
    roof = R_ROOFS[era]![v]!;
    accent = [0x4f9d5a, 0x6abf69, 0x3f8a4f, 0x58a860][v]!;
    win = era === 2 ? 0x3d5568 : 0x2f3b4a;
    glow = 0xffd98a;
  } else if (s.cls === 'c') {
    wall = C_WALLS[era]![v]!;
    wall2 = C_WALLS[era]![(v + 1) & 3]!;
    roof = era === 2 ? 0x5b6670 : 0x6f7378;
    accent = C_ACCENTS[v]!;
    win = era === 2 ? 0x9fd3e6 : era === 1 ? 0x4a6f8a : 0x34485c;
    glow = era === 0 ? 0xffd690 : 0xd8ecff;
    sign = C_SIGNS[(v + s.stage) & 3]!;
  } else {
    wall = I_WALLS[v]!;
    wall2 = I_WALLS[(v + 1) & 3]!;
    roof = I_ROOFS[v]!;
    accent = I_ACCENTS[(v + era) & 3]!;
    win = 0x3a4048;
    glow = 0xffc56b;
  }
  wall = shade(wall, tierShade);
  wall2 = shade(wall2, tierShade);
  const lit = s.cls === 'i' ? 0.4 : s.cls === 'c' ? 0.7 : 0.55;
  const style: Style = {
    wall,
    wall2,
    roof,
    flat: shade(mixColor(roof, 0x8a8a86, 0.55), 1.05),
    trim: shade(wall, 0.72),
    accent,
    win,
    glow,
    lit,
    lot: LOTS[s.cls][tier]!,
    sign,
    aband: false,
    tier,
    era,
    seed: specSeed(s),
  };
  if (s.mode === 'aband') {
    const grime = 0x5f5a54;
    style.wall = shade(mixColor(wall, grime, 0.55), 0.7);
    style.wall2 = shade(mixColor(wall2, grime, 0.55), 0.7);
    style.roof = shade(mixColor(roof, grime, 0.5), 0.6);
    style.flat = shade(style.flat, 0.6);
    style.trim = shade(style.trim, 0.6);
    style.accent = shade(mixColor(accent, grime, 0.6), 0.6);
    style.win = 0x4a3826;
    style.glow = 0;
    style.lit = 0;
    style.sign = 0;
    style.lot = mixColor(style.lot, 0x6e6658, 0.6);
    style.aband = true;
  }
  return style;
}
