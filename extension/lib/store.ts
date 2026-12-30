import { domain } from './paths';
import { base, touched, type DaftarDB, type Folder, type LaterItem, type SessionTab } from './db';

export async function createFolder(db: DaftarDB, name: string, parent_id: string | null = null) {
  const clean = name.trim();
  if (!clean) throw new Error('Folder name is empty');
  const position = await db.folders.filter(f => f.parent_id === parent_id && !f.deleted_at).count();
  const folder: Folder = { ...base(), name: clean, parent_id, position };
  await db.folders.add(folder);
  return folder;
}

/** Finds or creates each level of a path such as "dev/ui/icons". */
export async function ensureFolderPath(db: DaftarDB, path: string): Promise<string | null> {
  return db.transaction('rw', db.folders, async () => {
    let parent: string | null = null;
    for (const name of path.split('/').map(s => s.trim()).filter(Boolean)) {
      const p: string | null = parent;
      const hit: Folder | undefined = await db.folders
        .filter(f => f.parent_id === p && !f.deleted_at && f.name.toLowerCase() === name.toLowerCase()).first();
      parent = (hit ?? await createFolder(db, name, p)).id;
    }
    return parent;
  });
}

export async function moveFolder(db: DaftarDB, id: string, parent_id: string | null) {
  await db.transaction('rw', db.folders, async () => {
    const seen = new Set<string>();
    for (let at = parent_id; at; ) {
      if (at === id || seen.has(at)) throw new Error('A folder cannot move into itself');
      seen.add(at);
      const f: Folder | undefined = await db.folders.get(at);
      if (!f || f.deleted_at) throw new Error('Destination folder does not exist');
      at = f.parent_id;
    }
    if (!await db.folders.update(id, { parent_id, ...touched() })) throw new Error('Folder does not exist');
  });
}

/** Saving a URL already in that folder updates it instead of duplicating it. */
export async function saveBookmark(db: DaftarDB, b: { url: string; title: string; folder_id: string | null; tags?: string[] }) {
  return db.transaction('rw', db.bookmarks, async () => {
    const old = await db.bookmarks.where('url').equals(b.url).filter(x => x.folder_id === b.folder_id && !x.deleted_at).first();
    if (old) {
      await db.bookmarks.update(old.id, { title: b.title, tags: b.tags ?? old.tags, ...touched() });
      return old.id;
    }
    return db.bookmarks.add({ ...base(), ...b, tags: b.tags ?? [] });
  });
}

const COLORS = ['#2f5fd0', '#16877a', '#b4487a', '#b7791f', '#7352c7', '#4d8a3a', '#c0503c'];

export async function createSession(db: DaftarDB, name: string, color?: string) {
  const clean = name.trim();
  if (!clean) throw new Error('Session name is empty');
  const s = { ...base(), name: clean, color: color ?? COLORS[await db.sessions.count() % COLORS.length]!, default_folder_id: null };
  await db.sessions.add(s);
  return s;
}

export async function tabsOf(db: DaftarDB, session_id: string) {
  const rows = await db.session_tabs.where('session_id').equals(session_id).filter(t => !t.deleted_at).toArray();
  return rows.sort((a, b) => a.position - b.position);
}

/** Replaces a session's tabs, keeping the ids of URLs that remain. */
export async function saveSessionTabs(db: DaftarDB, session_id: string, tabs: { url: string; title: string }[]) {
  await db.transaction('rw', db.session_tabs, async () => {
    const old = new Map((await tabsOf(db, session_id)).map(t => [t.url, t]));
    const unique = [...new Map(tabs.map(t => [t.url, t])).values()];
    const keep: SessionTab[] = [], gone: SessionTab[] = [];
    unique.forEach((t, position) => {
      const was = old.get(t.url);
      if (was && was.title === t.title && was.position === position) return;
      keep.push({ ...(was ?? base()), ...touched(), session_id, url: t.url, title: t.title, position });
    });
    const urls = new Set(unique.map(t => t.url));
    for (const t of old.values()) if (!urls.has(t.url)) gone.push({ ...t, ...touched(), deleted_at: Date.now() });
    await db.session_tabs.bulkPut([...keep, ...gone]);
  });
}

export interface ServerHint { url: string; id: string; device: string }
async function serverOf(db: DaftarDB): Promise<ServerHint | undefined> {
  const c = (await db.meta.get('sync'))?.value as ServerHint | undefined;
  return c ? { url: c.url, id: c.id, device: c.device } : undefined;
}
export async function exportAll(db: DaftarDB) {
  return db.transaction('r', [db.folders, db.bookmarks, db.sessions, db.session_tabs, db.later_items, db.meta], async () => ({
    format: 'daftar', version: 1, exported_at: new Date().toISOString(),
    // Where to reconnect after a restore. Never the keys: the sync password is still needed.
    server: await serverOf(db),
    folders: await db.folders.toArray(), bookmarks: await db.bookmarks.toArray(),
    sessions: await db.sessions.toArray(), session_tabs: await db.session_tabs.toArray(), later_items: await db.later_items.toArray(),
  }));
}

