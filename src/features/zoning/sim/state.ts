/** Per-building growth bookkeeping of the zoning slice (persisted by the slice serializer). */

export interface BuildingState {
  /** Occupancy 0..100 (SPEC 11.1). */
  occ: number;
  /** Months spent under construction. */
  con: number;
  /** Consecutive months without power / road access / water. */
  noPower: number;
  noAccess: number;
  dry: number;
  /** Months abandoned. */
  abandoned: number;
  /** Month index of the last growth visit (a building is visited at most once a month). */
  visited: number;
}

export function newBuildingState(month: number, occ = 0): BuildingState {
  return { occ, con: 0, noPower: 0, noAccess: 0, dry: 0, abandoned: 0, visited: month };
}

export interface ZoningSave {
  /** [id, occ, con, noPower, noAccess, dry, abandoned, visited] sorted by id. */
  buildings: number[][];
}

const cap = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

export class BuildingStates {
  private map = new Map<number, BuildingState>();

  get(id: number): BuildingState | undefined {
    return this.map.get(id);
  }
  set(id: number, st: BuildingState): void {
    this.map.set(id, st);
  }
  delete(id: number): void {
    this.map.delete(id);
  }
  clear(): void {
    this.map.clear();
  }
  get size(): number {
    return this.map.size;
  }

  save(): ZoningSave {
    const ids = [...this.map.keys()].sort((a, b) => a - b);
    return {
      buildings: ids.map((id) => {
        const s = this.map.get(id)!;
        return [id, s.occ, s.con, s.noPower, s.noAccess, s.dry, s.abandoned, s.visited];
      }),
    };
  }

  load(data: ZoningSave | undefined): void {
    this.map.clear();
    for (const row of data?.buildings ?? []) {
      if (!Array.isArray(row) || row.length < 8) continue;
      const [id, occ, con, noPower, noAccess, dry, abandoned, visited] = row as [number, number, number, number, number, number, number, number];
      this.map.set(id, {
        occ: Math.max(0, Math.min(100, Math.round(occ))),
        con: cap(con),
        noPower: cap(noPower),
        noAccess: cap(noAccess),
        dry: cap(dry),
        abandoned: cap(abandoned),
        visited: Math.round(visited),
      });
    }
  }
}
