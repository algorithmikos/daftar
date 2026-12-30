<script lang="ts">
  import type { DaftarDB } from '../../lib/db';
  import type { BackupSettings } from '../../lib/backup';
  import { newBackupKey } from '../../lib/backup-key';
  import { clientId, setClientId, signIn, signOut } from '../../lib/drive';
  import Copy from '@lucide/svelte/icons/copy';
  let { db, settings, close, restoreDrive }: { db: DaftarDB; settings: BackupSettings | undefined; close: () => void; restoreDrive: () => void } = $props();
  let to = $state<'file' | 'drive'>('drive'), client = $state(''), typed = $state(''), copied = $state(false), every = $state<'day' | 'week'>('day'), account = $state(''), password = $state(''), again = $state(''), visible = $state(false), busy = $state(false), error = $state('');
  const show = (n: HTMLDialogElement) => n.showModal();
  void clientId().then(v => { client = v; });
  // The address Google sends the sign-in back to. Fixed by the extension ID, so the same for every copy of Daftar.
  const redirect = browser.identity.getRedirectURL();
  async function saveClient() {
    error = '';
    try { await setClientId(typed); client = typed.trim(); } catch (x) { error = (x as Error).message; }
  }
  const now = () => browser.runtime.sendMessage({ type: 'backup' });
  // Must come first after a click: the browser shows the folder chooser only then.
  const pick = () => (window as any).showDirectoryPicker({ id: 'daftar-backups', mode: 'readwrite', startIn: 'downloads' })
    .catch((e: Error) => { throw new Error(e.name === 'AbortError' ? 'Choose a folder for the backups' : e.message); }) as Promise<FileSystemDirectoryHandle>;
  async function turnOn(e: SubmitEvent) {
    e.preventDefault(); busy = true; error = '';
    try {
      if (password !== again) throw new Error('The passwords do not match');
      if (to === 'drive' && !account) throw new Error('Sign in with Google first');
      // Links in someone else's cloud are always encrypted.
      if (to === 'drive' && !password) throw new Error('Choose a password: backups in Google Drive are always encrypted');
      // Brave hides the folder chooser unless a flag is on: then the browser's downloads are used.
      const canPick = to === 'file' && 'showDirectoryPicker' in window;
      if (to === 'file' && !canPick && !await browser.permissions.request({ permissions: ['downloads'] })) throw new Error('Daftar needs permission to save files');
      const dir = canPick ? await pick() : undefined;
      await db.meta.put({ key: 'backup', value: { ...(password ? await newBackupKey(password) : {}), to, dir, every, ...(to === 'drive' ? { account } : {}) } });
      password = again = '';
      await now();
    } catch (x) { error = (x as Error).message; }
    busy = false;
  }
  // Brave keeps "Ask where to save" on by default, and an extension cannot get around it.
  const ASKS = 'Brave asks where to save each backup, unless "Ask where to save each file before downloading" is off in brave://settings/downloads. Choose Downloads/Daftar and press Save.';
  async function google(choose: boolean) {
    error = '';
    try { account = (await signIn(choose)).account; } catch (x) { error = (x as Error).message; }
  }
  async function leave() {
    await signOut(settings?.account);
    await db.meta.delete('backup');
  }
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
    <p>Saved {settings.every === 'week' ? 'once a week' : 'once a day'}, while you are using the browser, in {#if settings.to === 'drive'}<strong>Google Drive</strong>, in a hidden folder only Daftar can see{:else if settings.dir}the folder <strong>{settings.dir.name}</strong>{:else}<strong>Downloads/Daftar</strong>, through the browser's downloads{/if}, {settings.key ? 'encrypted with your password' : 'as readable text'}. Each file is named by its date, and only the last 7 are kept.</p>
    {#if settings.to === 'drive'}<p>Google account: <strong>{settings.account || 'unknown'}</strong></p>{/if}
    {#if settings.to !== 'drive' && !settings.dir}<p class="asks">{ASKS}</p>{/if}
    <label class="row">Back up<select value={settings.every ?? 'day'} onchange={e => setEvery(e.currentTarget.value as 'day' | 'week')}><option value="day">every day</option><option value="week">every week</option></select></label>
    <p role="status">{settings.error ?? (settings.last ? `Last backup: ${new Date(settings.last).toLocaleString()}` : 'No backup yet')}</p>
    <p role="alert">{error}</p>
    <footer>{#if settings.to === 'drive'}<button onclick={leave}>Sign out</button>{:else}<button onclick={() => db.meta.delete('backup')}>Turn off</button>{/if}{#if settings.to === 'drive'}<button onclick={restoreDrive}>Restore</button>{/if}{#if settings.to !== 'drive' && 'showDirectoryPicker' in window}<button onclick={change}>{settings.dir ? 'Change folder' : 'Choose folder'}</button>{/if}<button disabled={busy} onclick={async () => { busy = true; await now(); busy = false; }}>Back up now</button><button class="main" onclick={close}>Done</button></footer>
  {:else}
    <form onsubmit={turnOn}>
      <p>Saves everything, so it survives if Daftar's data is lost. Each backup is named by its date, and only the last 7 are kept. It happens while you are using the browser, never while you are away.</p>
      <div class="modes"><button type="button" aria-pressed={to === 'drive'} onclick={() => { to = 'drive'; }}>Google Drive</button><button type="button" aria-pressed={to === 'file'} onclick={() => { to = 'file'; }}>File on this computer</button></div>
      {#if to === 'drive' && !client}
        <p>Your backups go to your own Google Drive, through your own free Google Cloud project. Set it up once (about 10 minutes):</p>
        <ol>
          <li>Open <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud</a> and create a project named Daftar.</li>
          <li>Enable the <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">Google Drive API</a>.</li>
          <li>In <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Google Auth Platform</a>, press Get started: name Daftar, audience External, your email.</li>
          <li>In <strong>Data access</strong>, add the scopes <code>openid</code>, <code>…/auth/userinfo.email</code> and <code>…/auth/drive.appdata</code>.</li>
          <li>In <strong>Audience</strong>, add your Gmail address as a test user.</li>
          <li>In <strong>Clients</strong>, create a client of type <strong>Web application</strong>, with this authorised redirect URI:
            <span class="uri"><code>{redirect}</code><button type="button" aria-label="Copy" onclick={async () => { await navigator.clipboard.writeText(redirect); copied = true; }}><Copy size={14} />{copied ? 'Copied' : 'Copy'}</button></span></li>
          <li>Copy its <strong>Client ID</strong> and paste it here.</li>
        </ol>
        <label>Client ID<input bind:value={typed} placeholder="….apps.googleusercontent.com" autocomplete="off" spellcheck="false" /></label>
        <button type="button" class="google" onclick={saveClient}>Save client ID</button>
      {:else if to === 'drive'}<p>In a hidden folder of your own Google Drive that only Daftar can see. Daftar cannot see anything else in your Drive. Nothing to answer each time.</p>
        {#if account}<p class="account">Signed in as <strong>{account}</strong> <button type="button" onclick={() => google(true)}>Use another account</button></p>
        {:else}<button type="button" class="google" onclick={() => google(false)}>Sign in with Google</button>{/if}
      {:else if !('showDirectoryPicker' in window)}<p class="asks">{ASKS}</p>{/if}
      {#if to === 'file' || client}
      <label class="row">Back up<select bind:value={every}><option value="day">every day</option><option value="week">every week</option></select></label>
      <label>Password{to === 'drive' ? '' : ' (optional)'}<input type={visible ? 'text' : 'password'} bind:value={password} minlength="12" autocomplete="off" spellcheck="false" /></label>
      {#if password}<label>Password again<input type={visible ? 'text' : 'password'} bind:value={again} autocomplete="off" spellcheck="false" required /></label>
        <label class="row"><input type="checkbox" bind:checked={visible} />Show password</label>
        <p>Without this password the backups cannot be opened. It cannot be recovered.</p>
      {:else if to === 'file'}<p>Without a password, anyone who can open the folder can read your links.</p>{/if}
      {/if}
      <p role="alert">{error}</p>
      <footer><button type="button" onclick={close}>Cancel</button><button class="main" disabled={busy || (to === 'drive' && !client)}>{to === 'drive' ? 'Turn on' : 'showDirectoryPicker' in window ? 'Choose folder and turn on' : 'Turn on'}</button></footer>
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
  .modes { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; padding: 2px; border-radius: 9px; background: color-mix(in oklab, var(--ink) 9%, transparent); }
  .modes [aria-pressed=true] { background: var(--sheet); font-weight: 600; }
  .google { justify-self: start; font-weight: 600; } .account { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  ol { margin: 0; padding-inline-start: 20px; display: grid; gap: 6px; color: var(--slate); } ol code, .uri code { font-size: 12px; overflow-wrap: anywhere; }
  .uri { display: flex; align-items: center; gap: 6px; margin-top: 4px; } .uri code { padding: 4px 6px; border-radius: 6px; background: var(--pick); }
  dialog { max-height: 90vh; overflow: auto; }
  footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 14px; }
</style>
