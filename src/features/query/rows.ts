/** Grouping of inspection rows for the query window. SPEC 28. */
import type { InspectRow } from '@core/sim';

export interface RowGroup {
  group: string;
  rows: Array<{ label: string; value: string }>;
}

/** Groups rows by `group`, keeping the order in which groups and rows first appear. */
export function groupRows(rows: readonly InspectRow[]): RowGroup[] {
  const out: RowGroup[] = [];
  const index = new Map<string, RowGroup>();
  for (const r of rows) {
    let g = index.get(r.group);
    if (!g) {
      g = { group: r.group, rows: [] };
      index.set(r.group, g);
      out.push(g);
    }
    g.rows.push({ label: r.label, value: r.value });
  }
  return out;
}
