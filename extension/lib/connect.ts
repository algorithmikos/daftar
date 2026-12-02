import { argon2id } from 'hash-wasm';
import { keysFrom } from './seal';
import { bearer, checkAddress, type SyncConfig } from './sync';

/** RFC 9106, second recommended option: 64 MiB, 3 passes, 4 lanes. */
const stretch = (id: string, password: string) => argon2id({
  password: password.normalize('NFKC'), salt: new TextEncoder().encode('daftar-v2:' + id),
  memorySize: 65_536, iterations: 3, parallelism: 4, hashLength: 32, outputType: 'binary',
});

async function open(call: 'join' | 'create', url: string, id: string, password: string, device: string, invite = ''): Promise<SyncConfig> {
  if (password.length < 12) throw new Error('Use a password of at least 12 characters');
  if (!device.trim()) throw new Error('Name this device');
  const c: SyncConfig = { url: checkAddress(url), id, device: device.trim(), ...await keysFrom(await stretch(id, password)) };
  const res = await fetch(`${c.url}/${call}`, { method: 'POST', headers: bearer(c), body: invite.trim(), signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new Error('The server cannot be reached. Check the address.'); });
  if (res.status === 401) throw new Error('Wrong sync ID or password');
  if (res.status === 403) throw new Error('This code is wrong, expired or was already used');
  if (res.status === 404) throw new Error('This server is an older version. Update it first.');
  if (res.status === 429) throw new Error('Too many tries. Wait a minute.');
  if (!res.ok) throw new Error(`The server answered with error ${res.status}`);
  return { ...c, owner: await res.text() === 'owner' };
}

/** The sync ID is made here, so the server's owner only has to share an invite code. */
export function createLibrary(url: string, invite: string, password: string, device: string) {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  return open('create', url, id, password, device, invite);
}
export function joinLibrary(url: string, id: string, password: string, device: string) {
  const clean = id.trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(clean)) throw new Error('A sync ID has 32 letters and digits. Copy the whole line.');
  return open('join', url, clean, password, device);
}

/** Only the owner of the server can do this. Each code works once. */
export async function createInvite(c: SyncConfig) {
  const res = await fetch(c.url + '/invite', { method: 'POST', headers: bearer(c), signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new Error('The server cannot be reached. Try again.'); });
  if (!res.ok) throw new Error(res.status === 403 ? "Only the server's owner can invite people" : `The server answered with error ${res.status}`);
  return res.text();
}