/** Deletes a folder and its subfolders. Their bookmarks move to Unfiled. Returns an undo. */
export async function deleteFolder(db: DaftarDB, id: string) {
  const tables = [db.folders, db.bookmarks, db.sessions];
  const old = await db.transaction('rw', tables, async () => {
    const all = await db.folders.filter(f => !f.deleted_at).toArray();
    const ids = new Set([id]);
    for (let size = 0; size !== ids.size; ) {
      size = ids.size;
      for (const f of all) if (f.parent_id && ids.has(f.parent_id)) ids.add(f.id);
    }
    const folders = all.filter(f => ids.has(f.id));
    const bookmarks = await db.bookmarks.where('folder_id').anyOf([...ids]).filter(b => !b.deleted_at).toArray();
    const sessions = await db.sessions.filter(x => !!x.default_folder_id && ids.has(x.default_folder_id)).toArray();
    await db.folders.bulkPut(folders.map(f => ({ ...f, ...touched(), deleted_at: Date.now() })));
    await db.bookmarks.bulkPut(bookmarks.map(b => ({ ...b, ...touched(), folder_id: null })));
    await db.sessions.bulkPut(sessions.map(x => ({ ...x, ...touched(), default_folder_id: null })));
    return { folders, bookmarks, sessions };
  });
  // Restores only the fields the delete changed, so later edits survive an undo.
  return () => db.transaction('rw', tables, async () => {
    for (const f of old.folders) await db.folders.update(f.id, { deleted_at: null, ...touched() });
    for (const b of old.bookmarks) await db.bookmarks.update(b.id, { folder_id: b.folder_id, ...touched() });
    for (const x of old.sessions) await db.sessions.update(x.id, { default_folder_id: x.default_folder_id, ...touched() });
  });
}

export const parseSites = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean).map(x => {
  try { return new URL(x.includes('://') ? x : 'https://' + x).hostname.replace(/^www\./, ''); }
  catch { throw new Error(`${x} is not a site address`); }
}))];

/** The active session's default folder, else the last folder used for this site, else Unfiled. */
export async function suggestFolder(db: DaftarDB, url: string): Promise<string | null> {
  const active = (await db.meta.get('active_session'))?.value as string | undefined;
  const session = active ? await db.sessions.get(active) : undefined;
  const last = (await db.meta.get('site:' + domain(url)))?.value as string | null | undefined;
  for (const id of [session?.default_folder_id, last]) {
    const f = id ? await db.folders.get(id) : undefined;
    if (f && !f.deleted_at) return f.id;
  }
  return null;
}

export async function addToSession(db: DaftarDB, session_id: string, t: { url: string; title: string }) {
  if (!/^(https?|file):/.test(t.url)) throw new Error('Browser pages cannot be added to a session');
  await db.transaction('rw', db.sessions, db.session_tabs, async () => {
    const session = await db.sessions.get(session_id);
    if (!session || session.deleted_at) throw new Error('Session does not exist');
    const tabs = await tabsOf(db, session_id);
    if (tabs.some(x => x.url === t.url)) return;
    await db.session_tabs.add({ ...base(), session_id, url: t.url, title: t.title, position: (tabs.at(-1)?.position ?? -1) + 1 });
  });
}

export const LATER_DAYS = 14;
const DAY = 86_400_000;
/** Archiving follows from the date, so it needs no background job and deletes nothing. */
export const isArchived = (x: LaterItem, now = Date.now()) => x.archived_at !== null || x.expires_at <= now;
export const daysLeft = (x: LaterItem, now = Date.now()) => Math.max(0, Math.ceil((x.expires_at - now) / DAY));

/** Saving a URL again restarts its 14 days. */
export async function saveLater(db: DaftarDB, t: { url: string; title: string }) {
  return db.transaction('rw', db.later_items, async () => {
    const fresh = { title: t.title, expires_at: Date.now() + LATER_DAYS * DAY, archived_at: null };
    const old = await db.later_items.where('url').equals(t.url).filter(x => !x.deleted_at).first();
    if (!old) return db.later_items.add({ ...base(), url: t.url, ...fresh });
    await db.later_items.update(old.id, { ...fresh, ...touched() });
    return old.id;
  });
}
