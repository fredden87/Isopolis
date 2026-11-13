/** Graphs constants. SPEC 27. */
import type { GraphSeries } from './contracts';

/** Monthly samples kept per series (100 years). */
export const HISTORY_MONTHS = 1200;
/** Allowed ranges in years and the number of months averaged into one point. */
export const RANGES: ReadonlyArray<{ years: number; group: number; label: string }> = [
  { years: 1, group: 1, label: '1 year' },
  { years: 10, group: 3, label: '10 years' },
  { years: 100, group: 12, label: '100 years' },
];

export interface SeriesStyle {
  label: string;
  color: string;
  /** How the latest value is printed in the legend. */
  unit: 'count' | 'money' | 'level' | 'years' | 'eq';
}

export const SERIES_STYLE: Record<GraphSeries, SeriesStyle> = {
  population: { label: 'Population', color: '#4fd1c5', unit: 'count' },
  residential: { label: 'Residential', color: '#5fcf75', unit: 'count' },
  commercial: { label: 'Commercial jobs', color: '#5aa7f2', unit: 'count' },
  industrial: { label: 'Industrial jobs', color: '#e8c04a', unit: 'count' },
  crime: { label: 'Crime', color: '#fc8181', unit: 'level' },
  pollution: { label: 'Pollution', color: '#b7895a', unit: 'level' },
  landValue: { label: 'Land value', color: '#9ae6b4', unit: 'level' },
  traffic: { label: 'Traffic', color: '#f6ad55', unit: 'level' },
  funds: { label: 'Funds', color: '#f6e05e', unit: 'money' },
  health: { label: 'Life expectancy', color: '#f687b3', unit: 'years' },
  education: { label: 'Education', color: '#b794f4', unit: 'eq' },
};

/** Series shown when the Graphs window first opens. */
export const DEFAULT_ON: readonly GraphSeries[] = ['population', 'commercial', 'industrial', 'funds'];

/** Mini map size in CSS pixels. */
export const MAP_PIXELS = 256;
