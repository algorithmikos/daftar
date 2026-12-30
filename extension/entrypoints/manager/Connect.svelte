<script lang="ts">
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import Copy from '@lucide/svelte/icons/copy';
  import type { DaftarDB } from '../../lib/db';
  import { createLibrary, joinLibrary } from '../../lib/connect';
  import { checkAddress, connect } from '../../lib/sync';
  let { db, close }: { db: DaftarDB; close: (notice?: string) => void } = $props();
  let mode = $state<'create' | 'join'>('create'), url = $state(''), id = $state(''), invite = $state(''), device = $state('');
  let password = $state(''), again = $state(''), visible = $state(false), busy = $state(false), error = $state(''), made = $state(''), copied = $state(false);
  const show = (n: HTMLDialogElement) => n.showModal();
  // Filled in from a restored backup, which remembers the server but never the password.
  $effect(() => { void db.meta.get('server_hint').then(r => {
    const h = r?.value as { url: string; id: string; device: string } | undefined;
    if (h && !url && !id) { mode = 'join'; url = h.url; id = h.id; device = h.device; }
  }); });
  async function submit(e: SubmitEvent) {
    e.preventDefault(); busy = true; error = '';
    try {
      const { protocol, hostname } = new URL(checkAddress(url));
      // Must come first: the browser only shows this question straight after a click.
      if (!await browser.permissions.request({ origins: [`${protocol}//${hostname}/*`] })) throw new Error('Daftar needs permission to reach your server');
      if (mode === 'create' && again !== password) throw new Error('The passwords do not match');
      const c = await (mode === 'create' ? createLibrary(url, invite, password, device) : joinLibrary(url, id, password, device));
      await connect(db, c);
      await db.meta.delete('server_hint');
      void browser.runtime.sendMessage({ type: 'sync' });
      if (mode === 'join') return close('Connected');
      password = again = ''; made = c.id;
    } catch (x) { error = (x as Error).message; }
    busy = false;
  }
</script>
{#snippet secret(name: string, label: string, get: () => string, set: (v: string) => void)}
  <div class="field"><label for={name}>{label}</label><div class="secret">
    <input id={name} type={visible ? 'text' : 'password'} value={get()} oninput={e => set(e.currentTarget.value)} minlength="12" autocomplete="off" spellcheck="false" required />
    <button type="button" class="eye" aria-label={visible ? 'Hide password' : 'Show password'} title={visible ? 'Hide password' : 'Show password'} onclick={() => { visible = !visible; }}>{#if visible}<EyeOff size={16} />{:else}<Eye size={16} />{/if}</button>
  </div></div>
{/snippet}
<dialog use:show onclose={() => close(made ? 'Connected' : undefined)}>
  {#if made}
    <div class="form">
      <h2>Your library is ready</h2>
      <p>To add another device, enter this sync ID and your password there. Keep both in your password manager. <strong>The password cannot be recovered.</strong></p>
      <code>{made}</code>
      <footer><button type="button" onclick={async () => { await navigator.clipboard.writeText(made); copied = true; }}><Copy size={15} />{copied ? 'Copied' : 'Copy sync ID'}</button><button class="main" onclick={() => close('Connected')}>Done</button></footer>
    </div>
  {:else}
    <form class="form" onsubmit={submit}>
      <h2>Connect to your server</h2>
      <div class="modes"><button type="button" aria-pressed={mode === 'create'} onclick={() => { mode = 'create'; error = ''; }}>Create a library</button><button type="button" aria-pressed={mode === 'join'} onclick={() => { mode = 'join'; error = ''; }}>Add this device</button></div>
      <p>{mode === 'create' ? 'For your first device. Links are encrypted here before they are sent.' : 'For a library you already made on another device.'}</p>
      <label>Server address<input bind:value={url} placeholder="https://daftar.example.com" required /></label>
      {#if mode === 'create'}<label>Invite code<input bind:value={invite} autocomplete="off" spellcheck="false" placeholder="From the owner, or your setup code" required /></label>
      {:else}<label>Sync ID<input bind:value={id} autocomplete="off" spellcheck="false" required /></label>{/if}
      <label>Name of this device<input bind:value={device} placeholder="Laptop" maxlength="40" required dir="auto" /></label>
      {@render secret('pw', 'Encryption password', () => password, v => { password = v; })}
      {#if mode === 'create'}{@render secret('pw2', 'Password again', () => again, v => { again = v; })}{/if}
      <p role="alert">{error}</p>
      <footer><button type="button" onclick={() => close()}>Cancel</button><button class="main" disabled={busy}>{busy ? 'Connecting' : mode === 'create' ? 'Create library' : 'Connect'}</button></footer>
    </form>
  {/if}
</dialog>
<style>
  dialog { border: 1px solid var(--line); border-radius: 14px; padding: 22px; width: 440px; background: var(--sheet); color: var(--ink); box-shadow: 0 24px 60px rgb(20 30 50 / .28); }
  dialog::backdrop { background: rgb(20 30 50 / .25); }
  .form { display: grid; gap: 12px; } h2 { margin: 0; font-size: 17px; } p { margin: 0; color: var(--slate); } [role=alert]:empty { display: none; } [role=alert] { color: light-dark(#a83a2a, #f0968a); }
  .modes { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; padding: 2px; border-radius: 9px; background: color-mix(in oklab, var(--ink) 9%, transparent); }
  .modes [aria-pressed=true] { background: var(--sheet); font-weight: 600; }
  code { font: 14px/1.5 ui-monospace, monospace; padding: 10px; border-radius: 8px; background: var(--bg); overflow-wrap: anywhere; user-select: all; }
  label { display: grid; gap: 5px; font-weight: 550; } input { font-weight: 400; }
  .field { display: grid; gap: 5px; } .secret { position: relative; } .secret input { padding-inline-end: 40px; }
  .eye { position: absolute; inset-inline-end: 4px; top: 50%; translate: 0 -50%; display: flex; padding: 7px; color: var(--slate); }
  footer { display: flex; justify-content: flex-end; gap: 6px; } footer button { display: flex; align-items: center; gap: 8px; }
</style>
