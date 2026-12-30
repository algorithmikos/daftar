import type { DaftarDB, Folder, SessionTab } from './db';
import { base, touched } from './db';
import { saveBookmark, saveLater, suggestFolder } from './store';
import { isProtected, ownedTabs, type LiveTab, type TabsApi } from './switch';

export type Choice = 'bookmark' | 'later' | 'drop';
export interface Reviewed { url: string; title: string; choice: Choice }

/** Dropped tabs go straight to the Later archive. An item already in Later is left as it is. */
async function archive(db: DaftarDB, t: { url: string; title: string }) {
  return db.transaction('rw', db.later_items, async () => {
    const old = await db.later_items.where('url').equals(t.url).filter(x => !x.deleted_at).first();
    const now = Date.now();
    return old?.id ?? db.later_items.add({ ...base(), url: t.url, title: t.title, expires_at: now, archived_at: now });
  });
}

/** Saves every choice, verifies it, ends the session, and only then closes the reviewed tabs. */
export async function endSession(db: DaftarDB, api: TabsApi, id: string, rows: Reviewed[]) {
  const session = await db.sessions.get(id);
  if (!session || session.deleted_at) throw new Error('Session does not exist');
  for (const r of rows) {
    const ok = r.choice === 'bookmark'
      ? await db.bookmarks.get(await saveBookmark(db, { url: r.url, title: r.title, folder_id: session.default_folder_id ?? await suggestFolder(db, r.url) }))
      : await db.later_items.get(await (r.choice === 'later' ? saveLater(db, r) : archive(db, r)));
    if (!ok) throw new Error('A tab could not be verified after saving. Nothing was closed.');
  }
  const meta = async (k: string) => (await db.meta.get(k))?.value;
  const wasActive = await meta('active_session') === id, windowId = await meta('active_window') as number | undefined;
  await db.transaction('rw', db.sessions, db.meta, async () => {
    await db.sessions.update(id, { deleted_at: Date.now(), ...touched() });
    if (wasActive) await db.meta.bulkDelete(['active_session', 'active_window']);
  });
  if (!wasActive || windowId == null) return { closed: 0 };
  const live = await api.list(windowId).catch(() => [] as LiveTab[]);
  const urls = new Set(rows.map(r => r.url));
  const sites = (await meta('never_close') as string[] | undefined) ?? [];
  const ids = ownedTabs(live, sites).filter(t => urls.has(t.pendingUrl || t.url!)).map(t => t.id!);
  if (ids.length && ids.length === live.length) await api.open(windowId, undefined, true);
  if (ids.length) await api.close(ids);
  return { closed: ids.length };
}

export const STALE_DAYS = 7;
export interface SweepTab extends LiveTab { active?: boolean; audible?: boolean; lastAccessed?: number }
/** The visible tab of each window is never stale, so a sweep cannot close a window. */
export const staleTabs = <T extends SweepTab>(tabs: T[], sites: string[], now = Date.now()): T[] =>
  tabs.filter(t => t.id != null && !t.pinned && !t.incognito && !t.active && !t.audible && /^https?:/.test(t.url ?? '')
    && !isProtected(t.url!, sites) && t.lastAccessed != null && now - t.lastAccessed > STALE_DAYS * 86_400_000);

/** Moves the chosen tabs to Later, skipping any used or changed since the list was shown. */
export async function sweep(db: DaftarDB, tabs: SweepTab[], chosen: { id: number; url: string }[], close: (ids: number[]) => Promise<unknown>) {
  const sites = ((await db.meta.get('never_close'))?.value as string[] | undefined) ?? [];
  const want = new Map(chosen.map(c => [c.id, c.url]));
  const go = staleTabs(tabs, sites).filter(t => want.get(t.id!) === t.url);
  for (const t of go) if (!await db.later_items.get(await saveLater(db, { url: t.url!, title: t.title || t.url! }))) throw new Error('A tab could not be verified after saving. Nothing was closed.');
  if (go.length) await close(go.map(t => t.id!));
  return { closed: go.length };
}

const TABLES = ['folders', 'bookmarks', 'sessions', 'session_tabs', 'later_items'] as const;
const NEEDS: Record<(typeof TABLES)[number], string[]> = { folders: ['name'], bookmarks: ['url', 'title'], sessions: ['name', 'color'], session_tabs: ['session_id', 'url', 'title'], later_items: ['url', 'title'] };
/** Merges an export: missing records are added and newer ones win. Nothing is removed unless the file holds a newer delete. */
export async function importAll(db: DaftarDB, data: any) {
  if (data?.format !== 'daftar' || data.version !== 1) throw new Error('This is not a Daftar export');
  for (const t of TABLES) for (const r of data[t] ?? []) {
    if (typeof r?.id !== 'string' || !Number.isFinite(r.updated_at) || NEEDS[t].some(k => typeof r[k] !== 'string')
      || (t === 'bookmarks' && !Array.isArray(r.tags)) || (t === 'later_items' && !Number.isFinite(r.expires_at)))
      throw new Error(`The file has a damaged record in ${t}. Nothing was imported.`);
  }
  return db.transaction('rw', [...TABLES.map(t => db[t]), db.meta], async () => {
    let count = 0;
    // Remembered so Connect can fill in the server and sync ID. Only when not connected now.
    const server = data.server;
    if (typeof server?.url === 'string' && /^[0-9a-f]{32}$/.test(server.id) && typeof server.device === 'string' && !await db.meta.get('sync'))
      await db.meta.put({ key: 'server_hint', value: { url: server.url, id: server.id, device: server.device } });
    for (const t of TABLES) for (const r of data[t] ?? []) {
      const old = await (db[t] as any).get(r.id);
      if (old && old.updated_at >= r.updated_at) continue;
      await (db[t] as any).put({ ...r, rev: null }); count++;
    }
    const all = new Map((await db.folders.toArray()).map(f => [f.id, f]));
    for (const f of all.values()) {
      const seen = new Set<string>();
      for (let at: Folder | undefined = f; at; at = at.parent_id ? all.get(at.parent_id) : undefined) {
        if (seen.has(at.id)) throw new Error('The file would put a folder inside itself. Nothing was imported.');
        seen.add(at.id);
      }
    }
    return count;
  });
}
export type { SessionTab };
