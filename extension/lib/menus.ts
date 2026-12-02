import type { DaftarDB } from './db';
import { tree } from './paths';
import { addToSession, saveBookmark, saveLater, suggestFolder, tabsOf } from './store';

export interface MenuItem { id: string; title: string; parentId?: string }
// "&" marks a keyboard mnemonic in native menus, so a literal one is doubled.
const label = (s: string) => s.replaceAll('&', '&&');

export async function menuItems(db: DaftarDB): Promise<MenuItem[]> {
  const nodes = tree(await db.folders.toArray());
  const active = (await db.meta.get('active_session'))?.value;
  const sessions = (await db.sessions.filter(x => !x.deleted_at && x.id !== active).toArray()).sort((a, b) => a.created_at - b.created_at);
  const items: MenuItem[] = [
    { id: 'save', title: 'Save bookmark' },
    { id: 'in', title: 'Save in' },
    { id: 'folder:', title: 'Unfiled', parentId: 'in' },
  ];
  for (const { folder: f } of nodes) {
    const parentId = f.parent_id ? 'sub:' + f.parent_id : 'in';
    if (nodes.some(n => n.folder.parent_id === f.id)) {
      items.push({ id: 'sub:' + f.id, title: label(f.name), parentId }, { id: 'folder:' + f.id, title: 'Save here', parentId: 'sub:' + f.id });
    } else items.push({ id: 'folder:' + f.id, title: label(f.name), parentId });
  }
  items.push({ id: 'later', title: 'Save for later and close tab' });
  if (sessions.length) items.push({ id: 'move', title: 'Move to session' }, ...sessions.map(x => ({ id: 'session:' + x.id, title: label(x.name), parentId: 'move' })));
  return items;
}

/** Saves every tab first. Returns the ids that are now safe to close. */
export async function runMenu(db: DaftarDB, id: string, tabs: { id?: number; url?: string; title?: string; pinned: boolean }[]): Promise<number[]> {
  const pages = tabs.map(t => ({ ...t, url: t.url ?? '', title: t.title || t.url || '' }));
  if (!pages.length || pages.some(t => !t.url)) throw new Error('This tab has no address to save');
  const [kind, target = ''] = id.split(':');
  if (kind === 'session') {
    if ((await db.meta.get('active_session'))?.value === target) throw new Error('That session is already open');
    for (const t of pages) await addToSession(db, target, t);
    const saved = new Set((await tabsOf(db, target)).map(t => t.url));
    if (!pages.every(t => saved.has(t.url))) throw new Error('Tabs could not be verified after saving');
  } else if (kind === 'later') {
    for (const t of pages) if (!await db.later_items.get(await saveLater(db, t))) throw new Error('Later item could not be verified after saving');
  } else {
    for (const t of pages) {
      const folder_id = kind === 'folder' ? target || null : await suggestFolder(db, t.url);
      if (folder_id && (await db.folders.get(folder_id))?.deleted_at !== null) throw new Error('Folder does not exist');
      const saved = await saveBookmark(db, { url: t.url, title: t.title, folder_id });
      if (!await db.bookmarks.get(saved)) throw new Error('Bookmark could not be verified after saving');
    }
  }
  return ['session', 'later'].includes(kind!) ? pages.filter(t => !t.pinned && t.id != null).map(t => t.id!) : [];
}
