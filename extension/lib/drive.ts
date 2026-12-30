import { BACKUP_FILE, KEEP_DAYS } from './backup';

/**
 * Backups in Google Drive's app data folder: hidden from the Drive interface and from other apps,
 * and Daftar sees nothing else in the Drive. Sign-in goes through the browser's web sign-in window,
 * which works in Brave (Brave has no built-in Google account).
 *
 * The client ID comes from a Google Cloud project (OAuth client of type Web application, with the
 * redirect address https://<extension id>.chromiumapp.org/). It is public, not a secret.
 */
/**
 * Each person makes their own client ID in Google Cloud and pastes it into Daftar.
 * Kept in extension storage, apart from the database, so it outlives a lost database.
 */
export const CLIENT_ID_SHAPE = /^[\w-]+\.apps\.googleusercontent\.com$/;
export const clientId = async () => String((await browser.storage.local.get('google_client_id')).google_client_id ?? '');
export async function setClientId(id: string) {
  const clean = id.trim();
  if (!CLIENT_ID_SHAPE.test(clean)) throw new Error('A client ID ends in .apps.googleusercontent.com. Copy the whole line.');
  await browser.storage.local.set({ google_client_id: clean });
}
export const NO_CLIENT = 'Set up Google Drive first, in Settings → Automatic backup.';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const API = 'https://www.googleapis.com/drive/v3/files';
export const SIGN_IN_AGAIN = 'Google needs you to sign in again. Press Sign in.';

export interface DriveFile { id: string; name: string; modifiedTime: string }
export interface Http { (url: string, init?: RequestInit): Promise<Response> }

/**
 * A token lasts an hour. Without a click (interactive false) it is renewed only while Google still remembers the consent.
 * account: the address signed in with, so a browser signed in to several Google accounts always picks the same one.
 * choose: show Google's account chooser, to sign in with another account.
 */
export async function driveToken(interactive: boolean, account?: string, choose = false) {
  const client_id = await clientId();
  if (!client_id) throw new Error(NO_CLIENT);
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id, response_type: 'token', scope: `openid email ${SCOPE}`,
    redirect_uri: browser.identity.getRedirectURL(),
    ...(interactive ? choose ? { prompt: 'select_account' } : {} : { prompt: 'none' }),
    ...(account && !choose ? { login_hint: account } : {}),
  }).toString();
  let back: string | undefined;
  try { back = await browser.identity.launchWebAuthFlow({ url: url.toString(), interactive }); }
  catch (e) { throw new Error(interactive ? `Google sign-in did not finish: ${(e as Error).message}` : SIGN_IN_AGAIN); }
  const token = new URLSearchParams(new URL(back!).hash.slice(1)).get('access_token');
  if (!token) throw new Error(interactive ? 'Google did not allow access' : SIGN_IN_AGAIN);
  return token;
}

export function drive(token: string, http: Http = fetch) {
  const call = async (url: string, init: RequestInit = {}) => {
    const res = await http(url, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });
    if (res.status === 401) throw new Error(SIGN_IN_AGAIN);
    if (!res.ok) throw new Error(`Google Drive answered with error ${res.status}`);
    return res;
  };
  const list = async (): Promise<DriveFile[]> => {
    const q = new URLSearchParams({ spaces: 'appDataFolder', fields: 'files(id,name,modifiedTime)', orderBy: 'name desc', pageSize: '100', q: "name contains 'daftar-backup-'" });
    return ((await (await call(`${API}?${q}`)).json()).files ?? []).filter((f: DriveFile) => BACKUP_FILE.test(f.name));
  };
  return {
    list,
    read: async (id: string) => (await call(`${API}/${id}?alt=media`)).text(),
    /** Replaces the file of that name, or makes it. Then only the newest KEEP_DAYS files stay. */
    async save(name: string, content: string) {
      const files = await list(), same = files.find(f => f.name === name);
      if (same) await call(`https://www.googleapis.com/upload/drive/v3/files/${same.id}?uploadType=media`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: content });
      else {
        const form = new FormData();
        form.append('metadata', new Blob([JSON.stringify({ name, parents: ['appDataFolder'] })], { type: 'application/json' }));
        form.append('file', new Blob([content], { type: 'application/json' }));
        await call('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', { method: 'POST', body: form });
      }
      const names = [...new Set([name, ...files.map(f => f.name)])].sort().reverse();
      for (const f of files) if (!names.slice(0, KEEP_DAYS).includes(f.name)) await call(`${API}/${f.id}`, { method: 'DELETE' });
    },
  };
}

/** Signs in with Google and says which account it was. Needs a click. */
export async function signIn(choose = false, account?: string) {
  const token = await driveToken(true, account, choose);
  const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Google did not say which account this is');
  return { token, account: String((await res.json()).email ?? '') };
}
/** Takes back Daftar's access, as if removed in the Google account's settings. The backups stay in the Drive. */
export async function signOut(account?: string) {
  const token = await driveToken(false, account).catch(() => null);
  if (token) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `token=${token}` }).catch(() => {});
}
