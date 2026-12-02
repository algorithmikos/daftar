import { base, touched, type Bookmark, type DaftarDB, type Folder } from './db';

export interface BrowserNode { title: string; url?: string; dateAdded?: number; children?: BrowserNode[] }

/**
 * Copies the browser's bookmarks and folders. The browser's own bookmarks are only read.
 * Addresses already bookmarked in Daftar are left as they are, so running it again adds nothing.
 */
export async function importBrowser(db: DaftarDB, roots: BrowserNode[]) {
  const tables = [db.folders, db.bookmarks];
  return db.transaction('rw', tables, async () => {
    const folders = await db.folders.filter(f => !f.deleted_at).toArray();
    const known = new Set((await db.bookmarks.filter(b => !b.deleted_at).toArray()).map(b => b.url));
    const newFolders: Folder[] = [], added: Bookmark[] = [], seen = new Set<string>();
    let existing = 0, skipped = 0;
    // A slash separates folder levels in Daftar, so it cannot be part of a name.
    const clean = (name: string) => name.replaceAll('/', '-').trim() || 'Untitled';
    const folder = (name: string, parent_id: string | null) => {
      const hit = folders.find(f => f.parent_id === parent_id && f.name.toLowerCase() === name.toLowerCase());
      if (hit) return hit.id;
      const f: Folder = { ...base(), name, parent_id, position: folders.filter(x => x.parent_id === parent_id).length };
      folders.push(f); newFolders.push(f);
      return f.id;
    };
    // Folders are made only once a bookmark needs them, so empty ones are not copied.
    const walk = (nodes: BrowserNode[], where: () => string | null) => {
      for (const n of nodes) {
        if (!n.url) { let id: string | undefined; walk(n.children ?? [], () => id ??= folder(clean(n.title), where())!); continue; }
        // Bookmarklets would run as code, and browser pages cannot be opened from a link.
        if (!/^(https?|file):/i.test(n.url)) { skipped++; continue; }
        if (known.has(n.url)) { existing++; continue; }
        const folder_id = where(), key = `${folder_id} ${n.url}`;
        if (seen.has(key)) { existing++; continue; }
        seen.add(key);
        const b = base();
        added.push({ ...b, created_at: n.dateAdded ?? b.created_at, folder_id, url: n.url, title: n.title.trim() || n.url, tags: [] });
      }
    };
    // The top level is the browser's own containers (bookmarks bar, other bookmarks), not folders of yours.
    for (const top of roots) for (const container of top.children ?? []) walk(container.children ?? [], () => null);
    await db.folders.bulkAdd(newFolders);
    await db.bookmarks.bulkAdd(added);

    const undo = () => db.transaction('rw', [...tables, db.sessions], async () => {
      const gone = () => ({ deleted_at: Date.now(), ...touched() });
      for (const b of added) await db.bookmarks.update(b.id, gone());
      // Deepest first. A folder that has been put to use since then stays.
      for (const f of [...newFolders].reverse()) {
        const used = await db.bookmarks.where('folder_id').equals(f.id).filter(b => !b.deleted_at).count()
          + await db.folders.where('parent_id').equals(f.id).filter(x => !x.deleted_at).count()
          + await db.sessions.filter(x => !x.deleted_at && x.default_folder_id === f.id).count();
        if (!used) await db.folders.update(f.id, gone());
      }
    });
    return { added: added.length, folders: newFolders.length, existing, skipped, undo };
  });
}
