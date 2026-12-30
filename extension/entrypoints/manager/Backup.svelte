<script lang="ts">
  import type { DaftarDB } from '../../lib/db';
  import type { BackupSettings } from '../../lib/backup';
  import { newBackupKey } from '../../lib/backup-key';
  let { db, settings, close }: { db: DaftarDB; settings: BackupSettings | undefined; close: () => void } = $props();
  let password = $state(''), again = $state(''), visible = $state(false), busy = $state(false), error = $state('');
  const show = (n: HTMLDialogElement) => n.showModal();
  const now = () => browser.runtime.sendMessage({ type: 'backup' });
  async function turnOn(e: SubmitEvent) {
    e.preventDefault(); busy = true; error = '';
    try {
      // Must come first: the browser only shows this question straight after a click.
      if (!await browser.permissions.request({ permissions: ['downloads'] })) throw new Error('Daftar needs permission to save files');
      if (password !== again) throw new Error('The passwords do not match');
      await db.meta.put({ key: 'backup', value: password ? await newBackupKey(password) : {} });
      password = again = '';
      await now();
    } catch (x) { error = (x as Error).message; }
    busy = false;
  }
</script>
<dialog use:show onclose={close}>
  <h2>Automatic backup</h2>
  {#if settings}
    <p>Saved once a day in <strong>Downloads/Daftar</strong>, {settings.key ? 'encrypted with your password' : 'as readable text'}. There is one file per day, named by its date, and only the last 7 are kept.</p>
    <p role="status">{settings.error ?? (settings.last ? `Last backup: ${new Date(settings.last).toLocaleString()}` : 'No backup yet')}</p>
    <footer><button onclick={() => db.meta.delete('backup')}>Turn off</button><button disabled={busy} onclick={async () => { busy = true; await now(); busy = false; }}>Back up now</button><button class="main" onclick={close}>Done</button></footer>
  {:else}
    <form onsubmit={turnOn}>
      <p>Saves everything once a day in Downloads/Daftar, so it survives if Daftar is removed. There is one file per day, named by its date, and only the last 7 are kept.</p>
      <label>Password (optional)<input type={visible ? 'text' : 'password'} bind:value={password} minlength="12" autocomplete="off" spellcheck="false" /></label>
      {#if password}<label>Password again<input type={visible ? 'text' : 'password'} bind:value={again} autocomplete="off" spellcheck="false" required /></label>
        <label class="row"><input type="checkbox" bind:checked={visible} />Show password</label>
        <p>Without this password the backups cannot be opened. It cannot be recovered.</p>
      {:else}<p>Without a password, anyone who can open your Downloads folder can read your links.</p>{/if}
      <p role="alert">{error}</p>
      <footer><button type="button" onclick={close}>Cancel</button><button class="main" disabled={busy}>Turn on</button></footer>
    </form>
  {/if}
</dialog>
<style>
  dialog { border: 1px solid var(--line); border-radius: 14px; padding: 22px; width: 440px; background: var(--sheet); color: var(--ink); box-shadow: 0 24px 60px rgb(20 30 50 / .28); }
  dialog::backdrop { background: rgb(20 30 50 / .25); }
  form { display: grid; gap: 12px; } h2 { margin: 0 0 10px; font-size: 17px; } p { margin: 0; color: var(--slate); } p + p { margin-top: 8px; } form p + p { margin: 0; }
  [role=alert]:empty { display: none; } [role=alert] { color: light-dark(#a83a2a, #f0968a); }
  label { display: grid; gap: 5px; font-weight: 550; } input { font-weight: 400; } .row { display: flex; align-items: center; gap: 8px; font-weight: 400; } .row input { width: auto; }
  footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 14px; }
</style>
