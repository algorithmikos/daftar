import type { Folder } from './db';
export interface Node { folder: Folder; depth: number; path: string }
/** Folders in tree order, each with its full path. */
export function tree(folders: Folder[]): Node[] {
  const kids = new Map<string | null, Folder[]>();
  for (const f of folders) if (!f.deleted_at) kids.set(f.parent_id, [...(kids.get(f.parent_id) ?? []), f]);
  const out: Node[] = [];
  const walk = (parent: string | null, depth: number, prefix: string) => {
    for (const folder of (kids.get(parent) ?? []).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))) {
      const path = prefix + folder.name;
      out.push({ folder, depth, path });
      walk(folder.id, depth + 1, path + '/');
    }
  };
  walk(null, 0, '');
  return out;
}
export const domain = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; } };
