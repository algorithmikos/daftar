import type { DaftarDB } from './db';
import { exportAll } from './store';

export interface BackupSettings { key?: CryptoKey; salt?: string; last?: number; error?: string | null; failedAt?: number }
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const text = new TextEncoder();
export const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
export const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export const backupSettings = async (db: DaftarDB) => (await db.meta.get('backup'))?.value as BackupSettings | undefined;
/** One file per weekday, so there are never more than seven. */
export const backupName = (now = new Date()) => `Daftar/daftar-backup-${DAYS[now.getDay()]}.json`;
export const isDue = (s: BackupSettings, now = new Date()) => !s.last || new Date(s.last).toDateString() !== now.toDateString();
/** Automatic backups try once a day: a failed try (the browser may have asked where to save) is not repeated until tomorrow. */
export const shouldAutoBackup = (s: BackupSettings, now = new Date()) =>
  isDue(s, now) && (!s.failedAt || new Date(s.failedAt).toDateString() !== now.toDateString());

export async function backupContent(db: DaftarDB, s: BackupSettings) {
  const plain = JSON.stringify(await exportAll(db), null, s.key ? 0 : 2);
  if (!s.key) return plain;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, s.key, text.encode(plain)));
  return JSON.stringify({ format: 'daftar-encrypted', version: 1, salt: s.salt, iv: b64(iv), data: b64(data) });
}

/** Saves today's file. "save" resolves only once the file is completely written. */
export async function runBackup(db: DaftarDB, save: (name: string, content: string) => Promise<void>) {
  const s = await backupSettings(db);
  if (!s) return false;
  let result: Partial<BackupSettings>;
  try {
    // An empty Daftar must never replace a good backup.
    const counts = await Promise.all([db.bookmarks.count(), db.session_tabs.count(), db.later_items.count(), db.sessions.count(), db.folders.count()]);
    if (!counts.some(Boolean)) return false;
    await save(backupName(), await backupContent(db, s));
    result = { last: Date.now(), error: null, failedAt: undefined };
  } catch (e) { result = { error: `Backup failed: ${(e as Error).message}`, failedAt: Date.now() }; }
  // Read again: the settings may have changed while the file was being written.
  const now = await backupSettings(db);
  if (now) await db.meta.put({ key: 'backup', value: { ...now, ...result } });
  return !result.error;
}
