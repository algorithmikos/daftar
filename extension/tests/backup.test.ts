import 'fake-indexeddb/auto';
import { expect, test } from 'vitest';
import { backupName, backupSettings, isDue, oldBackups, runBackup } from '../lib/backup';
import { newBackupKey, openBackup } from '../lib/backup-key';
import { importAll } from '../lib/cleanup';
import { DaftarDB } from '../lib/db';
import * as s from '../lib/store';

test('an encrypted backup hides its content and restores into an empty Daftar', async () => {
  const db = new DaftarDB('b1'), files: Record<string, string> = {};
  const save = async (n: string, c: string) => { files[n] = c; };
  expect(await runBackup(db, save)).toBe(false); // off
  await db.meta.put({ key: 'backup', value: await newBackupKey('correct horse battery') });
  expect(await runBackup(db, save)).toBe(false); // empty
  expect(files).toEqual({});
  await s.saveBookmark(db, { url: 'https://a.com/', title: 'لا تصالح', folder_id: await s.ensureFolderPath(db, 'شعر') });
  expect(await runBackup(db, save)).toBe(true);
  const file = files[backupName()]!;
  expect(file.includes('a.com')).toBe(false);
  await expect(openBackup(JSON.parse(file), 'the wrong password')).rejects.toThrow('Wrong password');
  const other = new DaftarDB('b2');
  await importAll(other, await openBackup(JSON.parse(file), 'correct horse battery'));
  expect(await other.bookmarks.toArray()).toEqual(await db.bookmarks.toArray());
});

test('a failed save is reported, stays due, and there are only seven names', async () => {
  const db = new DaftarDB('b3');
  await s.createFolder(db, 'x');
  await db.meta.put({ key: 'backup', value: {} });
  expect(await runBackup(db, async () => { throw new Error('disk full'); })).toBe(false);
  expect((await backupSettings(db))!.error).toContain('disk full');
  expect(isDue((await backupSettings(db))!)).toBe(true);
  await runBackup(db, async () => {});
  expect([(await backupSettings(db))!.error, isDue((await backupSettings(db))!)]).toEqual([null, false]);
  expect(backupName(new Date(2026, 0, 5))).toBe('Daftar/daftar-backup-2026-01-05.json');
  const files = Array.from({ length: 10 }, (_, i) => ({ id: i, filename: `/home/x/Downloads/${backupName(new Date(2026, 0, i + 1))}` }));
  files.push({ id: 99, filename: '/home/x/Downloads/Daftar/daftar-backup-tuesday.json' }, { id: 98, filename: '/home/x/Downloads/other.json' });
  expect(oldBackups(files)).toEqual([0, 1, 2]); // the three oldest days; files with other names are never touched
});

test('after a failed automatic backup, no retry happens until the next day', async () => {
  const { shouldAutoBackup } = await import('../lib/backup');
  const day = new Date(2026, 11, 4, 9), later = new Date(2026, 11, 4, 23), next = new Date(2026, 11, 5, 0, 1);
  const s = { last: new Date(2026, 11, 3).getTime(), failedAt: day.getTime() };
  expect([shouldAutoBackup(s, later), shouldAutoBackup(s, next), shouldAutoBackup({ last: s.last }, later)]).toEqual([false, true, true]);
});

test('a weekly backup is due again 7 calendar days later', () => {
  const last = new Date(2026, 11, 3, 23, 50).getTime();
  expect(isDue({ last, every: 'week' }, new Date(2026, 11, 9, 23))).toBe(false);
  expect(isDue({ last, every: 'week' }, new Date(2026, 11, 10, 0, 5))).toBe(true);
  expect(isDue({ last }, new Date(2026, 11, 4, 0, 5))).toBe(true);
});

test('a backup remembers the server and sync ID, never the keys, and a restore offers them to Connect', async () => {
  const db = new DaftarDB('b9');
  await s.createFolder(db, 'x');
  await db.meta.put({ key: 'sync', value: { url: 'https://d.example', id: 'a'.repeat(32), device: 'PC', auth: 'SECRET', enc: 'SECRET' } });
  const file = await s.exportAll(db);
  expect(file.server).toEqual({ url: 'https://d.example', id: 'a'.repeat(32), device: 'PC' });
  expect(JSON.stringify(file)).not.toContain('SECRET');
  const other = new DaftarDB('b10');
  await importAll(other, JSON.parse(JSON.stringify(file)));
  expect((await other.meta.get('server_hint'))?.value).toEqual(file.server);
  await importAll(db, JSON.parse(JSON.stringify(file))); // already connected: nothing to offer
  expect(await db.meta.get('server_hint')).toBeUndefined();
});

test('backups are written into the chosen folder, which keeps 7 days and nothing else is touched', async () => {
  const { saveToFolder, NEEDS_OK } = await import('../lib/backup');
  const files = new Map<string, string>([['notes.txt', 'mine'], ['daftar-backup-monday.json', 'old style']]);
  for (let d = 1; d <= 8; d++) files.set(`daftar-backup-2026-01-0${d}.json`, 'x');
  let permission: PermissionState = 'granted';
  const dir: any = {
    queryPermission: async () => permission,
    getFileHandle: async (n: string) => ({ createWritable: async () => { let c = ''; return { write: async (x: string) => { c += x; }, close: async () => { files.set(n, c); } }; } }),
    keys: async function* () { yield* [...files.keys()]; },
    removeEntry: async (n: string) => { files.delete(n); },
  };
  await saveToFolder(dir, 'daftar-backup-2026-01-09.json', 'today');
  expect(files.get('daftar-backup-2026-01-09.json')).toBe('today');
  expect([...files.keys()].filter(n => /\d{4}-/.test(n)).sort()[0]).toBe('daftar-backup-2026-01-03.json');
  expect(files.has('notes.txt') && files.has('daftar-backup-monday.json')).toBe(true);
  permission = 'prompt';
  await expect(saveToFolder(dir, 'daftar-backup-2026-01-10.json', 'x')).rejects.toThrow(NEEDS_OK);
});
