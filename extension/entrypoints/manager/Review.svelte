<script lang="ts">
  import type { SessionTab } from '../../lib/db';
  import type { Choice, Reviewed } from '../../lib/cleanup';
  import { domain } from '../../lib/paths';
  import Bookmark from '@lucide/svelte/icons/bookmark';
  import Clock from '@lucide/svelte/icons/clock';
  import Archive from '@lucide/svelte/icons/archive';
  const ICON = { bookmark: Bookmark, later: Clock, drop: Archive };
  let { name, tabs, finish, cancel }: { name: string; tabs: SessionTab[]; finish: (r: Reviewed[]) => void; cancel: () => void } = $props();
  // A fixed copy: autosave must not reorder the list during the review.
  // svelte-ignore state_referenced_locally
  let rows = $state<Reviewed[]>(tabs.map(t => ({ url: t.url, title: t.title, choice: 'drop' as Choice })));
  let at = $state(0), box: HTMLElement;
  const LABEL: Record<Choice, string> = { bookmark: 'Bookmark', later: 'Later', drop: 'Drop' };
  const KEY: Record<string, Choice> = { b: 'bookmark', l: 'later', d: 'drop' };
  const go = (i: number) => { at = Math.max(0, Math.min(rows.length - 1, i)); box.children[at]?.scrollIntoView({ block: 'nearest' }); };
  function keys(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const c = KEY[e.key.toLowerCase()];
    if (c && rows[at]) { rows[at]!.choice = c; go(at + 1); }
    else if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Escape') cancel();
    else return;
    e.preventDefault();
  }
  const count = (c: Choice) => rows.filter(r => r.choice === c).length;
</script>
<svelte:window onkeydown={keys} />
<header><h1 dir="auto">End {name}</h1><button onclick={cancel}>Cancel</button><button class="main" onclick={() => finish($state.snapshot(rows))}>End session</button></header>
<p>Press B to bookmark, L for later or D to drop. Dropped tabs go to the Later archive.</p>
<ul bind:this={box}>
  {#each rows as r, i (r.url)}
    <li class:at={i === at}>
      <span dir="auto">{r.title}</span><small>{domain(r.url)}</small>
      {#each ['bookmark', 'later', 'drop'] as const as c}{@const Icon = ICON[c]}<button aria-pressed={r.choice === c} onclick={() => { r.choice = c; at = i; }}><Icon size={14} aria-hidden="true" />{LABEL[c]}</button>{/each}
    </li>
  {/each}
</ul>
<p role="status">{count('bookmark')} to bookmark, {count('later')} for later, {count('drop')} to drop</p>
<style>
  header { display: flex; align-items: center; gap: 6px; min-height: 64px; }
  h1 { flex: 1; font-size: 22px; font-weight: 620; letter-spacing: -.015em; margin: 0; }
  p { color: var(--slate); margin: 0 0 10px; }
  ul { list-style: none; margin: 0 -10px; padding: 0; overflow: auto; flex: 1; min-height: 0; }
  li { display: flex; align-items: center; gap: 4px; height: 44px; padding-inline: 10px; border-radius: 8px; }
  li.at { background: var(--pick); }
  span { flex: 1; text-align: left; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  small { color: var(--slate); margin-inline-end: 8px; }
  li button { display: inline-flex; align-items: center; gap: 6px; }
  button[aria-pressed=true] { background: var(--ink); color: var(--bg); }
</style>
