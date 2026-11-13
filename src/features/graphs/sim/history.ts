/** Ring buffers of monthly samples and their 1 / 10 / 100 year views. SPEC 27. */
import { HISTORY_MONTHS, RANGES } from '../config';
import { GRAPH_SERIES, type GraphSeries } from '../contracts';

/** Fixed-capacity ring buffer of numbers. */
export class Ring {
  private data: Float64Array;
  private head = 0;
  private n = 0;

  constructor(readonly capacity: number) {
    this.data = new Float64Array(capacity);
  }

  get length(): number {
    return this.n;
  }

  push(v: number): void {
    this.data[this.head] = Number.isFinite(v) ? v : 0;
    this.head = (this.head + 1) % this.capacity;
    if (this.n < this.capacity) this.n++;
  }

  /** Values oldest first. */
  toArray(): number[] {
    const out = new Array<number>(this.n);
    const start = (this.head - this.n + this.capacity) % this.capacity;
    for (let k = 0; k < this.n; k++) out[k] = this.data[(start + k) % this.capacity] ?? 0;
    return out;
  }

  /** Replaces the contents (oldest first); keeps the newest `capacity` values. */
  fill(values: readonly number[]): void {
    this.data = new Float64Array(this.capacity);
    this.head = 0;
    this.n = 0;
    for (const v of values.slice(-this.capacity)) this.push(v);
  }

  clear(): void {
    this.fill([]);
  }
}

/** Snaps a requested range to 1, 10 or 100 years. */
export function rangeFor(years: number): { years: number; group: number } {
  const r = RANGES.find((x) => years <= x.years) ?? RANGES[RANGES.length - 1]!;
  return { years: r.years, group: r.group };
}

/**
 * The last `years` of monthly values, one point per month (1 year), per quarter (10 years)
 * or per year (100 years), each point the mean of its months, oldest first. Groups are
 * aligned on the newest sample.
 */
export function aggregate(values: readonly number[], years: number): number[] {
  const { years: y, group } = rangeFor(years);
  const recent = values.slice(-y * 12);
  const out: number[] = [];
  for (let end = recent.length; end > 0; end -= group) {
    const start = Math.max(0, end - group);
    let s = 0;
    for (let k = start; k < end; k++) s += recent[k] ?? 0;
    out.push(s / (end - start));
  }
  return out.reverse();
}

export type Sample = Record<GraphSeries, number>;

/** One ring per series. */
export class History {
  readonly rings: Record<GraphSeries, Ring>;

  constructor(readonly capacity = HISTORY_MONTHS) {
    const rings = {} as Record<GraphSeries, Ring>;
    for (const s of GRAPH_SERIES) rings[s] = new Ring(capacity);
    this.rings = rings;
  }

  get length(): number {
    return this.rings.population.length;
  }

  push(sample: Sample): void {
    for (const s of GRAPH_SERIES) this.rings[s].push(sample[s]);
  }

  view(years: number): Record<GraphSeries, number[]> {
    const out = {} as Record<GraphSeries, number[]>;
    for (const s of GRAPH_SERIES) out[s] = aggregate(this.rings[s].toArray(), years);
    return out;
  }

  save(): Record<GraphSeries, number[]> {
    const out = {} as Record<GraphSeries, number[]>;
    for (const s of GRAPH_SERIES) out[s] = this.rings[s].toArray();
    return out;
  }

  load(data: Partial<Record<GraphSeries, unknown>>): void {
    for (const s of GRAPH_SERIES) {
      const v = data[s];
      this.rings[s].fill(Array.isArray(v) ? v.map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)) : []);
    }
  }

  clear(): void {
    for (const s of GRAPH_SERIES) this.rings[s].clear();
  }
}
