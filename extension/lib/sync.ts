import { touched, type DaftarDB, type Folder } from './db';
import { seal, unseal, type Keys, type Sealed } from './seal';
export const TABLES = ['folders', 'bookmarks', 'sessions', 'session_tabs', 'later_items'] as const;
type Kind = (typeof TABLES)[number];
export interface SyncConfig extends Keys { url: string; id: string; device: string; owner?: boolean }

export function checkAddress(address: string) {
  const url = address.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(url) || !URL.canParse(url) || /[?#]/.test(url)) throw new Error('Enter the server address, such as https://daftar.example.com');
  const { protocol, hostname } = new URL(url);
  if (protocol === 'http:' && !isPrivateHost(hostname)) throw new Error('Plain http is only for private addresses, such as a VPN one. Use https.');
  return url;
}

export const bearer = (c: SyncConfig) => ({ authorization: `Bearer ${c.id}.${c.auth}` });

/** This computer, home networks, and the 100.64.0.0/10 range used by NetBird and Tailscale. */
export function isPrivateHost(host: string) {
  if (host === 'localhost' || host === '[::1]' || /^\[f[cd]/.test(host) || host.endsWith('.local')) return true;
  const ip = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!ip) return false;
  const a = +ip[1]!, b = +ip[2]!;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 100 && b >= 64 && b < 128);
}
export const config = async (db: DaftarDB) => (await db.meta.get('sync'))?.value as SyncConfig | undefined;
export const deviceName = async (db: DaftarDB) => (await config(db))?.device;

/** Marks every record unsynced, so a new or restored server receives everything. Older copies lose on the server. */
export async function connect(db: DaftarDB, c: SyncConfig) {
  await db.transaction('rw', [...TABLES.map(t => db[t]), db.meta], async () => {
    for (const t of TABLES) await (db[t] as any).toCollection().modify({ rev: null });
    await db.meta.bulkPut([{ key: 'sync', value: c }, { key: 'sync_rev', value: 0 }]);
    const active = (await db.meta.get('active_session'))?.value as string | undefined;
    if (active) await db.sessions.update(active, { open_on: c.device, ...touched() });
  });
}
export const disconnect = (db: DaftarDB) => db.meta.bulkDelete(['sync', 'sync_rev', 'sync_status']);

/** Records which device has a session open. Without sync there is only one device and nothing to record. */
export async function claim(db: DaftarDB, id: string, previous?: string) {
  const device = await deviceName(db);
  if (!device) return;
  if (previous && previous !== id) {
    const old = await db.sessions.get(previous);
    if (old?.open_on === device) await db.sessions.update(previous, { open_on: null, ...touched() });
  }
  await db.sessions.update(id, { open_on: device, ...touched() });
}

/** Two devices can each make a valid move that together form a loop. Every device breaks it at the same folder. */
export async function repairFolders(db: DaftarDB) {
  const all = new Map((await db.folders.toArray()).map(f => [f.id, f]));
  for (const start of all.values()) {
    const path: string[] = [];
    let at: Folder | undefined = start;
    while (at && !path.includes(at.id)) { path.push(at.id); at = at.parent_id ? all.get(at.parent_id) : undefined; }
    if (!at) continue;
    const id = path.slice(path.indexOf(at.id)).sort()[0]!;
    await db.folders.update(id, { parent_id: null, ...touched() });
    all.set(id, { ...all.get(id)!, parent_id: null });
  }
}

export async function syncOnce(db: DaftarDB, post: typeof fetch = fetch) {
  const c = await config(db);
  if (!c?.enc) return false;
  for (let round = 0; round < 200; round++) {
    const since = ((await db.meta.get('sync_rev'))?.value as number | undefined) ?? 0;
    const changes: Sealed[] = [], sent = new Map<string, number>();
    let size = 0, full = false;
    for (const kind of TABLES) {
      if (full) break;
      for (const record of await (db[kind] as any).filter((r: any) => r.rev === null).limit(500).toArray()) {
        if (changes.length >= 500 || size > 3_000_000) { full = true; break; }
        const s = await seal(c, kind, record);
        changes.push(s); sent.set(s.id, record.updated_at); size += s.data.length;
      }
      if (changes.length >= 500) full = true;
    }
    const res = await post(c.url + '/sync', { method: 'POST', headers: bearer(c), body: JSON.stringify({ since, changes }), signal: AbortSignal.timeout(15_000) })
      .catch(() => { throw new Error('The server cannot be reached. Changes are kept here until it can.'); });
    if (res.status === 401) throw new Error('The server does not accept this sync ID and password. Connect again.');
    if (res.status === 409) throw new Error('The server was restored from an older backup. Connect again to send everything.');
    if (!res.ok) throw new Error(`The server answered with error ${res.status}`);
    const reply = await res.json() as { rev: number; more: boolean; changes: Sealed[]; rejected: Sealed[] };
    // Decrypt everything first: one bad record means none of this reply is used.
    const incoming: { kind: Kind; record: any; sent: number | undefined }[] = [];
    for (const s of [...reply.rejected, ...reply.changes]) incoming.push({ ...await unseal(c, s) as { kind: Kind; record: any }, sent: sent.get(s.id) });
    await db.transaction('rw', [...TABLES.map(t => db[t]), db.meta], async () => {
      // Disconnected or reconnected while waiting: this reply belongs to the old connection.
      if ((await config(db))?.auth !== c.auth) return;
      for (const { kind, record, sent: was } of incoming) {
        if (!TABLES.includes(kind) || typeof record?.id !== 'string') continue;
        const mine = await (db[kind] as any).get(record.id);
        // Edited here since it was sent: keep it, and the next round sends it.
        if (mine?.rev === null && mine.updated_at !== was) continue;
        if (mine && mine.rev !== null && mine.rev >= record.rev) continue;
        await (db[kind] as any).put(record);
      }
      await repairFolders(db);
      await db.meta.put({ key: 'sync_rev', value: reply.rev });
      // Another device took this session over or ended it, so this one stops saving to it.
      const active = (await db.meta.get('active_session'))?.value as string | undefined;
      const s = active ? await db.sessions.get(active) : undefined;
      if (s && (s.deleted_at || (s.open_on && s.open_on !== c.device))) await db.meta.bulkDelete(['active_session', 'active_window']);
    });
    if (!reply.more && !full) return true;
  }
  throw new Error('Sync did not finish. It will continue on the next try.');
}
