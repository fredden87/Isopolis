/**
 * The eight industrial sectors. SPEC 19 names them; base shares, pollution weights,
 * EQ affinities and first years are our own design, tuned so that an uneducated 1900
 * city has a pollution factor near 1.15 and a high-EQ modern city near 0.55.
 */
export interface SectorDef {
  key: string;
  name: string;
  /** Share of industrial jobs at EQ 70 and no tax adjustment, before normalisation. */
  base: number;
  /** Pollution weight 0.2..1.6. */
  pollution: number;
  /** How strongly education attracts (+) or repels (-) the sector. */
  affinity: number;
  /** First calendar year the sector exists. */
  firstYear: number;
  blurb: string;
}

export const SECTORS: readonly SectorDef[] = [
  { key: 'farming', name: 'Farming & Food', base: 0.16, pollution: 0.8, affinity: -1.2, firstYear: 1800, blurb: 'Mills, dairies and canneries.' },
  { key: 'quarrying', name: 'Quarrying & Materials', base: 0.12, pollution: 1.4, affinity: -1.2, firstYear: 1800, blurb: 'Gravel, brick and cement works.' },
  { key: 'heavy', name: 'Heavy Manufacturing', base: 0.14, pollution: 1.6, affinity: -1.2, firstYear: 1850, blurb: 'Foundries, rolling mills and boiler shops.' },
  { key: 'textiles', name: 'Textiles & Goods', base: 0.14, pollution: 1.0, affinity: -0.8, firstYear: 1800, blurb: 'Looms, tanneries and furniture makers.' },
  { key: 'petro', name: 'Petrochemicals', base: 0.1, pollution: 1.4, affinity: -0.4, firstYear: 1910, blurb: 'Refineries, plastics and paint.' },
  { key: 'construction', name: 'Construction', base: 0.14, pollution: 1.0, affinity: -0.2, firstYear: 1800, blurb: 'Builders, yards and prefab plants.' },
  { key: 'electronics', name: 'Electronics', base: 0.14, pollution: 0.25, affinity: 2.4, firstYear: 1955, blurb: 'Components, devices and software houses.' },
  { key: 'biotech', name: 'Biotech & Aerospace', base: 0.12, pollution: 0.2, affinity: 3.0, firstYear: 1980, blurb: 'Laboratories, avionics and satellite works.' },
];

/** EQ at which affinities have no effect (SPEC 19: `(EQ − 70) / 100`). */
export const NEUTRAL_EQ = 70;
/** Each point of tax adjustment shrinks a sector's target by 8% (SPEC 19). */
export const TAX_PENALTY = 0.08;
/** Per-sector tax adjustment range in points (SPEC 19). */
export const ADJUST_MIN = -5;
export const ADJUST_MAX = 5;
/** Monthly drift of the shares toward the target mix (our design: about a fifth of the way per quarter). */
export const DRIFT = 0.07;
/** Smallest multiplier education can push a sector to (keeps every sector alive). */
export const MIN_FACTOR = 0.05;
/** Share change over a year that counts as a trend. */
export const TREND_EPSILON = 0.004;
