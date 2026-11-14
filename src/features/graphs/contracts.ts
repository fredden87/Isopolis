/** graphs slice contract: history series and the map window. SPEC.md section 27. */
import { defineCommand } from '@core/bus';
import { object, oneOf } from '@core/bus/validate';

export const GRAPH_SERIES = ['population', 'residential', 'commercial', 'industrial', 'crime', 'pollution', 'landValue', 'traffic', 'funds', 'health', 'education'] as const;
export type GraphSeries = (typeof GRAPH_SERIES)[number];

export const GraphsCommands = {
  /**
   * Returns the recorded history. `years` is 1, 10 or 100: one sample per month for 1,
   * per quarter for 10 and per year for 100 (oldest first).
   */
  History: defineCommand<{ years: number }, Record<GraphSeries, number[]>>('graphs.history', { when: 'any', net: 'local', validate: object({ years: oneOf(1, 10, 100) }) }),
};
