<script lang="ts">
  import '../../lib/ui.css';
  import { liveQuery } from 'dexie';
  import { DaftarDB, touched, type Bookmark, type Folder, type LaterItem, type Session, type SessionTab } from '../../lib/db';
  import * as s from '../../lib/store';
  import { domain, tree, type Node } from '../../lib/paths';

  import Connect from './Connect.svelte';
  import Invite from './Invite.svelte';
  import Backup from './Backup.svelte';
  import ArchiveRestore from '@lucide/svelte/icons/archive-restore';
  import { openBackup } from '../../lib/backup-key';
  import { NEEDS_OK, type BackupSettings } from '../../lib/backup';
  import { drive, signIn, SIGN_IN_AGAIN } from '../../lib/drive';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import { createInvite } from '../../lib/connect';
  import { disconnect, type SyncConfig } from '../../lib/sync';
  import BookmarkIcon from '@lucide/svelte/icons/bookmark';
  import Clock from '@lucide/svelte/icons/clock';
  import Layers from '@lucide/svelte/icons/layers';
  import Archive from '@lucide/svelte/icons/archive';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import FolderInput from '@lucide/svelte/icons/folder-input';
  import Inbox from '@lucide/svelte/icons/inbox';
  import Plus from '@lucide/svelte/icons/plus';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Gear from '@lucide/svelte/icons/settings';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash from '@lucide/svelte/icons/trash-2';
  import Palette from '@lucide/svelte/icons/palette';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import Swap from '@lucide/svelte/icons/arrow-right-left';
  import Pin from '@lucide/svelte/icons/pin';
  import Upload from '@lucide/svelte/icons/upload';
  import Download from '@lucide/svelte/icons/download';
  import Refresh from '@lucide/svelte/icons/refresh-cw';
  import Unplug from '@lucide/svelte/icons/unplug';
  import Copy from '@lucide/svelte/icons/copy';
  import Server from '@lucide/svelte/icons/server';
  import Check from '@lucide/svelte/icons/check';
  import type { Component } from 'svelte';
  import Review from './Review.svelte';
  import { importAll, staleTabs, type Reviewed } from '../../lib/cleanup';
  import { importBrowser } from '../../lib/browser-bookmarks';
  import type { Lost } from '../../lib/guard';
  import BookDown from '@lucide/svelte/icons/book-down';
  const db = new DaftarDB();
  let review = $state<string | null>(null), stale = $state<{ id: number; url: string; title: string; keep: boolean }[]>([]), picker: HTMLInputElement;
  async function findStale() {
    const sites = ((await db.meta.get('never_close'))?.value as string[] | undefined) ?? [];
    const kept = new Set(stale.filter(t => t.keep).map(t => t.id));
    stale = staleTabs(await browser.tabs.query({}), sites).map(t => ({ id: t.id!, url: t.url!, title: t.title || t.url!, keep: kept.has(t.id!) }));
  }
  void findStale();
  let sync = $state<SyncConfig | undefined>(), syncState = $state<{ at: number; error: string | null } | undefined>();
  const elsewhere = (x: Session) => !!sync && !!x.open_on && x.open_on !== sync.device;
  const switchLabel = (x: Session) => elsewhere(x) ? `Take over from ${x.open_on}` : 'Switch to session';
  let backup = $state.raw<BackupSettings | undefined>(), backingUp = $state(false);
  let connecting = $state(false), invite = $state('');
  let tabsReady = $state(false);
  // Asks the browser never to clear Daftar's storage to free space. It cannot prevent damage from a crash: the banner below covers that.
  void navigator.storage?.persist?.().catch(() => {});
  let lost = $state<Lost | undefined>(), lastFile = $state<{ path: string; at: string } | undefined>();
  async function readLost() {
    lost = (await browser.storage.local.get('lost')).lost as Lost | undefined;
    if (!lost || !await browser.permissions.contains({ permissions: ['downloads'] })) return;
    const [d] = await browser.downloads.search({ filenameRegex: 'daftar-backup-[a-z0-9-]+\\.json$', exists: true, orderBy: ['-startTime'], limit: 1 });
    lastFile = d ? { path: d.filename, at: d.endTime ?? d.startTime } : undefined;
  }
  void readLost();
  browser.storage.onChanged.addListener((c, area) => { if (area === 'local' && 'lost' in c) void readLost(); });
  const forgetLost = () => browser.storage.local.remove('lost');
  // The browser may ask again after a restart. Asking needs a click, so it happens here and not in the background.
  async function allowBackups() {
    if (await backup?.dir?.requestPermission({ mode: 'readwrite' }) === 'granted') await browser.runtime.sendMessage({ type: 'backup' });
  }
  function readHash() {
    const id = location.hash.match(/^#end=(.+)$/)?.[1];
    if (id) { review = id; history.replaceState(null, '', location.pathname); }
  }
  readHash();
  async function ask2(msg: object) {
    const r = await browser.runtime.sendMessage(msg);
    if (!r?.ok) throw new Error(r?.error ?? 'Daftar did not answer. Reload it in brave://extensions.');
    return r.result;
  }
  async function moveStale() {
    busy = true;
    await attempt(async () => {
      const r = await ask2({ type: 'sweep', tabs: stale.filter(t => !t.keep).map(({ id, url }) => ({ id, url })) });
      await findStale(); open('later', null); setTimeout(() => { notice = `${r.closed} tabs moved to Later`; });
    });
    busy = false;
  }
  async function finishReview(rows: Reviewed[]) {
    const id = review!; review = null; busy = true;
    await attempt(() => ask2({ type: 'end-session', sessionId: id, rows }), 'Session ended', () => db.sessions.update(id, { deleted_at: null, ...touched() }));
    busy = false; open('all', null);
  }
  async function importFile() {
    const file = picker.files?.[0]; if (!file) return;
    await importText(await file.text());
    picker.value = '';
  }
  /** The newest backup in Google Drive. Signing in needs a click, so this runs from a button. */
  async function restoreFromDrive() {
    await attempt(async () => {
      const d = drive((await signIn(false, backup?.account)).token);
      const [newest] = await d.list();
      if (!newest) throw new Error('There is no Daftar backup in this Google account');
      await importText(await d.read(newest.id));
    });
  }
  async function signInAgain() {
    await attempt(async () => { await signIn(false, backup?.account); await browser.runtime.sendMessage({ type: 'backup' }); });
  }
  async function importText(text: string) {
    await attempt(async () => {
      const data = JSON.parse(text);
      const load = async (d: unknown) => { const n = await importAll(db, d); await forgetLost(); setTimeout(() => { notice = `${n} records imported`; }); };
      if (data?.format === 'daftar-encrypted') prompt('Password of this backup', 'Import', '', false, async v => load(await openBackup(data, v)), true);
      else await load(data);
    });
  }
  async function importBookmarks() {
    const permission = { permissions: ['bookmarks' as const] };
    try {
      // Must come first: the browser only shows this question straight after a click.
      if (!await browser.permissions.request(permission)) throw new Error('Daftar needs permission to read your browser bookmarks');
      const r = await importBrowser(db, await browser.bookmarks.getTree());
      notice = [`${r.added} bookmarks imported`, r.existing && `${r.existing} already here`, r.skipped && `${r.skipped} skipped (not web pages)`].filter(Boolean).join(', ');
      undo = r.added ? r.undo : null;
      if (r.added) open('all', null);
    } catch (e) { notice = (e as Error).message; undo = null; }
    // Needed only for the import, so it is given back.
    await browser.permissions.remove(permission).catch(() => {});
  }
  let sessions = $state<Session[]>([]), folders = $state<Folder[]>([]), bookmarks = $state<Bookmark[]>([]), tabs = $state<SessionTab[]>([]), later = $state<LaterItem[]>([]);
  type Row = Bookmark | SessionTab | LaterItem;
  let active = $state<string | null>(null), previous = $state<string | null>(null);
  let view = $state<{ kind: 'session' | 'folder' | 'all' | 'later' | 'archive' | 'stale'; id: string | null }>({ kind: 'all', id: null });
  let query = $state(''), notice = $state(''), undo = $state<(() => Promise<unknown>) | null>(null), busy = $state(false);
  let top = $state(0), height = $state(600), search = $state<HTMLInputElement>(), dialog: HTMLDialogElement;
  let ask = $state<{ title: string; value: string; action: string; paths: boolean; secret?: boolean; run: (v: string) => Promise<unknown> } | null>(null);

  $effect(() => {
    const subs = [
      liveQuery(() => db.sessions.filter(x => !x.deleted_at).toArray()).subscribe(v => { sessions = v.sort((a, b) => a.created_at - b.created_at); }),
      liveQuery(() => db.folders.filter(x => !x.deleted_at).toArray()).subscribe(v => { folders = v; }),
      liveQuery(() => db.bookmarks.filter(x => !x.deleted_at).toArray()).subscribe(v => { bookmarks = v; }),
      liveQuery(() => db.session_tabs.filter(x => !x.deleted_at).toArray()).subscribe(v => { tabs = v; tabsReady = true; }),
      liveQuery(() => db.later_items.filter(x => !x.deleted_at).toArray()).subscribe(v => { later = v; }),
      liveQuery(() => db.meta.bulkGet(['active_session', 'previous_session', 'sync', 'sync_status', 'backup'])).subscribe(v => {
        backup = v[4]?.value as BackupSettings | undefined;
        sync = v[2]?.value as SyncConfig | undefined; syncState = v[3]?.value as typeof syncState;
        active = (v[0]?.value as string) ?? null; previous = (v[1]?.value as string) ?? null;
      }),
    ];
    return () => subs.forEach(x => x.unsubscribe());
  });

  const nodes = $derived(tree(folders));
  // Keeps the tab right-click menu in step with folders and sessions.
  $effect(() => { void [sessions, folders]; void browser.runtime.sendMessage({ type: 'menus' }).catch(() => {}); });
  const session = $derived(view.kind === 'session' ? sessions.find(x => x.id === view.id) : undefined);
  const node = $derived(view.kind === 'folder' ? nodes.find(x => x.folder.id === view.id) : undefined);
  const heading = $derived(query ? 'Search results' : session?.name ?? node?.folder.name ?? ({ folder: 'Unfiled', later: 'Later', archive: 'Later archive', stale: 'Untouched tabs', all: 'All bookmarks', session: '' })[view.kind]);
  const has = (...text: string[]) => text.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const rows = $derived.by((): Row[] => {
    if (query.trim()) return [...bookmarks.filter(b => has(b.title, b.url, ...b.tags)), ...tabs.filter(t => sessions.some(x => x.id === t.session_id) && has(t.title, t.url)), ...later.filter(t => has(t.title, t.url))];
    if (view.kind === 'later' || view.kind === 'archive') return later.filter(x => s.isArchived(x) === (view.kind === 'archive')).sort((a, b) => a.expires_at - b.expires_at);
    if (view.kind === 'stale') return [];
    if (view.kind === 'session') return tabs.filter(t => t.session_id === view.id).sort((a, b) => a.position - b.position);
    return bookmarks.filter(b => view.kind === 'all' || b.folder_id === view.id).sort((a, b) => b.created_at - a.created_at);
  });
  const ROW = 44;
  const first = $derived(Math.max(0, Math.floor(top / ROW) - 6));
  const shown = $derived(rows.slice(first, first + Math.ceil(height / ROW) + 12));
  $effect(() => {
    const color = (session ?? sessions.find(x => x.id === active))?.color ?? '#2f5fd0';
    document.documentElement.style.setProperty('--accent', color);
  });

  async function attempt(job: () => Promise<unknown>, done = '', back: typeof undo = null) {
    try { await job(); notice = done; undo = back; } catch (e) { notice = (e as Error).message; undo = null; }
  }
  async function switchTo(id: string) {
    busy = true;
    await attempt(async () => {
      const win = await browser.windows.getCurrent();
      const r = await browser.runtime.sendMessage({ type: 'switch-session', windowId: win.id, sessionId: id, takeover: sessions.some(x => x.id === id && elsewhere(x)) });
      if (!r?.ok) throw new Error(r?.error ?? 'The switch did not finish. Reload Daftar and try again.');
    }, 'Session switched');
    busy = false;
  }
  const open = (kind: typeof view.kind, id: string | null) => { review = null; view = { kind, id }; query = ''; top = 0; };
  function prompt(title: string, action: string, value: string, paths: boolean, run: (v: string) => Promise<unknown>, secret = false) {
    ask = { title, action, value, paths, run, secret }; dialog.showModal();
  }
  const newSession = () => prompt('New session', 'Create session', '', false, async v => open('session', (await s.createSession(db, v)).id));
  const newFolder = () => prompt('New folder', 'Create folder', node ? node.path + '/' : '', true, async v => open('folder', await s.ensureFolderPath(db, v)));
  function moveFolder(n: Node) {
    prompt(`Move ${n.folder.name} into`, 'Move folder', '', true, async v => {
      const to = v.split('/').map(x => x.trim()).filter(Boolean).join('/').toLowerCase(), own = n.path.toLowerCase();
      if (to === own || to.startsWith(own + '/')) throw new Error('A folder cannot move into itself');
      await s.moveFolder(db, n.folder.id, await s.ensureFolderPath(db, v));
    });
  }
  function removeFolder(f: Folder) {
    let back: () => Promise<unknown>;
    void attempt(async () => { back = await s.deleteFolder(db, f.id); open('all', null); }, 'Folder deleted. Its bookmarks are in Unfiled.', () => back());
  }
  async function keepOpen() {
    const sites = ((await db.meta.get('never_close'))?.value as string[] | undefined) ?? [];
    prompt('Sites that stay open when you switch', 'Save sites', sites.join(', '), false, v => db.meta.put({ key: 'never_close', value: s.parseSites(v) }));
  }
  const isLater = (r: Row): r is LaterItem => 'expires_at' in r;
  function done(r: LaterItem, text = 'Done') {
    void attempt(() => db.later_items.update(r.id, { deleted_at: Date.now(), ...touched() }), text,
      () => db.later_items.update(r.id, { deleted_at: null, ...touched() }));
  }
  async function laterToBookmark(r: LaterItem) {
    await attempt(async () => { await s.saveBookmark(db, { url: r.url, title: r.title, folder_id: await s.suggestFolder(db, r.url) }); done(r, 'Moved to bookmarks'); });
  }
  const isBookmark = (r: Row): r is Bookmark => 'folder_id' in r;
  function remove(r: Bookmark) {
    void attempt(() => db.bookmarks.update(r.id, { deleted_at: Date.now(), ...touched() }), 'Bookmark deleted',
      () => db.bookmarks.update(r.id, { deleted_at: null, ...touched() }));
  }
  function removeSession(x: Session) {
    void attempt(() => db.sessions.update(x.id, { deleted_at: Date.now(), ...touched() }), 'Session deleted',
      () => db.sessions.update(x.id, { deleted_at: null, ...touched() }));
    open('all', null);
  }
  async function exportJson() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await s.exportAll(db), null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: `daftar-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  interface Item { icon: Component<any>; label: string; run: () => unknown; section?: string }
  let menu = $state<{ x: number; y: number; items: Item[] } | null>(null), from: HTMLElement | null = null;
  let picking: Session | null = null, colour: HTMLInputElement, drag = $state<{ kind: 'bookmark' | 'folder'; id: string } | null>(null), over = $state<string | null>(null);
  function show(e: MouseEvent, items: Item[]) {
    e.preventDefault(); e.stopPropagation();
    from = document.activeElement as HTMLElement;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const [x, y] = e.type === 'contextmenu' && e.clientX ? [e.clientX, e.clientY] : [box.left, box.bottom + 4];
    menu = { x: Math.min(x, innerWidth - 230), y: Math.max(8, Math.min(y, innerHeight - items.length * 32 - new Set(items.map(i => i.section)).size * 26 - 20)), items };
  }
  const hide = () => { menu = null; from?.focus(); };
  const first1 = (n: HTMLElement) => { n.querySelector('button')?.focus(); };
  function menuKeys(e: KeyboardEvent) {
    const all = [...(e.currentTarget as HTMLElement).querySelectorAll('button')] as HTMLElement[], i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') all[(i + 1) % all.length]!.focus();
    else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length]!.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') hide();
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  const sessionMenu = (x: Session): Item[] => [
    ...(x.id === active ? (previous && previous !== x.id && sessions.some(p => p.id === previous) ? [{ icon: Swap, label: 'Switch back', run: () => switchTo(previous!) }] : []) : [{ icon: Swap, label: switchLabel(x), run: () => switchTo(x.id) }]),
    { icon: CircleCheck, label: 'End session', run: () => { review = x.id; } },
    { icon: Pencil, label: 'Rename', run: () => prompt('Rename session', 'Rename session', x.name, false, async v => { if (!v.trim()) throw new Error('Session name is empty'); await db.sessions.update(x.id, { name: v.trim(), ...touched() }); }) },
    { icon: Palette, label: 'Change colour', run: () => { picking = x; colour.value = x.color; colour.click(); } },
    { icon: FolderInput, label: 'Set default folder', run: () => prompt(`Default folder for ${x.name}`, 'Set folder', nodes.find(n => n.folder.id === x.default_folder_id)?.path ?? '', true, async v => { await db.sessions.update(x.id, { default_folder_id: await s.ensureFolderPath(db, v), ...touched() }); }) },
    ...(x.id === active ? [] : [{ icon: Trash, label: 'Delete', run: () => removeSession(x) }]),
  ];
  const folderMenu = (n: Node): Item[] => [
    { icon: FolderPlus, label: 'New folder inside', run: () => prompt('New folder', 'Create folder', n.path + '/', true, async v => open('folder', await s.ensureFolderPath(db, v))) },
    { icon: Pencil, label: 'Rename', run: () => prompt('Rename folder', 'Rename folder', n.folder.name, false, async v => { if (!v.trim() || v.includes('/')) throw new Error('Use a name without a slash'); await db.folders.update(n.folder.id, { name: v.trim(), ...touched() }); }) },
    { icon: FolderInput, label: 'Move', run: () => moveFolder(n) },
    { icon: Trash, label: 'Delete', run: () => removeFolder(n.folder) },
  ];
  const rowMenu = (r: Row): Item[] => isBookmark(r) ? [
    { icon: Pencil, label: 'Rename', run: () => prompt('Rename bookmark', 'Rename bookmark', r.title, false, v => db.bookmarks.update(r.id, { title: v.trim() || r.url, ...touched() })) },
    { icon: FolderInput, label: 'Move', run: () => prompt('Move bookmark to', 'Move bookmark', nodes.find(n => n.folder.id === r.folder_id)?.path ?? '', true, async v => { await db.bookmarks.update(r.id, { folder_id: await s.ensureFolderPath(db, v), ...touched() }); }) },
    { icon: Trash, label: 'Delete', run: () => remove(r) },
  ] : isLater(r) ? [
    { icon: Check, label: 'Done', run: () => done(r) },
    { icon: Clock, label: 'Keep 14 days', run: () => attempt(() => s.saveLater(db, r), 'Kept for 14 days') },
    { icon: BookmarkIcon, label: 'Move to bookmarks', run: () => laterToBookmark(r) },
  ] : [{ icon: BookmarkIcon, label: 'Bookmark', run: () => attempt(() => s.saveBookmark(db, { url: r.url, title: r.title, folder_id: sessions.find(x => x.id === r.session_id)?.default_folder_id ?? null }), 'Bookmark saved') }];
  const settings = $derived<Item[]>([
    ...(sync ? [
      { section: 'Sync', icon: Refresh, label: 'Sync now', run: () => browser.runtime.sendMessage({ type: 'sync' }) },
      { section: 'Sync', icon: Copy, label: 'Copy sync ID', run: () => attempt(() => navigator.clipboard.writeText(sync!.id), 'Sync ID copied') },
      ...(sync.owner ? [{ section: 'Sync', icon: UserPlus, label: 'Create invite code', run: () => attempt(async () => { invite = await createInvite(sync!); }) }] : []),
      { section: 'Sync', icon: Unplug, label: 'Stop syncing', run: () => disconnect(db) },
    ] : [{ section: 'Sync', icon: Server, label: 'Connect to server', run: () => { connecting = true; } }]),
    { section: 'Backup', icon: ArchiveRestore, label: 'Automatic backup', run: () => { backingUp = true; } },
    { section: 'Backup', icon: Upload, label: 'Export as JSON', run: exportJson },
    { section: 'Backup', icon: Download, label: 'Restore from JSON', run: () => picker.click() },
    { section: 'Browser', icon: BookDown, label: 'Import browser bookmarks', run: importBookmarks },
    { section: 'Browser', icon: Pin, label: 'Sites to keep open', run: keepOpen },
  ]);
  function drop(e: DragEvent, target: string | null) {
    e.preventDefault(); over = null;
    const d = drag; drag = null;
    if (!d || d.id === target) return;
    if (d.kind === 'folder') {
      const was = folders.find(f => f.id === d.id)?.parent_id ?? null;
      void attempt(() => s.moveFolder(db, d.id, target), 'Folder moved', () => s.moveFolder(db, d.id, was));
    } else {
      const was = bookmarks.find(b => b.id === d.id)?.folder_id ?? null;
      void attempt(() => db.bookmarks.update(d.id, { folder_id: target, ...touched() }), 'Bookmark moved', () => db.bookmarks.update(d.id, { folder_id: was, ...touched() }));
    }
  }
  const dragOver = (e: DragEvent, id: string) => { if (drag) { e.preventDefault(); over = id; } };
  function keys(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); search?.focus(); search?.select(); }
    else if (e.key === 'Escape' && query && !dialog.open) query = '';
  }
</script>

<svelte:window onkeydown={keys} onhashchange={readHash} onfocus={() => void findStale()} />
<div class="app">
  <nav aria-label="Library">
    <h2>Sessions <button onclick={newSession} aria-label="New session"><Plus size={14} /></button></h2>
    {#each sessions as x (x.id)}
      <button class="item" class:on={!query && view.id === x.id} onclick={() => open('session', x.id)} ondblclick={() => switchTo(x.id)} oncontextmenu={e => show(e, sessionMenu(x))}>
        <Layers size={15} color={x.color} /><span dir="auto">{x.name}</span>{#if x.id === active}<small>Open</small>{:else if elsewhere(x)}<small>{x.open_on}</small>{/if}
      </button>
    {:else}<p>Create a session for each project you return to.</p>{/each}
    <h2>Later</h2>
    <button class="item" class:on={!query && ['later', 'archive', 'stale'].includes(view.kind)} onclick={() => { void findStale(); open('later', null); }}><Clock size={15} /><span>To deal with</span><small>{later.filter(x => !s.isArchived(x)).length || ''}</small></button>
    <h2>Folders <button onclick={newFolder} aria-label="New folder"><Plus size={14} /></button></h2>
    <button class="item" class:on={!query && view.kind === 'all'} onclick={() => open('all', null)}><BookmarkIcon size={15} /><span>All bookmarks</span></button>
    <button class="item" class:on={!query && view.kind === 'folder' && !view.id} class:over={over === 'none'} ondragover={e => { if (drag?.kind === 'bookmark') dragOver(e, 'none'); }} ondragleave={() => { over = null; }} ondrop={e => drop(e, null)} onclick={() => open('folder', null)}><Inbox size={15} /><span>Unfiled</span></button>
    {#each nodes as n (n.folder.id)}
      <button class="item" class:on={!query && view.id === n.folder.id} style:padding-inline-start="{10 + n.depth * 16}px" class:over={over === n.folder.id} draggable="true" ondragstart={() => { drag = { kind: 'folder', id: n.folder.id }; }} ondragend={() => { drag = null; over = null; }} ondragover={e => dragOver(e, n.folder.id)} ondragleave={() => { over = null; }} ondrop={e => drop(e, n.folder.id)} oncontextmenu={e => show(e, folderMenu(n))} onclick={() => open('folder', n.folder.id)}><FolderIcon size={15} /><span dir="auto">{n.folder.name}</span></button>
    {/each}
    {#if backup?.error}<p class="sync">{backup.error}{#if backup.dir && backup.error === NEEDS_OK} <button class="allow" onclick={allowBackups}>Allow</button>{/if}{#if backup.error.includes(SIGN_IN_AGAIN)} <button class="allow" onclick={signInAgain}>Sign in</button>{/if}</p>{/if}
    {#if sync}<p class="sync">{syncState?.error ?? (syncState ? `Synced with ${new URL(sync.url).host} as ${sync.device} at ${new Date(syncState.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Connecting')}</p>{/if}
    <button class="export" onclick={e => show(e, settings)}><Gear size={15} />Settings</button>
    <input bind:this={picker} type="file" accept=".json" hidden onchange={importFile} />
    <input bind:this={colour} type="color" class="ghost" tabindex="-1" aria-hidden="true" onchange={e => { if (picking) void db.sessions.update(picking.id, { color: e.currentTarget.value, ...touched() }); }} />
  </nav>
  <main>
    {#if review && tabsReady && sessions.some(x => x.id === review)}
      {#key review}<Review name={sessions.find(x => x.id === review)!.name} tabs={tabs.filter(t => t.session_id === review).sort((a, b) => a.position - b.position)} finish={finishReview} cancel={() => { review = null; }} />{/key}
    {:else}
    {#if lost}
      <div class="lost" role="alert">
        <p><strong>Daftar's data is missing.</strong> The browser replaced Daftar's database with an empty one, which it does when it finds the database damaged, for example after a crash. On {new Date(lost.at).toLocaleString()} Daftar held {lost.records} records.</p>
        <p>{#if lastFile}Your latest backup is <code dir="ltr">{lastFile.path}</code>, from {new Date(lastFile.at).toLocaleString()}.{:else}Restore it from a backup file (Downloads/Daftar) or an exported JSON file.{/if} Then turn automatic backup on again in Settings.</p>
        <footer><button onclick={forgetLost}>Dismiss</button><button onclick={restoreFromDrive}>Restore from Google Drive</button><button class="main" onclick={() => picker.click()}>Restore from a file</button></footer>
      </div>
    {/if}
    <input bind:this={search} bind:value={query} oninput={() => { top = 0; }} type="search" dir="auto" placeholder="Search sessions, Later and bookmarks (Ctrl+K)" aria-label="Search" />
    <header>
      <h1 dir="auto">{heading}</h1>
      {#if !query && session}
        {@const x = session}
        {#if x.id === active}<button class="main" disabled={busy} onclick={() => { review = x.id; }}>End session</button>
        {:else}<button class="main" disabled={busy} onclick={() => switchTo(x.id)}>{switchLabel(x)}</button>{/if}
        <button class="more" aria-label="More for this session" onclick={e => show(e, sessionMenu(x))}><Ellipsis size={16} /></button>
      {:else if !query && node}
        {@const n = node}
        <button class="more" aria-label="More for this folder" onclick={e => show(e, folderMenu(n))}><Ellipsis size={16} /></button>
      {:else if !query && view.kind === 'later'}<button onclick={() => open('archive', null)}><Archive size={14} />Archive</button>
      {:else if !query && ['archive', 'stale'].includes(view.kind)}<button onclick={() => open('later', null)}>Back to Later</button>{/if}
    </header>
    {#if view.kind === 'later' && !query && stale.length}<button class="offer" onclick={() => open('stale', null)}>{stale.length} {stale.length === 1 ? 'tab has' : 'tabs have'} gone untouched for 7 days. Review</button>{/if}
    {#key `${view.kind}${view.id}${query}`}
      <div class="list" bind:clientHeight={height} onscroll={e => { top = e.currentTarget.scrollTop; }}>
        <ul style:height="{rows.length * ROW}px">
          {#each shown as r, i (r.id)}
            <li style:transform="translateY({(first + i) * ROW}px)" oncontextmenu={e => show(e, rowMenu(r))}>
              <a href={r.url} target="_blank" rel="noreferrer" draggable={isBookmark(r)} ondragstart={() => { drag = { kind: 'bookmark', id: r.id }; }} ondragend={() => { drag = null; over = null; }}>
                <img src={`/_favicon/?pageUrl=${encodeURIComponent(r.url)}&size=32`} alt="" width="16" height="16" />
                <span dir="auto">{r.title}</span><small>{isLater(r) && !s.isArchived(r) ? `${s.daysLeft(r)} days left` : domain(r.url)}</small>
              </a>
              <div class="acts">
              {#if isLater(r)}<button onclick={() => done(r)}><Check size={14} />Done</button>{/if}
              <button class="more" aria-label="More for this link" onclick={e => show(e, rowMenu(r))}><Ellipsis size={16} /></button>
              </div>
            </li>
          {/each}
        </ul>
        {#if view.kind === 'stale' && !query}
          {#each stale as t (t.id)}<label class="stale"><input type="checkbox" checked={!t.keep} onchange={e => { t.keep = !e.currentTarget.checked; }} /><span dir="auto">{t.title}</span><small>{domain(t.url)}</small></label>{/each}
          {#if stale.length}<button class="main" disabled={busy || stale.every(t => t.keep)} onclick={moveStale}>Move {stale.filter(t => !t.keep).length} tabs to Later</button>
          {:else}<p>No tabs have gone untouched for 7 days.</p>{/if}
        {:else if !rows.length}<p>{query ? 'Nothing matches. Try part of the title or address.' : view.kind === 'session' ? 'No tabs saved. Switch to this session and open some.' : view.kind === 'later' ? 'Nothing waiting. Right-click a tab to save it for later.' : view.kind === 'archive' ? 'Later items arrive here after 14 days.' : 'No bookmarks here. Press Alt+Shift+S on any page to save it.'}</p>{/if}
      </div>
    {/key}
    {/if}
    <div class="notice" role="status">{notice}{#if undo}<button onclick={() => attempt(undo!, 'Restored')}>Undo</button>{/if}</div>
  </main>
</div>
{#if menu}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade" onclick={hide} oncontextmenu={e => { e.preventDefault(); hide(); }}></div>
  <div class="menu" role="menu" tabindex="-1" use:first1 onkeydown={menuKeys} style:left="{menu.x}px" style:top="{menu.y}px">
    {#each menu.items as m, i}{@const Icon = m.icon}{#if m.section && m.section !== menu.items[i - 1]?.section}<h3>{m.section}</h3>{/if}<button role="menuitem" onclick={() => { hide(); void m.run(); }}><Icon size={15} />{m.label}</button>{/each}
  </div>
{/if}
{#if invite && sync}<Invite code={invite} url={sync.url} close={() => { invite = ''; }} />{/if}
{#if backingUp}<Backup {db} settings={backup} close={() => { backingUp = false; }} restoreDrive={() => { backingUp = false; void restoreFromDrive(); }} />{/if}
{#if connecting}<Connect {db} close={text => { connecting = false; if (text) notice = text; }} />{/if}
<dialog bind:this={dialog} onclose={() => { ask = null; }}>
  {#if ask}
    <form onsubmit={e => { e.preventDefault(); const a = ask!; void attempt(() => a.run(a.value)); dialog.close(); }}>
      <label>{ask.title}<!-- svelte-ignore a11y_autofocus --><input type={ask.secret ? 'password' : 'text'} bind:value={ask.value} autofocus dir="auto" list={ask.paths ? 'paths' : undefined} placeholder={ask.paths ? 'dev/ui/icons' : ''} /></label>
      <datalist id="paths">{#each nodes as n}<option value={n.path}></option>{/each}</datalist>
      <footer><button type="button" onclick={() => dialog.close()}>Cancel</button><button class="main">{ask.action}</button></footer>
    </form>
  {/if}
</dialog>

<style>
  .app { display: grid; grid-template-columns: 240px 1fr; height: 100vh; background: var(--tint); }
  nav { padding: 16px 10px; overflow: auto; display: flex; flex-direction: column; gap: 1px; }
  h2 { font-size: 12px; font-weight: 600; color: var(--slate); margin: 12px 0 2px; padding-inline-start: 10px; display: flex; justify-content: space-between; align-items: center; }
  nav p { color: var(--slate); margin: 4px 10px; }
  .item { display: flex; align-items: center; gap: 8px; text-align: start; min-height: 30px; flex: none; }
  .item span { flex: 1; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item.on { background: var(--pick); font-weight: 550; }
  .app button, .menu button { display: flex; align-items: center; gap: 8px; } .app :global(svg), .menu :global(svg) { flex: none; }
  nav :global(svg:not([stroke^='#'])), .menu :global(svg) { color: var(--slate); }
  small { color: var(--slate); font-size: 12px; }
  .export { margin-top: auto; text-align: start; color: var(--slate); }
  .stale { display: flex; align-items: center; gap: 12px; height: 44px; padding-inline: 10px; font-weight: 400; } .stale input { width: auto; } .stale span { flex: 1; text-align: left; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  nav .sync { margin-top: auto; } nav .sync + .sync { margin-top: 4px; } .sync + .export { margin-top: 0; }
  .over { outline: 2px solid var(--accent); outline-offset: -2px; }
  .more { font-size: 16px; line-height: 1; } .ghost { position: fixed; left: 200px; bottom: 60px; opacity: 0; pointer-events: none; }
  .offer { text-align: start; background: var(--tint); padding: 10px 12px; margin-bottom: 8px; border-radius: 8px; }
  .shade { position: fixed; inset: 0; z-index: 2; }
  .menu { position: fixed; z-index: 3; width: 220px; padding: 5px; display: grid; background: var(--sheet); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 12px 36px rgb(20 30 50 / .24); animation: pop 120ms ease-out; }
  .menu h3 { margin: 6px 10px 2px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--slate); } .menu h3:not(:first-child) { border-top: 1px solid var(--line); margin-top: 5px; padding-top: 8px; }
  .menu button { text-align: start; } .menu button:focus { background: var(--pick); outline: none; }
  main { background: var(--sheet); margin: 8px; margin-inline-start: 0; border-radius: 12px; padding: 16px 20px 0; display: flex; flex-direction: column; min-width: 0; min-height: 0; position: relative; }
  main > input { background: var(--bg); border-color: transparent; padding: 10px 14px; }
  header { display: flex; align-items: center; gap: 6px; min-height: 64px; }
  h1 { flex: 1; font-size: 22px; font-weight: 620; letter-spacing: -.015em; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .list { flex: 1; overflow: auto; min-height: 0; margin-inline: -10px; }
  ul { list-style: none; margin: 0; padding: 0; position: relative; }
  li { position: absolute; inset-inline: 0; height: 44px; display: flex; align-items: center; border-radius: 8px; }
  li:hover, li:focus-within { background: var(--bg); }
  .acts { position: absolute; inset-inline-end: 6px; display: flex; background: var(--bg); padding-inline-start: 10px; opacity: 0; pointer-events: none; }
  li:hover .acts, li:focus-within .acts { opacity: 1; pointer-events: auto; }
  a { flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; gap: 12px; padding-inline: 10px; color: inherit; text-decoration: none; }
  a span { flex: 1; text-align: left; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .list p { color: var(--slate); padding: 24px 10px; font-size: 15px; }
  .lost { border: 1px solid light-dark(#e3b4aa, #7a3a30); background: light-dark(#fdf1ee, #2c1a17); border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; display: grid; gap: 6px; }
  .lost p { margin: 0; } .lost code { word-break: break-all; } .lost footer { display: flex; justify-content: flex-end; gap: 6px; }
  .sync .allow { display: inline-flex; padding: 1px 8px; margin-inline-start: 4px; }
  .notice { min-height: 36px; display: flex; align-items: center; gap: 8px; color: var(--slate); }
  dialog { border: 1px solid var(--line); border-radius: 14px; padding: 20px; width: 400px; background: var(--sheet); color: var(--ink); box-shadow: 0 24px 60px rgb(20 30 50 / .28); }
  dialog[open] { animation: pop 140ms ease-out; }
  dialog::backdrop { background: rgb(20 30 50 / .25); }
  @keyframes pop { from { opacity: 0; transform: scale(.97); } }
  label { display: grid; gap: 8px; font-weight: 600; } label input { font-weight: 400; }
  footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 16px; }
  @media (max-width: 640px) { .app { grid-template-columns: 170px 1fr; } a small { display: none; } }
</style>
