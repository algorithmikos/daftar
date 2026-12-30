import type { DaftarDB } from './db';

/**
 * Notices when the browser replaces Daftar's database with an empty one (it does this,
 * without asking, when it finds the database damaged, for example after a crash).
 * The database carries a random id in meta. A note kept outside it, in extension storage,
 * remembers that id and how many records it held. A different id means a new database:
 * if the old one held records, they are reported as lost so the manager can offer a restore.
 * Emptying Daftar by hand keeps the same id, so it is never reported.
 */
export interface Seen { db: string; records: number; at: number }
export interface Lost { records: number; at: number }
export interface Notes { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }

export const recordCount = async (db: DaftarDB) =>
  (await Promise.all([db.bookmarks.count(), db.session_tabs.count(), db.later_items.count(), db.sessions.count(), db.folders.count()]))
    .reduce((a, b) => a + b, 0);

export async function watchDatabase(db: DaftarDB, notes: Notes, now = Date.now()) {
  let id = (await db.meta.get('db_id'))?.value as string | undefined;
  if (!id) { id = crypto.randomUUID(); await db.meta.put({ key: 'db_id', value: id }); }
  const seen = await notes.get('seen') as Seen | undefined;
  if (seen && seen.db !== id && seen.records > 0 && !await notes.get('lost')) await notes.set('lost', { records: seen.records, at: seen.at } satisfies Lost);
  const records = await recordCount(db);
  // Written when anything changes, and at least hourly so the date stays close to the last good state.
  if (seen?.db !== id || seen.records !== records || now - seen.at > 3_600_000) await notes.set('seen', { db: id, records, at: now } satisfies Seen);
}

/** Extension storage, which the browser keeps apart from the database. */
export const extensionNotes: Notes = {
  get: async key => (await browser.storage.local.get(key))[key],
  set: (key, value) => browser.storage.local.set({ [key]: value }),
};
