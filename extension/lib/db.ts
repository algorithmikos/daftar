import Dexie, { type Table } from 'dexie';

export interface Base { id: string; created_at: number; updated_at: number; deleted_at: number | null; rev: number | null }
export interface Folder extends Base { parent_id: string | null; name: string; position: number }
export interface Bookmark extends Base { folder_id: string | null; url: string; title: string; tags: string[] }
export interface Session extends Base { name: string; color: string; default_folder_id: string | null; open_on?: string | null }
export interface SessionTab extends Base { session_id: string; url: string; title: string; position: number }
export interface LaterItem extends Base { url: string; title: string; expires_at: number; archived_at: number | null }
export interface Meta { key: string; value: unknown }

export class DaftarDB extends Dexie {
  folders!: Table<Folder, string>;
  bookmarks!: Table<Bookmark, string>;
  sessions!: Table<Session, string>;
  session_tabs!: Table<SessionTab, string>;
  later_items!: Table<LaterItem, string>;
  meta!: Table<Meta, string>; // this device only, never synced
  constructor(name = 'daftar') {
    super(name);
    this.version(1).stores({
      folders: 'id, parent_id, updated_at',
      bookmarks: 'id, folder_id, url, updated_at, *tags',
      sessions: 'id, updated_at',
      session_tabs: 'id, session_id, updated_at',
      meta: 'key',
    });
    this.version(2).stores({ later_items: 'id, url, updated_at' });
  }
}

export const base = (): Base => {
  const now = Date.now();
  return { id: crypto.randomUUID(), created_at: now, updated_at: now, deleted_at: null, rev: null };
};
// rev returns to null on every edit, which marks the record as unsynced.
export const touched = () => ({ updated_at: Date.now(), rev: null });
