import 'fake-indexeddb/auto';
import { beforeEach, expect, test } from 'vitest';
import { DaftarDB } from '../lib/db';
import { endSession, importAll, staleTabs, sweep } from '../lib/cleanup';
import { importBrowser } from '../lib/browser-bookmarks';
import { commands, type Context } from '../lib/commands';
import { menuItems, runMenu } from '../lib/menus';
import * as s from '../lib/store';
import { startSession, switchSession, windowHolding, type LiveTab, type TabsApi } from '../lib/switch';

let db: DaftarDB, n = 0;
beforeEach(() => { db = new DaftarDB('t' + n++); });
const tab = (id: number, url: string, x: Partial<LiveTab> = {}): LiveTab => ({ id, url, title: url, pinned: false, incognito: false, ...x });
function fake(tabs: LiveTab[], onOpen?: () => void) {
  let id = 100; const log: string[] = [];
  const api: TabsApi = {
    list: async () => tabs.map(t => ({ ...t })),
    open: async (_w, url) => { onOpen?.(); log.push('open'); tabs.push(tab(id++, url ?? 'chrome://newtab/')); },
    close: async ids => { log.push('close'); for (const i of ids) tabs.splice(tabs.findIndex(t => t.id === i), 1); },
  };
  return { api, tabs, log, urls: () => tabs.map(t => t.url) };
}

test('folder paths are reused, and cycles are refused', async () => {
  const icons = await s.ensureFolderPath(db, 'dev/ui/icons');
  expect(await s.ensureFolderPath(db, 'Dev / UI/icons')).toBe(icons);
  expect(await db.folders.count()).toBe(3);
  const dev = (await db.folders.filter(f => f.name === 'dev').first())!;
  await expect(s.moveFolder(db, dev.id, icons)).rejects.toThrow('into itself');
  await expect(s.moveFolder(db, dev.id, dev.id)).rejects.toThrow('into itself');
});

test('saving a bookmark twice in one folder keeps one', async () => {
  const b = { url: 'https://a.com/', title: 'A', folder_id: null };
  expect(await s.saveBookmark(db, b)).toBe(await s.saveBookmark(db, { ...b, title: 'B' }));
  expect((await db.bookmarks.toArray()).map(x => x.title)).toEqual(['B']);
});

test('switching there and back restores tabs, keeps pinned and protected ones', async () => {
  const a = await s.createSession(db, 'A'), b = await s.createSession(db, 'B');
  await db.meta.bulkPut([{ key: 'active_session', value: a.id }, { key: 'active_window', value: 1 }, { key: 'never_close', value: ['wp.com'] }]);
  await s.saveSessionTabs(db, b.id, [{ url: 'https://b.com/', title: 'b' }]);
  const f = fake([tab(1, 'https://mail.com/', { pinned: true }), tab(2, 'https://a.com/'), tab(3, 'https://x.wp.com/edit'), tab(4, 'https://a.com/')]);
  await switchSession(db, f.api, 1, b.id);
  expect(f.urls()).toEqual(['https://mail.com/', 'https://x.wp.com/edit', 'https://b.com/']);
  expect(f.log).toEqual(['open', 'close']);
  await switchSession(db, f.api, 1, a.id);
  expect(f.urls()).toEqual(['https://mail.com/', 'https://x.wp.com/edit', 'https://a.com/']);
});

test('first switch keeps loose tabs in an Unsorted session', async () => {
  const b = await s.createSession(db, 'B');
  const f = fake([tab(1, 'https://loose.com/')]);
  const r = await switchSession(db, f.api, 1, b.id);
  expect((await s.tabsOf(db, r.from!)).map(t => t.url)).toEqual(['https://loose.com/']);
  expect(f.urls()).toEqual(['chrome://newtab/']);
});

test('a failed open closes nothing', async () => {
  const b = await s.createSession(db, 'B');
  const f = fake([tab(1, 'https://a.com/')], () => { throw new Error('boom'); });
  await expect(switchSession(db, f.api, 1, b.id)).rejects.toThrow('boom');
  expect(f.urls()).toEqual(['https://a.com/']);
});

