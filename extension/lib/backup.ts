import type { DaftarDB } from './db';
import { exportAll } from './store';
import { recordCount } from './guard';

/** dir: the folder chosen in Daftar, written to directly. Without it (set up before 0.9.5) backups go through the browser's downloads. */
/** to: where backups go, a file (the default) or Google Drive. */
export interface BackupSettings { key?: CryptoKey; salt?: string; to?: 'file' | 'drive'; account?: string; dir?: FileSystemDirectoryHandle; every?: 'day' | 'week'; last?: number; error?: string | null; failedAt?: number }
const text = new TextEncoder();
export const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
export const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export const backupSettings = async (db: DaftarDB) => (await db.meta.get('backup'))?.value as BackupSettings | undefined;
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/**
 * One file per day, named by its date. A new name each day means the browser never finds a file
 * in the way: overwriting one made it ask where to save and whether to replace it.
 */
export const backupName = (now = new Date()) => `Daftar/daftar-backup-${day(now)}.json`;
export const BACKUP_FILE = /daftar-backup-(\d{4}-\d{2}-\d{2})\.json$/;
export const KEEP_DAYS = 7;
/** Saved files to delete: those of the newest KEEP_DAYS days stay. */
export function oldBackups(files: { id: number; filename: string }[]) {
  const dates = [...new Set(files.map(f => f.filename.match(BACKUP_FILE)?.[1]).filter(Boolean))].sort().reverse().slice(0, KEEP_DAYS);
  return files.filter(f => { const d = f.filename.match(BACKUP_FILE)?.[1]; return d && !dates.includes(d); }).map(f => f.id);
}
const dayNumber = (d: Date) => Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86_400_000);
/** Counted in calendar days, so a daily backup is due again after midnight and a weekly one on the same weekday. */
export const isDue = (s: BackupSettings, now = new Date()) => !s.last || dayNumber(now) - dayNumber(new Date(s.last)) >= (s.every === 'week' ? 7 : 1);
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
    if (!await recordCount(db)) return false;
    await save(backupName(), await backupContent(db, s));
    result = { last: Date.now(), error: null, failedAt: undefined };
  } catch (e) { result = { error: `Backup failed: ${(e as Error).message}`, failedAt: Date.now() }; }
  // Read again: the settings may have changed while the file was being written.
  const now = await backupSettings(db);
  if (now) await db.meta.put({ key: 'backup', value: { ...now, ...result } });
  return !result.error;
}

export const NEEDS_OK = 'Daftar needs your OK to keep saving backups in the folder you chose. Press Allow.';
/** Writes straight into the chosen folder, so the browser's "Ask where to save" setting never applies. */
export async function saveToFolder(dir: FileSystemDirectoryHandle, name: string, content: string) {
  if (await dir.queryPermission({ mode: 'readwrite' }) !== 'granted') throw new Error(NEEDS_OK);
  const file = await dir.getFileHandle(name, { create: true });
  const out = await file.createWritable();
  await out.write(content);
  await out.close(); // the file is replaced only here, once it is completely written
  const files: { id: number; filename: string }[] = [], names: string[] = [];
  for await (const n of (dir as any).keys() as AsyncIterable<string>) if (BACKUP_FILE.test(n)) files.push({ id: names.push(n) - 1, filename: n });
  for (const i of oldBackups(files)) await dir.removeEntry(names[i]!).catch(() => {});
}

// Chromium has these, but TypeScript's DOM types do not list them yet.
declare global {
  interface FileSystemHandle {
    queryPermission(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
    requestPermission(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  }
}
