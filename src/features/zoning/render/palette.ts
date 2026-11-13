/**
 * Colour styles of zone buildings by class, era, wealth tier and condition (SPEC 11.4).
 * The colours themselves live in `ZONES` in the core palette; this module only picks them.
 */
import { ZONES, mixColor, shade } from '@core/render';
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

const R = ZONES.residential;
const C = ZONES.commercial;
const I = ZONES.industrial;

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
    wall = R.walls[era]![v]!;
    wall2 = R.walls[era]![(v + 2) & 3]!;
    roof = R.roofs[era]![v]!;
    accent = R.accents[v]!;
    win = era === 2 ? R.windowGlass : R.window;
    glow = R.glow;
  } else if (s.cls === 'c') {
    wall = C.walls[era]![v]!;
    wall2 = C.walls[era]![(v + 1) & 3]!;
    roof = era === 2 ? C.roofGlass : C.roof;
    accent = C.accents[v]!;
    win = C.windows[era]!;
    glow = era === 0 ? C.glowOld : C.glow;
    sign = C.signs[(v + s.stage) & 3]!;
  } else {
    wall = I.walls[v]!;
    wall2 = I.walls[(v + 1) & 3]!;
    roof = I.roofs[v]!;
    accent = I.accents[(v + era) & 3]!;
    win = I.window;
    glow = I.glow;
  }
  wall = shade(wall, tierShade);
  wall2 = shade(wall2, tierShade);
  const lit = s.cls === 'i' ? 0.4 : s.cls === 'c' ? 0.7 : 0.55;
  const style: Style = {
    wall,
    wall2,
    roof,
    flat: shade(mixColor(roof, ZONES.flatMix, 0.55), 1.05),
    trim: shade(wall, 0.72),
    accent,
    win,
    glow,
    lit,
    lot: ZONES.lots[s.cls][tier]!,
    sign,
    aband: false,
    tier,
    era,
    seed: specSeed(s),
  };
  if (s.mode === 'aband') {
    const grime = ZONES.grime;
    style.wall = shade(mixColor(wall, grime, 0.55), 0.7);
    style.wall2 = shade(mixColor(wall2, grime, 0.55), 0.7);
    style.roof = shade(mixColor(roof, grime, 0.5), 0.6);
    style.flat = shade(style.flat, 0.6);
    style.trim = shade(style.trim, 0.6);
    style.accent = shade(mixColor(accent, grime, 0.6), 0.6);
    style.win = ZONES.abandWindow;
    style.glow = 0;
    style.lit = 0;
    style.sign = 0;
    style.lot = mixColor(style.lot, ZONES.abandLot, 0.6);
    style.aband = true;
  }
  return style;
}
