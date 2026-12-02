<script lang="ts">
  import '../../lib/ui.css';
  import { DaftarDB } from '../../lib/db';
  import { commands, type Command, type Context } from '../../lib/commands';
  import { ensureFolderPath, saveBookmark, suggestFolder } from '../../lib/store';
  import { deviceName } from '../../lib/sync';
import { domain, tree } from '../../lib/paths';
  import Bookmark from '@lucide/svelte/icons/bookmark';
  import Clock from '@lucide/svelte/icons/clock';
  import Layers from '@lucide/svelte/icons/layers';
  import Link from '@lucide/svelte/icons/link';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import Plus from '@lucide/svelte/icons/plus';
  import Notebook from '@lucide/svelte/icons/notebook-tabs';
  import Laptop from '@lucide/svelte/icons/laptop';
  const ICON = { save: Bookmark, later: Clock, switch: Layers, open: Link, end: CircleCheck, start: Plus, manager: Notebook };
  const db = new DaftarDB();
  let ctx = $state.raw<Context | null>(null), input = $state(''), at = $state(0), status = $state(''), busy = $state(false);
  let title = $state(''), url = '', windowId: number | undefined, tabId: number | undefined, already = $state('');
  const list = $derived(ctx ? commands(ctx, input) : []);
  const live = <T extends { deleted_at: number | null }>(rows: T[]) => rows.filter(x => !x.deleted_at);
  void (async () => {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    url = tab?.url ?? ''; title = tab?.title || url; windowId = tab?.windowId; tabId = tab?.id;
    const [folders, sessions, bookmarks, later, tabs, active, suggested, device] = await Promise.all([
      db.folders.toArray(), db.sessions.toArray(), db.bookmarks.toArray(), db.later_items.toArray(), db.session_tabs.toArray(),
      db.meta.get('active_session'), suggestFolder(db, url), deviceName(db)]);
    ctx = { folders, sessions: live(sessions).sort((a, b) => a.created_at - b.created_at), bookmarks: live(bookmarks), later: live(later), tabs: live(tabs), active: active?.value as string, device, suggested, pinned: !!tab?.pinned };
    const color = ctx.sessions.find(x => x.id === ctx!.active)?.color;
    if (color) document.documentElement.style.setProperty('--accent', color);
    const hit = ctx.bookmarks.find(b => b.url === url);
    if (hit) already = `Already in ${tree(folders).find(n => n.folder.id === hit.folder_id)?.path ?? 'Unfiled'}`;
  })().catch(e => { status = `Daftar could not load: ${e.message}`; });

  async function send(msg: object) {
    const r = await browser.runtime.sendMessage({ ...msg, windowId });
    if (!r?.ok) throw new Error(r?.error ?? 'Daftar did not answer. Reload it in brave://extensions.');
    return r.result;
  }
  async function run(c: Command | undefined) {
    if (!c || busy) return;
    busy = true; status = '';
    try {
      if (c.do === 'save') {
        const folder_id = await ensureFolderPath(db, c.path);
        await saveBookmark(db, { url, title, folder_id, ...(c.tags.length ? { tags: c.tags } : {}) });
        await db.meta.put({ key: 'site:' + domain(url), value: folder_id });
        void browser.runtime.sendMessage({ type: 'menus' }).catch(() => {});
        status = `Saved in ${c.path || 'Unfiled'}`;
      } else if (c.do === 'later') { await send({ type: 'later', tabId }); status = 'Saved for later'; }
      else if (c.do === 'switch') { await send({ type: 'switch-session', sessionId: c.id, takeover: c.takeover }); status = 'Session switched'; }
      else if (c.do === 'start') status = `Session started with ${(await send({ type: 'start-session', name: c.name })).saved} tabs`;
      else if (c.do === 'open') await send({ type: 'open-url', url: c.url });
      else await send({ type: 'manager', hash: c.do === 'end' ? '#end=' + c.id : '' });
      setTimeout(() => window.close(), status ? 600 : 0);
    } catch (e) { status = `Not done: ${(e as Error).message}`; busy = false; }
  }
  function keys(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') at = (at + 1) % Math.max(1, list.length);
    else if (e.key === 'ArrowUp') at = (at - 1 + list.length) % Math.max(1, list.length);
    else if (e.key === 'Enter') void run(list[at]);
    else return;
    e.preventDefault();
  }
  const focus = (n: HTMLInputElement) => n.focus();
</script>
<div class="pop">
  <input use:focus bind:value={input} oninput={() => { at = 0; }} onkeydown={keys} dir="auto" placeholder="Type a folder, session or link" aria-label="Type a folder, session or link" role="combobox" aria-expanded="true" aria-controls="list" aria-activedescendant={list[at] ? 'c' + at : undefined} />
  <ul id="list" role="listbox" aria-label="Actions">
    {#each list as c, i (c.key)}
      {@const Icon = c.do === 'switch' && c.takeover ? Laptop : ICON[c.do]}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li id={'c' + i} role="option" aria-selected={i === at} onclick={() => run(c)} onpointermove={() => { at = i; }}>
        <Icon size={16} color={c.color ?? 'var(--slate)'} aria-hidden="true" /><span dir="auto">{c.label}</span><small>{c.detail}</small>
      </li>
    {/each}
  </ul>
  <footer role="status">{#if status}{status}{:else}<span dir="auto">{title}</span>{#if already}<small>{already}</small>{/if}{/if}</footer>
</div>
<style>
  .pop { width: 420px; background: var(--sheet); }
  input { border: 0 !important; border-radius: 0 !important; background: var(--tint) !important; font-size: 17px; padding: 14px 18px !important; outline: none; }
  ul { list-style: none; margin: 0; padding: 6px; }
  li { display: flex; align-items: center; gap: 10px; height: 36px; padding-inline: 12px; border-radius: 8px; }
  li[aria-selected=true] { background: var(--pick); }
  li span, footer span { flex: 1; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  li span { font-size: 14px; } li :global(svg) { flex: none; }
  small { color: var(--slate); font-size: 12px; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  footer { display: flex; gap: 10px; padding: 9px 18px; border-top: 1px solid var(--line); color: var(--slate); min-height: 37px; }
</style>