test('a tab that navigates during the switch stays open', async () => {
  const b = await s.createSession(db, 'B');
  const tabs = [tab(1, 'https://a.com/')];
  const f = fake(tabs, () => { tabs[0]!.url = 'https://a.com/new'; });
  await switchSession(db, f.api, 1, b.id);
  expect(f.urls()).toContain('https://a.com/new');
});

test('a different window, as after a restart, never overwrites the active session', async () => {
  const a = await s.createSession(db, 'A'), b = await s.createSession(db, 'B');
  await s.saveSessionTabs(db, a.id, [{ url: 'https://a.com/', title: 'a' }]);
  await db.meta.bulkPut([{ key: 'active_session', value: a.id }, { key: 'active_window', value: 1 }]);
  const r = await switchSession(db, fake([tab(1, 'https://other.com/')]).api, 2, b.id);
  expect((await s.tabsOf(db, a.id)).map(t => t.url)).toEqual(['https://a.com/']);
  expect((await s.tabsOf(db, r.from!)).map(t => t.url)).toEqual(['https://other.com/']);
});

test('deleting a folder keeps its bookmarks, and undo restores everything', async () => {
  const ui = await s.ensureFolderPath(db, 'dev/ui');
  const dev = (await db.folders.filter(f => f.name === 'dev').first())!;
  const id = await s.saveBookmark(db, { url: 'https://a.com/', title: 'A', folder_id: ui });
  const undo = await s.deleteFolder(db, dev.id);
  expect(await db.folders.filter(f => !f.deleted_at).count()).toBe(0);
  expect((await db.bookmarks.get(id))!.folder_id).toBeNull();
  await undo();
  expect(await db.folders.filter(f => !f.deleted_at).count()).toBe(2);
  expect((await db.bookmarks.get(id))!.folder_id).toBe(ui);
});

test('autosave resumes only in a window holding the whole session', () => {
  const w = [{ id: 7, tabs: [tab(1, 'https://a.com/')] }, { id: 8, tabs: [tab(2, 'https://a.com/'), tab(3, 'https://b.com/'), tab(4, 'https://c.com/')] }];
  expect(windowHolding(['https://a.com/', 'https://b.com/'], w, [])).toBe(8);
  expect(windowHolding(['https://z.com/'], w, [])).toBeUndefined();
  expect(windowHolding([], w, [])).toBeUndefined();
});

test('site list accepts addresses and bare names', () => {
  expect(s.parseSites('https://www.magnolia.com/wp-admin, example.org magnolia.com')).toEqual(['magnolia.com', 'example.org']);
});

test('tab menu nests folders and hides the open session', async () => {
  const ui = await s.ensureFolderPath(db, 'dev/R&D');
  const a = await s.createSession(db, 'A'), b = await s.createSession(db, 'B');
  await db.meta.put({ key: 'active_session', value: a.id });
  const items = await menuItems(db), dev = (await db.folders.filter(f => f.name === 'dev').first())!;
  expect(items.find(i => i.id === 'folder:' + ui)).toMatchObject({ title: 'R&&D', parentId: 'sub:' + dev.id });
  expect(items.filter(i => i.id.startsWith('session:')).map(i => i.id)).toEqual(['session:' + b.id]);
});

test('tab menu saves before closing, and never closes pinned tabs', async () => {
  const b = await s.createSession(db, 'B');
  const tabs = [tab(1, 'https://a.com/'), tab(2, 'https://p.com/', { pinned: true })];
  expect(await runMenu(db, 'session:' + b.id, tabs)).toEqual([1]);
  expect((await s.tabsOf(db, b.id)).map(t => t.url)).toEqual(['https://a.com/', 'https://p.com/']);
  expect(await runMenu(db, 'save', tabs)).toEqual([]);
  expect(await db.bookmarks.count()).toBe(2);
  await expect(runMenu(db, 'session:' + b.id, [tab(3, 'chrome://settings/')])).rejects.toThrow('Browser pages');
});

