import type { DaftarDB } from './db';
import { claim, deviceName } from './sync';
import { createSession, saveSessionTabs, tabsOf } from './store';

export interface LiveTab { id?: number; url?: string; pendingUrl?: string; title?: string; pinned: boolean; incognito: boolean }
export interface TabsApi {
  list(windowId: number): Promise<LiveTab[]>;
  open(windowId: number, url: string | undefined, active: boolean): Promise<unknown>;
  close(ids: number[]): Promise<unknown>;
}

const BLANK = /^(chrome|brave):\/\/(newtab|new-tab-page)\/?$|^about:blank$/;
const urlOf = (t: LiveTab) => t.pendingUrl || t.url || '';
const isBlank = (t: LiveTab) => BLANK.test(urlOf(t));

export function isProtected(url: string, sites: string[]) {
  try {
    const host = new URL(url).hostname;
    return sites.some(s => host === s || host.endsWith('.' + s));
  } catch { return true; }
}

/** Tabs a session owns. Pinned, incognito, protected and browser pages are left alone. */
export const ownedTabs = (tabs: LiveTab[], sites: string[]) =>
  tabs.filter(t => !t.pinned && !t.incognito && t.id != null && /^(https?|file):/.test(urlOf(t)) && !isProtected(urlOf(t), sites));

/** Save, verify, open the target, and only then close. Any failure before the last step leaves every old tab open. */
export async function switchSession(db: DaftarDB, api: TabsApi, windowId: number, targetId: string, takeover = false) {
  const target = await db.sessions.get(targetId);
  if (!target || target.deleted_at) throw new Error('Session does not exist');
  const device = await deviceName(db);
  if (device && target.open_on && target.open_on !== device && !takeover) throw new Error(`${target.name} is open on ${target.open_on}`);
  let from = (await db.meta.get('active_session'))?.value as string | undefined;
  const was = from;
  // Window ids change on restart. Another window's tabs must never overwrite the active session.
  if ((await db.meta.get('active_window'))?.value !== windowId) from = undefined;
  if (from === targetId) return { from, closed: 0, opened: 0 };

  const sites = ((await db.meta.get('never_close'))?.value as string[] | undefined) ?? [];
  const live = await api.list(windowId);
  if (live.some(t => t.incognito)) throw new Error('Sessions are not available in private windows');
  const owned = ownedTabs(live, sites);

  if (!from && owned.length) from = (await createSession(db, `Unsorted ${new Date().toISOString().slice(0, 10)}`, '#667383')).id;
  if (from) {
    await saveSessionTabs(db, from, owned.map(t => ({ url: urlOf(t), title: t.title || urlOf(t) })));
    const saved = new Set((await tabsOf(db, from)).map(t => t.url));
    if (!owned.every(t => saved.has(urlOf(t)))) throw new Error('Tabs could not be verified after saving. Nothing was closed.');
  }

  const next = await tabsOf(db, targetId);
  if (next.length) for (const [i, t] of next.entries()) await api.open(windowId, t.url, i === 0);
  else await api.open(windowId, undefined, true);
  await db.meta.bulkPut([{ key: 'active_session', value: targetId }, { key: 'active_window', value: windowId }, { key: 'previous_session', value: from ?? null }]);

  await claim(db, targetId, was);

  // A tab that navigated while we were working is not what we saved, so it stays.
  const before = new Map(owned.map(t => [t.id!, urlOf(t)]));
  const blanks = new Set(live.filter(t => !t.pinned && isBlank(t)).map(t => t.id));
  const ids = (await api.list(windowId))
    .filter(t => t.id != null && !t.pinned && (before.get(t.id) === urlOf(t) || (blanks.has(t.id) && isBlank(t))))
    .map(t => t.id!);
  if (ids.length) await api.close(ids);
  return { from, closed: ids.length, opened: next.length };
}

/** After a restart, finds the window that still holds every tab of the session. */
export function windowHolding(saved: string[], windows: { id: number; tabs: LiveTab[] }[], sites: string[]) {
  if (!saved.length) return undefined;
  return windows.find(w => {
    const open = new Set(ownedTabs(w.tabs, sites).map(urlOf));
    return saved.every(u => open.has(u));
  })?.id;
}

/** Turns the window's open tabs into a new active session. Closes nothing. */
export async function startSession(db: DaftarDB, api: TabsApi, windowId: number, name: string) {
  const live = await api.list(windowId);
  if (live.some(t => t.incognito)) throw new Error('Sessions are not available in private windows');
  const sites = ((await db.meta.get('never_close'))?.value as string[] | undefined) ?? [];
  const session = await createSession(db, name);
  const tabs = ownedTabs(live, sites).map(t => ({ url: urlOf(t), title: t.title || urlOf(t) }));
  await saveSessionTabs(db, session.id, tabs);
  await claim(db, session.id, (await db.meta.get('active_session'))?.value as string | undefined);
  await db.meta.bulkPut([{ key: 'active_session', value: session.id }, { key: 'active_window', value: windowId }]);
  return { id: session.id, saved: (await tabsOf(db, session.id)).length };
}
