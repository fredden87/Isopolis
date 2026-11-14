/**
 * Room persistence (docs/MULTIPLAYER_PLAN.md step 4.2): one JSON file per room in
 * `DATA_DIR/rooms/<roomId>.json` with the latest snapshot, the frames since, the roster, the
 * options, the password verifier and timestamps. This is what lets the shared city outlive its
 * host: a player can join when nobody else is online, even after the relay restarted.
 *
 * Writes are atomic (a temporary file, then a rename, so a crash leaves the old file or the new
 * one, never half of one) and debounced (a busy room is written at most every `debounceMs`).
 * A pending write is a timer only while a room is active; an idle relay has none.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SavedRoom } from './room';

export const ROOM_ID = /^[0-9a-f]{32}$/;

export interface StoreOptions {
  /** Shortest time between two writes of one room. */
  debounceMs?: number;
  log?(text: string): void;
}

export class RoomStore {
  readonly dir: string;
  private readonly debounceMs: number;
  private pending = new Map<string, { timer: ReturnType<typeof setTimeout>; save: () => SavedRoom }>();

  constructor(
    dataDir: string,
    private readonly opts: StoreOptions = {},
  ) {
    this.dir = join(dataDir, 'rooms');
    this.debounceMs = opts.debounceMs ?? 2000;
    mkdirSync(this.dir, { recursive: true });
  }

  private file(id: string): string {
    if (!ROOM_ID.test(id)) throw new Error(`Bad room id ${id}`);
    return join(this.dir, `${id}.json`);
  }

  exists(id: string): boolean {
    return ROOM_ID.test(id) && existsSync(this.file(id));
  }

  /** Ids of every stored room. */
  ids(): string[] {
    return readdirSync(this.dir)
      .filter((n) => n.endsWith('.json'))
      .map((n) => n.slice(0, -5))
      .filter((id) => ROOM_ID.test(id));
  }

  load(id: string): SavedRoom | null {
    if (!this.exists(id)) return null;
    try {
      const saved = JSON.parse(readFileSync(this.file(id), 'utf8')) as SavedRoom;
      if (saved?.version !== 1 || saved.id !== id || typeof saved.keyHash !== 'string' || !Array.isArray(saved.frames)) throw new Error('unknown format');
      return saved;
    } catch (err) {
      this.opts.log?.(`room ${id.slice(0, 8)}: cannot read its file (${err instanceof Error ? err.message : String(err)})`);
      return null;
    }
  }

  /** Writes a room soon (at most once per debounce interval); `save` is read when it is written. */
  schedule(id: string, save: () => SavedRoom): void {
    const p = this.pending.get(id);
    if (p) {
      p.save = save;
      return;
    }
    const timer = setTimeout(() => this.flush(id), this.debounceMs);
    this.pending.set(id, { timer, save });
  }

  /** Writes a pending room now (or every pending room). */
  flush(id?: string): void {
    for (const key of id === undefined ? [...this.pending.keys()] : [id]) {
      const p = this.pending.get(key);
      if (!p) continue;
      clearTimeout(p.timer);
      this.pending.delete(key);
      this.write(p.save());
    }
  }

  /** Forgets a pending write (a room that never got a city). */
  cancel(id: string): void {
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
  }

  write(saved: SavedRoom): void {
    const target = this.file(saved.id);
    const tmp = `${target}.${process.pid}.${Date.now().toString(36)}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(saved));
      renameSync(tmp, target);
    } catch (err) {
      rmSync(tmp, { force: true });
      this.opts.log?.(`room ${saved.id.slice(0, 8)}: write failed (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  /** Deletes rooms without activity for `maxAgeMs`, and stray temporary files. Returns how many rooms went. */
  deleteStale(maxAgeMs: number, now: number = Date.now()): number {
    let n = 0;
    for (const name of readdirSync(this.dir)) {
      const p = join(this.dir, name);
      if (name.endsWith('.tmp')) {
        rmSync(p, { force: true });
        continue;
      }
      if (!name.endsWith('.json')) continue;
      let activeAt = statSync(p).mtimeMs;
      try {
        const saved = JSON.parse(readFileSync(p, 'utf8')) as Partial<SavedRoom>;
        if (typeof saved.activeAt === 'number') activeAt = saved.activeAt;
      } catch {
        // unreadable: judged by the file's time
      }
      if (now - activeAt > maxAgeMs) {
        rmSync(p, { force: true });
        n++;
      }
    }
    return n;
  }

  /** Writes everything pending (shutdown). */
  close(): void {
    this.flush();
  }
}
