// @vitest-environment node
import 'fake-indexeddb/auto';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { DaftarDB } from '../lib/db';
import * as s from '../lib/store';
import { startSession, switchSession, type TabsApi } from '../lib/switch';
import { seal, unseal } from '../lib/seal';
import { createInvite, createLibrary, joinLibrary } from '../lib/connect';
import { checkAddress, config, connect, syncOnce, type SyncConfig } from '../lib/sync';

const bin = new URL('../../server/target/release/daftar-server', import.meta.url).pathname;
const env = { ...process.env, DAFTAR_DB: mkdtempSync(tmpdir() + '/daftar-') + '/t.sqlite', DAFTAR_LISTEN: '127.0.0.1:17421', DAFTAR_SETUP: 'one-time-setup' };
let server: ChildProcess;
const URL_ = 'http://127.0.0.1:17421', PASS = 'correct horse battery';
let owner: SyncConfig | undefined;
const create = async (db: DaftarDB, device: string) => { const c = await createLibrary(URL_, owner ? await createInvite(owner) : 'one-time-setup', PASS, device); owner ??= c; await connect(db, c); return c.id; };
const join = async (db: DaftarDB, id: string, device: string) => connect(db, await joinLibrary(URL_, id, PASS, device));
beforeAll(async () => {
  server = spawn(bin, { env });
  for (let i = 0; i < 50; i++) { if (await fetch('http://127.0.0.1:17421/health').then(r => r.ok, () => false)) return; await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
afterAll(() => { server.kill(); });
const tick = () => new Promise(r => setTimeout(r, 5));
const api = (urls: string[]): TabsApi => ({ list: async () => urls.map((url, id) => ({ id, url, title: url, pinned: false, incognito: false })), open: async () => {}, close: async () => {} });

test('two devices share everything, the latest edit wins, and takeover stops the other device', async () => {
  const pc = new DaftarDB('pc'), lap = new DaftarDB('lap');
  const ui = await s.ensureFolderPath(pc, 'dev/ui');
  const id = await s.saveBookmark(pc, { url: 'https://a.com/', title: 'A', folder_id: ui });
  const m = await startSession(pc, api(['https://m.com/']), 1, 'Magnolia'); // open before sync is set up
  for (let i = 0; i < 1200; i++) await s.saveLater(pc, { url: 'https://l.com/' + i, title: 'L' });
  await expect(createLibrary(URL_, 'guess', PASS, 'x')).rejects.toThrow('already used');
  const sync = await create(pc, 'pc'); await join(lap, sync, 'laptop');
  await expect(joinLibrary(URL_, sync, 'the wrong password', 'x')).rejects.toThrow('Wrong sync ID or password');
  await syncOnce(pc); await syncOnce(lap);
  expect([await lap.folders.count(), await lap.later_items.count(), (await s.tabsOf(lap, m.id)).length]).toEqual([2, 1200, 1]);
  expect(await pc.later_items.filter(x => x.rev === null).count()).toBe(0);

  await lap.bookmarks.update(id, { title: 'older', updated_at: Date.now(), rev: null }); await tick();
  await pc.bookmarks.update(id, { title: 'newer', updated_at: Date.now(), rev: null });
  await syncOnce(pc); await syncOnce(lap); await syncOnce(pc);
  expect([(await pc.bookmarks.get(id))!.title, (await lap.bookmarks.get(id))!.title]).toEqual(['newer', 'newer']);

  await expect(switchSession(lap, api([]), 5, m.id)).rejects.toThrow('open on pc');
  expect((await switchSession(lap, api([]), 5, m.id, true)).opened).toBe(1);
  await syncOnce(lap); await syncOnce(pc);
  expect(await pc.meta.get('active_session')).toBeUndefined();
  expect((await pc.sessions.get(m.id))!.open_on).toBe('laptop');

  await tick(); await lap.bookmarks.update(id, { deleted_at: Date.now(), updated_at: Date.now(), rev: null });
  await syncOnce(lap); await syncOnce(pc);
  expect((await pc.bookmarks.get(id))!.deleted_at).not.toBeNull();
}, 30_000);

test('an edit made while a sync is in flight is not lost', async () => {
  const d = new DaftarDB('flight');
  const id = await s.saveBookmark(d, { url: 'https://f.com/', title: 'first', folder_id: null });
  await create(d, 'flight');
  await syncOnce(d, async (u, o) => { const r = await fetch(u, o); await tick(); await d.bookmarks.update(id, { title: 'second', updated_at: Date.now(), rev: null }); return r; });
  expect((await d.bookmarks.get(id))!.title).toBe('second');
  await syncOnce(d);
  expect(await d.bookmarks.get(id)).toMatchObject({ title: 'second', rev: expect.any(Number) });
});

test('an unreachable server changes nothing here, and unsafe addresses are refused', async () => {
  const d = new DaftarDB('offline');
  await s.saveBookmark(d, { url: 'https://r.com/', title: 'R', folder_id: null });
  await create(d, 'offline');
  await expect(syncOnce(d, async () => { throw new TypeError('offline'); })).rejects.toThrow('cannot be reached');
  expect(await d.bookmarks.filter(x => x.rev === null).count()).toBe(1);
  for (const bad of ['http://example.com', 'http://100.200.0.1:7420']) expect(() => checkAddress(bad)).toThrow('Plain http');
  expect(checkAddress('http://100.75.0.1:7420/')).toBe('http://100.75.0.1:7420');
  expect(checkAddress('https://example.com/daftar/')).toBe('https://example.com/daftar');
});

test('the server file holds nothing readable, and altered records are refused', async () => {
  const d = new DaftarDB('secret');
  await s.saveBookmark(d, { url: 'https://very-secret-site.com/', title: 'Very secret title', folder_id: await s.ensureFolderPath(d, 'hiddenfolder') });
  const id = await create(d, 'secretdevice'); await syncOnce(d);
  const { readFileSync, existsSync } = await import('node:fs');
  const disk = ['', '-wal'].map(x => env.DAFTAR_DB + x).filter(existsSync).map(f => readFileSync(f).toString('latin1')).join('');
  expect(disk.length).toBeGreaterThan(1000);
  for (const word of ['very-secret', 'Very secret', 'hiddenfolder', 'secretdevice', 'bookmarks', PASS, id, (await config(d))!.auth]) expect(disk.includes(word), word).toBe(false);
  const c = (await config(d))!, r = (await d.bookmarks.toArray())[0]!, good = await seal(c, 'bookmarks', r);
  expect((await unseal(c, good)).record.url).toBe(r.url);
  await expect(unseal(c, { ...good, updated_at: good.updated_at + 1 })).rejects.toThrow('altered');
  await expect(unseal(c, { ...good, id: 'a'.repeat(64) })).rejects.toThrow('altered');
});

test('two valid folder moves that form a loop are repaired the same way everywhere', async () => {
  const a = new DaftarDB('loopa'), b = new DaftarDB('loopb');
  const x = await s.createFolder(a, 'x'), y = await s.createFolder(a, 'y');
  const id = await create(a, 'a'); await join(b, id, 'b'); await syncOnce(a); await syncOnce(b); await tick();
  await s.moveFolder(a, x.id, y.id); await s.moveFolder(b, y.id, x.id);
  for (let i = 0; i < 3; i++) { await syncOnce(a); await tick(); await syncOnce(b); await tick(); }
  const shape = async (d: DaftarDB) => (await d.folders.toArray()).map(f => [f.id, f.parent_id]).sort();
  expect(await shape(a)).toEqual(await shape(b));
  expect((await shape(a)).filter(f => f[1] === null).length).toBe(1);
});

test('only the owner can invite, and each code works once', async () => {
  const member = await createLibrary(URL_, await createInvite(owner!), PASS, 'friend');
  expect([owner!.owner, member.owner]).toEqual([true, false]);
  await expect(createInvite(member)).rejects.toThrow('Only the server');
  await expect(createLibrary(URL_, 'one-time-setup', PASS, 'x')).rejects.toThrow('already used');
  const code = await createInvite(owner!);
  const tries = await Promise.allSettled([createLibrary(URL_, code, PASS, 'one'), createLibrary(URL_, code, PASS, 'two')]);
  expect(tries.map(t => t.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect((await joinLibrary(URL_, owner!.id, PASS, 'second')).owner).toBe(true);
});
