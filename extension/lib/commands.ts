import type { Bookmark, Folder, LaterItem, Session, SessionTab } from './db';
import { domain, tree } from './paths';

export type Command = { key: string; label: string; detail: string; color?: string } & (
  | { do: 'save'; path: string; tags: string[] } | { do: 'later' } | { do: 'switch'; id: string; takeover: boolean }
  | { do: 'open'; url: string } | { do: 'end'; id: string } | { do: 'start'; name: string } | { do: 'manager' });
export interface Context {
  folders: Folder[]; sessions: Session[]; active?: string; device?: string; suggested: string | null; pinned: boolean;
  bookmarks: Bookmark[]; later: LaterItem[]; tabs: SessionTab[];
}

/** Every word must match. A whole match beats a prefix, then a word start, then anywhere. */
export function score(text: string, words: string[]): number {
  const t = text.toLowerCase();
  if (t === words.join(' ')) return 4;
  let worst = 3;
  for (const w of words) {
    const i = t.indexOf(w);
    if (i < 0) return 0;
    const starts = t.split(/[\s/.\-_]+/).some(x => x.startsWith(w));
    worst = Math.min(worst, i === 0 ? 3 : starts ? 2 : 1);
  }
  return worst;
}

export function commands(c: Context, input: string, limit = 9): Command[] {
  const raw = input.trim().split(/\s+/).filter(Boolean);
  const tags = raw.filter(w => w.length > 1 && w.startsWith('#')).map(w => w.slice(1));
  const text = raw.filter(w => !w.startsWith('#')).join(' ');
  const words = text.toLowerCase().split(' ').filter(Boolean);
  const nodes = tree(c.folders);
  const home = nodes.find(n => n.folder.id === c.suggested)?.path ?? '';
  const save = (path: string): Command => ({ key: 'save:' + path, do: 'save', path, tags, label: `Save in ${path || 'Unfiled'}`, detail: tags.map(t => '#' + t).join(' ') });
  const later: Command = { key: 'later', do: 'later', label: c.pinned ? 'Save for later' : 'Save for later and close tab', detail: '14 days' };
  const manager: Command = { key: 'manager', do: 'manager', label: 'Open Daftar', detail: '' };
  const others = c.sessions.filter(s => s.id !== c.active), current = c.sessions.find(s => s.id === c.active);
  const elsewhere = (s: Session) => !!c.device && !!s.open_on && s.open_on !== c.device;
  const swap = (s: Session): Command => ({ key: 'switch:' + s.id, do: 'switch', id: s.id, takeover: elsewhere(s), label: elsewhere(s) ? `Take over ${s.name} from ${s.open_on}` : `Switch to ${s.name}`, detail: 'Session', color: s.color });
  const end: Command[] = current ? [{ key: 'end', do: 'end', id: current.id, label: `End ${current.name}`, detail: 'Review its tabs', color: current.color }] : [];
  if (!words.length) return [save(home), later, ...others.slice(0, limit - 4), ...[]].map(x => 'do' in x ? x : swap(x)).concat(end, manager);

  const found: { s: number; c: Command }[] = [];
  const add = (s: number, bonus: number, x: Command) => { if (s) found.push({ s: s * 10 + bonus, c: x }); };
  for (const s of others) add(score(s.name, words), 6, swap(s));
  for (const n of nodes) add(Math.max(score(n.folder.name, words), score(n.path, words)), 5, save(n.path));
  for (const x of [later, ...end, manager]) add(score(x.label, words), 3, x);
  const seen = new Set<string>();
  const link = (x: { url: string; title: string }, where: string, extra = '') => {
    const s = Math.max(score(x.title, words), score(domain(x.url), words), score(`${x.title} ${x.url} ${extra}`, words) && 1);
    if (!s || seen.has(x.url)) return;
    seen.add(x.url);
    add(s, 1, { key: 'open:' + x.url, do: 'open', url: x.url, label: x.title, detail: `${where}, ${domain(x.url)}` });
  };
  for (const b of c.bookmarks) link(b, 'Bookmark', b.tags.join(' '));
  for (const l of c.later) link(l, 'Later');
  for (const t of c.tabs) if (c.sessions.some(s => s.id === t.session_id)) link(t, 'Session tab');
  found.sort((a, b) => b.s - a.s);

  // Creating something is always offered, but only a typed path puts it first.
  const path = text.split('/').map(x => x.trim()).filter(Boolean).join('/');
  const make: Command[] = [];
  if (path && !nodes.some(n => n.path.toLowerCase() === path.toLowerCase())) make.push({ ...save(path), detail: 'New folder' });
  if (!text.includes('/') && !c.sessions.some(s => s.name.toLowerCase() === text.toLowerCase()))
    make.push({ key: 'start', do: 'start', name: text, label: `Start session ${text}`, detail: "From this window's tabs" });
  const top = found.slice(0, limit - make.length).map(x => x.c);
  return text.includes('/') && !top.some(x => x.do === 'save') ? [...make, ...top] : [...top, ...make];
}
