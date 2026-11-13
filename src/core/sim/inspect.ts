/**
 * Tile inspection. Every slice contributes rows about a tile; the query tool shows
 * the collected result. This keeps the query slice independent of every other slice.
 */
import type { InspectRow } from './contracts';

export type Inspector = (i: number, rows: InspectRow[]) => void;

export class InspectRegistry {
  private list: Array<{ order: number; fn: Inspector }> = [];

  /** Registers an inspector. Lower order runs first (core rows use order 0). */
  add(fn: Inspector, order = 100): void {
    this.list.push({ order, fn });
    this.list.sort((a, b) => a.order - b.order);
  }

  collect(i: number): InspectRow[] {
    const rows: InspectRow[] = [];
    for (const e of this.list) e.fn(i, rows);
    return rows;
  }
}
