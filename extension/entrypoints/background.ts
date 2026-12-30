import type { Browser } from 'wxt/browser';
import { DaftarDB } from '../lib/db';
import { endSession, sweep } from '../lib/cleanup';
import { menuItems, runMenu } from '../lib/menus';
import { b64, BACKUP_FILE, backupSettings, oldBackups, runBackup, saveToFolder, shouldAutoBackup } from '../lib/backup';
import { config, syncOnce } from '../lib/sync';
import { extensionNotes, watchDatabase } from '../lib/guard';
import { drive, driveToken } from '../lib/drive';
import { saveSessionTabs, tabsOf } from '../lib/store';
import { ownedTabs, startSession, switchSession, windowHolding, type TabsApi } from '../lib/switch';

export default defineBackground(() => {
  const db = new DaftarDB();
  const api: TabsApi = {
    list: windowId => browser.tabs.query({ windowId }),
    open: (windowId, url, active) => browser.tabs.create({ windowId, url, active }),
    close: ids => browser.tabs.remove(ids),
  };

  // One job at a time, so an autosave never records a half-finished switch.
  let queue: Promise<unknown> = Promise.resolve();
  const run = <T>(job: () => Promise<T>): Promise<T> => {
    const next = queue.then(job);
    queue = next.catch(() => {});
    return next;
  };

  // Sync has its own lock: a slow network must never hold up a switch.
  let syncing: Promise<void> | null = null;
  const syncNow = () => syncing ??= (async () => {
    try {
      if (!await config(db)) return;
      await syncOnce(db);
      await db.meta.put({ key: 'sync_status', value: { at: Date.now(), error: null } });
      void rebuildMenus();
    } catch (e: any) { await db.meta.put({ key: 'sync_status', value: { at: Date.now(), error: String(e?.message ?? e) } }); }
    finally { syncing = null; }
  })();
  const ASKS = 'the save was cancelled. It is tried again at the next backup, or press Back up now.';
  async function saveFile(filename: string, content: string) {
    const { dir, to, account } = (await backupSettings(db)) ?? {};
    if (to === 'drive') return drive(await driveToken(false, account)).save(filename.split('/').pop()!, content);
    if (dir) return saveToFolder(dir, filename.split('/').pop()!, content);
    if (!browser.downloads) throw new Error('Daftar may not save files. Turn automatic backup off and on again.');
    const url = 'data:application/json;base64,' + b64(new TextEncoder().encode(content));
    const saved = await browser.downloads.search({ filenameRegex: BACKUP_FILE.source, exists: true });
    // A second backup on the same day replaces the first: it is deleted first, so there is never a file to overwrite.
    for (const d of saved.filter(d => d.filename.endsWith(filename.split('/').pop()!))) await browser.downloads.removeFile(d.id).catch(() => {});
    const id = await browser.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
    // Never leave a download behind: an abandoned one can sit in a "Save as" dialog and pile up.
    const stop = () => browser.downloads.cancel(id).catch(() => {});
    // Up to 10 minutes: the browser may be asking where to save, and the user needs time to answer.
    for (let i = 0; i < 1200; i++) {
      const [d] = await browser.downloads.search({ id });
      if (d?.state === 'complete') {
        // Only files Daftar saved are deleted, and only once today's is complete.
        for (const old of oldBackups(saved)) await browser.downloads.removeFile(old).catch(() => {});
        return;
      }
      if (d?.state === 'interrupted') throw new Error(d.error === 'USER_CANCELED' ? ASKS : `the file could not be saved (${d.error ?? 'unknown reason'})`);
      await new Promise(r => setTimeout(r, 500));
    }
    await stop();
    throw new Error('saving the file took too long');
  }
  let backing: Promise<unknown> | null = null;
  const backupNow = () => backing ??= runBackup(db, saveFile).finally(() => { backing = null; });
  // Checked on the sync alarm: a slower alarm of its own would restart each time the worker wakes.
  // The failure is stored, not kept in memory, so a waking worker never retries (and prompts) again.
  async function backupIfDue() {
    const s = await backupSettings(db);
    // Only while someone is using the browser: the browser may ask where to save, and that question must not wait for a person who is away.
    if (!s || !shouldAutoBackup(s) || await browser.idle.queryState(120) !== 'active') return;
    if (!(await browser.windows.getAll({ windowTypes: ['normal'] })).some(w => w.focused)) return;
    await backupNow();
  }
  let soon: ReturnType<typeof setTimeout> | undefined;
  const syncSoon = () => { clearTimeout(soon); soon = setTimeout(() => void syncNow(), 2000); };
  const watch = () => watchDatabase(db, extensionNotes).catch(e => console.error('Database check failed', e));
  void watch();
  void browser.alarms.create('sync', { periodInMinutes: 1 });
  browser.alarms.onAlarm.addListener(a => { if (a.name === 'sync') { void syncNow(); void backupIfDue(); void watch(); } });

  const rebuildMenus = () => run(async () => {
    const items = await menuItems(db);
    await browser.contextMenus.removeAll();
    for (const item of items) browser.contextMenus.create({ ...item, contexts: ['tab'] as any }, () => {
      if (browser.runtime.lastError) console.error('Menu item failed', item.id, browser.runtime.lastError.message);
    });
  }).catch(e => console.error('Menus failed', e));
  browser.runtime.onInstalled.addListener(() => void rebuildMenus());
  browser.runtime.onStartup.addListener(() => void rebuildMenus());

  const badge = async (ok: boolean, title: string) => {
    await browser.action.setBadgeBackgroundColor({ color: ok ? '#16877a' : '#c0503c' });
    await browser.action.setBadgeText({ text: ok ? '✓' : '!' });
    await browser.action.setTitle({ title });
    setTimeout(() => void browser.action.setBadgeText({ text: '' }), ok ? 1500 : 6000);
  };
  const openManager = async (hash = '') => {
    const url = browser.runtime.getURL('/manager.html');
    const old = (await browser.tabs.query({ currentWindow: true })).find(t => t.url?.split('#')[0] === url);
    if (old?.id != null) await browser.tabs.update(old.id, { active: true, ...(hash ? { url: url + hash } : {}) });
    else await browser.tabs.create({ url: url + hash });
  };
  const openUrl = async (url: string, windowId: number) => {
    const old = (await browser.tabs.query({ windowId })).find(t => t.url === url);
    if (old?.id != null) await browser.tabs.update(old.id, { active: true });
    else await browser.tabs.create({ url, windowId });
  };
  type Tab = Browser.tabs.Tab;
  async function actOn(id: string, picked: Tab[], windowId: number) {
    const closable = await runMenu(db, id, picked);
    if (closable.length) {
      const all = await browser.tabs.query({ windowId });
      // Closing the last tab would close the window.
      if (all.every(t => closable.includes(t.id!))) await browser.tabs.create({ windowId });
      // A tab that navigated since it was saved stays open.
      const saved = new Map(picked.map(t => [t.id, t.url]));
      await browser.tabs.remove(all.filter(t => closable.includes(t.id!) && saved.get(t.id) === t.url).map(t => t.id!));
    }
    syncSoon();
    await badge(true, 'Saved to Daftar');
  }
  browser.contextMenus.onClicked.addListener((info, tab) => {
    const id = String(info.menuItemId);
    if (!tab) return;
    void run(async () => {
      // Right-clicking one of several selected tabs acts on all of them.
      const picked = tab.highlighted ? await browser.tabs.query({ windowId: tab.windowId, highlighted: true }) : [tab];
      await actOn(id, picked, tab.windowId);
    }).catch(e => badge(false, `Not saved: ${e?.message ?? e}`));
  });

  browser.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id === browser.runtime.id && msg?.type === 'menus') { syncSoon(); return void rebuildMenus(); }
    if (sender.id === browser.runtime.id && msg?.type === 'backup') { void backupNow().then(() => reply({ ok: true })); return true; }
    if (sender.id === browser.runtime.id && msg?.type === 'sync') { void syncNow().then(() => reply({ ok: true })); return true; }
    if (sender.id !== browser.runtime.id || !['switch-session', 'start-session', 'end-session', 'sweep', 'later', 'open-url', 'manager'].includes(msg?.type)) return;
    run<unknown>(async () => msg.type === 'end-session' ? endSession(db, api, msg.sessionId, msg.rows)
      : msg.type === 'later' ? actOn('later', [await browser.tabs.get(msg.tabId)], msg.windowId)
      : msg.type === 'open-url' ? openUrl(msg.url, msg.windowId)
      : msg.type === 'manager' ? openManager(msg.hash)
      : msg.type === 'sweep' ? sweep(db, await browser.tabs.query({}), msg.tabs, api.close)
      : msg.type === 'start-session' ? startSession(db, api, msg.windowId, msg.name) : switchSession(db, api, msg.windowId, msg.sessionId, !!msg.takeover)).then(result => { void rebuildMenus(); syncSoon(); reply({ ok: true, result }); }, e => reply({ ok: false, error: String(e?.message ?? e) }));
    return true;
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const autosave = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(async () => {
      const id = (await db.meta.get('active_session'))?.value as string | undefined;
      let windowId = (await db.meta.get('active_window'))?.value as number | undefined;
      if (!id) return;
      const sites = ((await db.meta.get('never_close'))?.value as string[] | undefined) ?? [];
      const windows = (await browser.windows.getAll({ populate: true, windowTypes: ['normal'] }))
        .filter(w => w.id != null && !w.incognito).map(w => ({ id: w.id!, tabs: w.tabs ?? [] }));
      if (!windows.some(w => w.id === windowId)) {
        windowId = windowHolding((await tabsOf(db, id)).map(t => t.url), windows, sites);
        if (windowId == null) return;
        await db.meta.put({ key: 'active_window', value: windowId });
      }
      const tabs = windows.find(w => w.id === windowId)!.tabs;
      if (!tabs.length) return;
      await saveSessionTabs(db, id, ownedTabs(tabs, sites).map(t => ({ url: t.pendingUrl || t.url!, title: t.title || t.url! })));
      syncSoon();
    }).catch(e => console.error('Autosave failed', e)), 1000);
  };
  browser.tabs.onUpdated.addListener((_id, change) => { if (change.url || change.title || change.pinned !== undefined) autosave(); });
  browser.tabs.onMoved.addListener(autosave);
  browser.tabs.onAttached.addListener(autosave);
  browser.tabs.onDetached.addListener(autosave);
  browser.tabs.onRemoved.addListener((_id, info) => { if (!info.isWindowClosing) autosave(); });

  browser.commands.onCommand.addListener(cmd => {
    if (cmd === 'save-later') void run(async () => {
      const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab) await actOn('later', [tab], tab.windowId);
    }).catch(e => badge(false, `Not saved: ${e?.message ?? e}`));
    if (cmd === 'open-manager') void openManager();
  });
});
