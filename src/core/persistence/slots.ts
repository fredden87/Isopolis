/** Named save slots in IndexedDB (client side). */
import type { SaveData, SaveMeta } from './save';

export interface SlotInfo {
  slot: string;
  meta: SaveMeta;
}

const DB_NAME = 'isopolis';
const STORE = 'saves';
export const AUTOSAVE_SLOT = 'Autosave';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export class SaveSlots {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory | undefined = globalThis.indexedDB) {}

  private open(): Promise<IDBDatabase> {
    if (!this.factory) return Promise.reject(new Error('Saving is unavailable in this browser'));
    if (!this.db) {
      const req = this.factory.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'slot' });
      };
      this.db = request(req);
    }
    return this.db;
  }

  async list(): Promise<SlotInfo[]> {
    const db = await this.open();
    const rows = (await request(db.transaction(STORE, 'readonly').objectStore(STORE).getAll())) as Array<{
      slot: string;
      save: SaveData;
    }>;
    return rows
      .map((r) => ({ slot: r.slot, meta: r.save.meta }))
      .sort((a, b) => b.meta.savedAt - a.meta.savedAt);
  }

  async write(slot: string, save: SaveData): Promise<void> {
    const db = await this.open();
    save.meta.savedAt = Date.now();
    const tx = db.transaction(STORE, 'readwrite');
    await request(tx.objectStore(STORE).put({ slot, save }));
  }

  async read(slot: string): Promise<SaveData | null> {
    const db = await this.open();
    const row = (await request(db.transaction(STORE, 'readonly').objectStore(STORE).get(slot))) as
      | { slot: string; save: SaveData }
      | undefined;
    return row?.save ?? null;
  }

  async remove(slot: string): Promise<void> {
    const db = await this.open();
    await request(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(slot));
  }
}
