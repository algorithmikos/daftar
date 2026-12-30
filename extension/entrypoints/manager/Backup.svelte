<script lang="ts">
  import type { DaftarDB } from '../../lib/db';
  import type { BackupSettings } from '../../lib/backup';
  import { newBackupKey } from '../../lib/backup-key';
  let { db, settings, close }: { db: DaftarDB; settings: BackupSettings | undefined; close: () => void } = $props();
  let every = $state<'day' | 'week'>('day'), password = $state(''), again = $state(''), visible = $state(false), busy = $state(false), error = $state('');
  const show = (n: HTMLDialogElement) => n.showModal();
  const now = () => browser.runtime.sendMessage({ type: 'backup' });
  // Must come first after a click: the browser shows the folder chooser only then.
  const pick = () => (window as any).showDirectoryPicker({ id: 'daftar-backups', mode: 'readwrite', startIn: 'downloads' })
    .catch((e: Error) => { throw new Error(e.name === 'AbortError' ? 'Choose a folder for the backups' : e.message); }) as Promise<FileSystemDirectoryHandle>;
  async function turnOn(e: SubmitEvent) {
    e.preventDefault(); busy = true; error = '';
    try {
      // Brave hides the folder chooser unless a flag is on: then the browser's downloads are used.
      const canPick = 'showDirectoryPicker' in window;
      if (!canPick && !await browser.permissions.request({ permissions: ['downloads'] })) throw new Error('Daftar needs permission to save files');
      if (password !== again) throw new Error('The passwords do not match');
      const dir = canPick ? await pick() : undefined;
      await db.meta.put({ key: 'backup', value: { ...(password ? await newBackupKey(password) : {}), dir, every } });
      password = again = '';
      await now();
    } catch (x) { error = (x as Error).message; }
    busy = false;
  }
  // Brave keeps "Ask where to save" on by default, and an extension cannot get around it.
  const ASKS = 'Brave asks where to save each backup, unless "Ask where to save each file before downloading" is off in brave://settings/downloads. Choose Downloads/Daftar and press Save.';
  async function setEvery(v: 'day' | 'week') {
    const s = (await db.meta.get('backup'))?.value as BackupSettings;
    await db.meta.put({ key: 'backup', value: { ...s, every: v } });
  }
  async function change() {
    error = '';
    try {
      const dir = await pick();
      const s = (await db.meta.get('backup'))?.value as BackupSettings;
      await db.meta.put({ key: 'backup', value: { ...s, dir, error: null, failedAt: undefined } });
      await now();
    } catch (x) { error = (x as Error).message; }
  }
</script>
<dialog use:show onclose={close}>
  <h2>Automatic backup</h2>
  {#if settings}
    <p>Saved {settings.every === 'week' ? 'once a week' : 'once a day'}, while you are using the browser, in {#if settings.dir}the folder <strong>{settings.dir.name}</strong>{:else}<strong>Downloads/Daftar</strong>, through the browser's downloads{/if}, {settings.key ? 'encrypted with your password' : 'as readable text'}. Each file is named by its date, and only the last 7 are kept.</p>
    {#if !settings.dir}<p class="asks">{ASKS}</p>{/if}
    <label class="row">Back up<select value={settings.every ?? 'day'} onchange={e => setEvery(e.currentTarget.value as 'day' | 'week')}><option value="day">every day</option><option value="week">every week</option></select></label>
    <p role="status">{settings.error ?? (settings.last ? `Last backup: ${new Date(settings.last).toLocaleString()}` : 'No backup yet')}</p>
    <p role="alert">{error}</p>
    <footer><button onclick={() => db.meta.delete('backup')}>Turn off</button>{#if 'showDirectoryPicker' in window}<button onclick={change}>{settings.dir ? 'Change folder' : 'Choose folder'}</button>{/if}<button disabled={busy} onclick={async () => { busy = true; await now(); busy = false; }}>Back up now</button><button class="main" onclick={close}>Done</button></footer>
  {:else}
    <form onsubmit={turnOn}>
      <p>Saves everything to a file, so it survives if Daftar's data is lost. Each file is named by its date, and only the last 7 are kept. It happens while you are using the browser, never while you are away.</p>
      {#if !('showDirectoryPicker' in window)}<p class="asks">{ASKS}</p>{/if}
      <label class="row">Back up<select bind:value={every}><option value="day">every day</option><option value="week">every week</option></select></label>
      <label>Password (optional)<input type={visible ? 'text' : 'password'} bind:value={password} minlength="12" autocomplete="off" spellcheck="false" /></label>
      {#if password}<label>Password again<input type={visible ? 'text' : 'password'} bind:value={again} autocomplete="off" spellcheck="false" required /></label>
        <label class="row"><input type="checkbox" bind:checked={visible} />Show password</label>
        <p>Without this password the backups cannot be opened. It cannot be recovered.</p>
      {:else}<p>Without a password, anyone who can open the folder can read your links.</p>{/if}
      <p role="alert">{error}</p>
      <footer><button type="button" onclick={close}>Cancel</button><button class="main" disabled={busy}>{'showDirectoryPicker' in window ? 'Choose folder and turn on' : 'Turn on'}</button></footer>
    </form>
  {/if}
</dialog>
<style>
  dialog { border: 1px solid var(--line); border-radius: 14px; padding: 22px; width: 440px; background: var(--sheet); color: var(--ink); box-shadow: 0 24px 60px rgb(20 30 50 / .28); }
  dialog::backdrop { background: rgb(20 30 50 / .25); }
  form { display: grid; gap: 12px; } h2 { margin: 0 0 10px; font-size: 17px; } p { margin: 0; color: var(--slate); } p + p { margin-top: 8px; } form p + p { margin: 0; }
  [role=alert]:empty { display: none; } [role=alert] { color: light-dark(#a83a2a, #f0968a); }
  label { display: grid; gap: 5px; font-weight: 550; } input { font-weight: 400; } .row { display: flex; align-items: center; gap: 8px; font-weight: 400; } .row input { width: auto; }
  .asks { padding: 8px 10px; border-radius: 8px; background: var(--pick); color: var(--ink); } select { margin-inline-start: 8px; width: auto; }
  footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 14px; }
</style>