test('later items archive after 14 days, and saving again restarts the clock', async () => {
  const id = await s.saveLater(db, { url: 'https://a.com/', title: 'A' });
  const x = (await db.later_items.get(id))!;
  expect([s.daysLeft(x), s.isArchived(x), s.isArchived(x, Date.now() + 15 * 86_400_000)]).toEqual([14, false, true]);
  await db.later_items.update(id, { expires_at: 1 });
  expect(await s.saveLater(db, { url: 'https://a.com/', title: 'A' })).toBe(id);
  expect(s.isArchived((await db.later_items.get(id))!)).toBe(false);
  expect(await runMenu(db, 'later', [tab(1, 'https://b.com/'), tab(2, 'https://p.com/', { pinned: true })])).toEqual([1]);
});

test('starting a session from open tabs saves them and closes nothing', async () => {
  const f = fake([tab(1, 'https://a.com/'), tab(2, 'https://mail.com/', { pinned: true })]);
  const r = await startSession(db, f.api, 1, 'Magnolia');
  expect([r.saved, f.tabs.length, (await db.meta.get('active_session'))!.value]).toEqual([1, 2, r.id]);
});

test('ending a session saves each choice, then closes only reviewed tabs', async () => {
  const a = await s.createSession(db, 'A');
  await db.meta.bulkPut([{ key: 'active_session', value: a.id }, { key: 'active_window', value: 1 }]);
  const f = fake([tab(1, 'https://b.com/'), tab(2, 'https://l.com/'), tab(3, 'https://d.com/'), tab(4, 'https://new.com/'), tab(5, 'https://d.com/', { pinned: true })]);
  const row = (x: string, choice: any) => ({ url: `https://${x}.com/`, title: x, choice });
  await endSession(db, f.api, a.id, [row('b', 'bookmark'), row('l', 'later'), row('d', 'drop')]);
  expect(f.tabs.map(t => t.id)).toEqual([4, 5]);
  expect((await db.bookmarks.toArray()).map(x => x.title)).toEqual(['b']);
  const later = await db.later_items.toArray();
  expect(Object.fromEntries(later.map(x => [x.title, s.isArchived(x)]))).toEqual({ l: false, d: true });
  expect(await db.meta.get('active_session')).toBeUndefined();
});

test('sweep takes only old, idle, unprotected tabs that have not changed', async () => {
  const old = { lastAccessed: Date.now() - 8 * 86_400_000 };
  const tabs: any[] = [tab(1, 'https://a.com/', old as any), tab(2, 'https://b.com/', { ...old, pinned: true } as any), tab(3, 'https://c.com/', { ...old, audible: true } as any),
    tab(4, 'https://d.com/', { ...old, active: true } as any), tab(5, 'https://e.com/', { lastAccessed: Date.now() } as any), tab(6, 'https://x.wp.com/', old as any), tab(7, 'https://moved.com/', old as any)];
  expect(staleTabs(tabs, ['wp.com']).map(t => t.id)).toEqual([1, 7]);
  const closed: number[] = [];
  await sweep(db, tabs, [{ id: 1, url: 'https://a.com/' }, { id: 5, url: 'https://e.com/' }, { id: 7, url: 'https://before.com/' }], async ids => closed.push(...ids));
  expect(closed).toEqual([1]);
  expect((await db.later_items.toArray()).map(x => x.url)).toEqual(['https://a.com/']);
});

test('an export restores into an empty Daftar, and bad files change nothing', async () => {
  await s.saveBookmark(db, { url: 'https://a.com/', title: 'A', folder_id: await s.ensureFolderPath(db, 'dev/ui') });
  await s.saveLater(db, { url: 'https://l.com/', title: 'L' });
  const file = JSON.parse(JSON.stringify(await s.exportAll(db)));
  const other = new DaftarDB('import' + n++);
  expect(await importAll(other, file)).toBe(4);
  expect(await importAll(other, file)).toBe(0);
  expect(await other.bookmarks.toArray()).toEqual(await db.bookmarks.toArray());
  file.folders[0].parent_id = file.folders[1].id; file.folders[1].parent_id = file.folders[0].id;
  file.folders.forEach((f: any) => { f.updated_at += 1000; });
  await expect(importAll(other, file)).rejects.toThrow('inside itself');
  expect((await other.folders.toArray()).filter(f => f.parent_id === null).length).toBe(1);
  await expect(importAll(other, { format: 'daftar', version: 1, bookmarks: [{ id: 'x' }] })).rejects.toThrow('damaged');
});

