/**
 * SPEC 10 water flow (mirrors SPEC 9.2): per connected component of pipe and structure tiles, breadth-first
 * from the component's pumps, towers and desalination plants; consumers are served in BFS order until the
 * component's supply is used up, the rest stay dry.
 * Pure: it only reads its inputs and writes `reached` and the returned sets.
 */
import { DIRS4 } from '@core/grid';

export interface FlowSource {
  /** Structure id (sources are processed in ascending id order). */
  id: number;
  /** Footprint tiles; BFS starts from all of them. */
  tiles: readonly number[];
  /** Output in kL per month (an empty tower is a source with output 0: it still joins its component). */
  output: number;
}

export interface FlowComponent {
  sources: number[];
  capacity: number;
  /** Total draw of the consumers reached in this component. */
  demand: number;
  /** Draw actually served. */
  served: number;
}

export interface FlowScratch {
  comp: Int32Array;
  queue: Int32Array;
}

export function makeScratch(n: number): FlowScratch {
  return { comp: new Int32Array(n), queue: new Int32Array(n) };
}

export interface FlowResult {
  /** Structure ids whose draw is covered. */
  served: Set<number>;
  components: FlowComponent[];
}

/**
 * @param size map side
 * @param cond 1 for conductor tiles
 * @param sid structure id per tile (0 = none)
 * @param sources working sources with output > 0
 * @param demandOf draw of a structure id (0 = not a consumer)
 * @param reached output: 1 on every conductor tile reached while capacity remained
 */
export function solveFlow(
  size: number,
  cond: Uint8Array,
  sid: Int32Array,
  sources: readonly FlowSource[],
  demandOf: (id: number) => number,
  reached: Uint8Array,
  scratch: FlowScratch,
): FlowResult {
  const n = size * size;
  const { comp, queue } = scratch;
  comp.fill(0);
  reached.fill(0);
  const served = new Set<number>();
  const decided = new Set<number>();
  const components: FlowComponent[] = [];
  const ordered = [...sources].filter((s) => s.tiles.length > 0).sort((a, b) => a.id - b.id);
  let label = 0;

  const neighbours = (i: number, fn: (j: number) => void): void => {
    const x = i % size;
    const y = (i / size) | 0;
    for (const [dx, dy] of DIRS4) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
      fn(yy * size + xx);
    }
  };

  for (const src of ordered) {
    const start = src.tiles[0]!;
    if (start < 0 || start >= n || comp[start] !== 0) continue;
    // Phase 1: label the component (positive label).
    label++;
    let head = 0;
    let tail = 0;
    for (const t of src.tiles) {
      if (comp[t] === 0) {
        comp[t] = label;
        queue[tail++] = t;
      }
    }
    while (head < tail) {
      const i = queue[head++]!;
      neighbours(i, (j) => {
        if (comp[j] === 0 && cond[j] === 1) {
          comp[j] = label;
          queue[tail++] = j;
        }
      });
    }
    // Phase 2: multi-source BFS from every source of this component (visited = negative label).
    const members = ordered.filter((s) => comp[s.tiles[0]!] === label || comp[s.tiles[0]!] === -label);
    const info: FlowComponent = { sources: members.map((s) => s.id), capacity: 0, demand: 0, served: 0 };
    for (const m of members) info.capacity += m.output;
    let remaining = info.capacity;
    head = 0;
    tail = 0;
    for (const m of members) {
      for (const t of m.tiles) {
        if (comp[t] === label) {
          comp[t] = -label;
          queue[tail++] = t;
        }
      }
    }
    while (head < tail) {
      const i = queue[head++]!;
      const id = sid[i] ?? 0;
      const d = id !== 0 ? demandOf(id) : 0;
      if (d > 0 && !decided.has(id)) {
        decided.add(id);
        info.demand += d;
        if (remaining >= d) {
          served.add(id);
          remaining -= d;
          info.served += d;
        } else {
          remaining = 0;
        }
      }
      if (d > 0) reached[i] = served.has(id) ? 1 : 0;
      else reached[i] = remaining > 0 ? 1 : 0;
      neighbours(i, (j) => {
        if (comp[j] === label) {
          comp[j] = -label;
          queue[tail++] = j;
        }
      });
    }
    components.push(info);
  }
  return { served, components };
}