test('the box puts the likeliest action first', async () => {
  const ui = await s.ensureFolderPath(db, 'dev/ui'); await s.ensureFolderPath(db, 'magnolia');
  const a = await s.createSession(db, 'Library'), m = await s.createSession(db, 'Magnolia');
  await s.saveBookmark(db, { url: 'https://tabler.io/icons', title: 'Tabler Icons', folder_id: ui });
  await s.saveBookmark(db, { url: 'https://aldiwan.net/1', title: 'لا تصالح - الديوان', folder_id: null });
  const c: Context = { folders: await db.folders.toArray(), sessions: [a, m], active: a.id, suggested: ui, pinned: false, bookmarks: await db.bookmarks.toArray(), later: [], tabs: [] };
  const labels = (q: string) => commands(c, q).map(x => x.label);
  expect(labels('')).toEqual(['Save in dev/ui', 'Save for later and close tab', 'Switch to Magnolia', 'End Library', 'Open Daftar']);
  expect(labels('mag').slice(0, 2)).toEqual(['Switch to Magnolia', 'Save in magnolia']);
  expect(labels('end')[0]).toBe('End Library');
  expect(labels('icons')[0]).toBe('Tabler Icons');
  expect(labels('الديوان')[0]).toBe('لا تصالح - الديوان');
  expect(labels('dev/new')[0]).toBe('Save in dev/new');
  expect(commands(c, 'ui #design')[0]).toMatchObject({ do: 'save', path: 'dev/ui', tags: ['design'] });
  expect(labels('Garden')).toEqual(['Save in Garden', 'Start session Garden']);
});

test('browser bookmarks keep their folders, never repeat, and can be undone', async () => {
  const dev = await s.ensureFolderPath(db, 'Dev');
  await s.saveBookmark(db, { url: 'https://have.com/', title: 'Mine', folder_id: null });
  const l = (url: string, title = url) => ({ url, title, dateAdded: 5 });
  const tree = [{ title: '', children: [
    { title: 'Bookmarks bar', children: [l('https://a.com/', 'A'), l('https://a.com/'), l('https://have.com/'), l('javascript:alert(1)'),
      { title: 'dev', children: [l('https://b.com/'), { title: 'UI/UX', children: [l('https://a.com/'), l('https://c.com/', '')] }] }, { title: 'Empty', children: [] }] },
    { title: 'Other bookmarks', children: [{ title: 'شعر', children: [l('https://d.com/')] }] },
  ] }];
  const r = await importBrowser(db, tree);
  expect(r).toMatchObject({ added: 5, folders: 2, existing: 2, skipped: 1 });
  const live = () => db.folders.filter(f => !f.deleted_at).toArray();
  expect((await live()).map(f => f.name).sort()).toEqual(['Dev', 'UI-UX', 'شعر']);
  expect(await db.bookmarks.where('url').equals('https://b.com/').first()).toMatchObject({ folder_id: dev, created_at: 5, rev: null });
  expect((await db.bookmarks.where('url').equals('https://c.com/').first())!.title).toBe('https://c.com/');
  expect((await importBrowser(db, tree)).added).toBe(0);
  // A folder used since the import survives the undo.
  const poetry = (await live()).find(f => f.name === 'شعر')!;
  await s.saveBookmark(db, { url: 'https://new.com/', title: 'New', folder_id: poetry.id });
  await r.undo();
  expect((await live()).map(f => f.name).sort()).toEqual(['Dev', 'شعر']);
  expect((await db.bookmarks.filter(b => !b.deleted_at).toArray()).map(b => b.title).sort()).toEqual(['Mine', 'New']);
});
