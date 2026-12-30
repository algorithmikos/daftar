import { argon2id } from 'hash-wasm';
import { b64, unb64 } from './backup';

/** Kept apart from backup.ts so the background worker does not load Argon2id. */
async function keyFor(password: string, salt: Uint8Array) {
  const raw = await argon2id({ password: password.normalize('NFKC'), salt, memorySize: 65_536, iterations: 3, parallelism: 4, hashLength: 32, outputType: 'binary' });
  return crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function newBackupKey(password: string) {
  if (password.length < 12) throw new Error('Use a password of at least 12 characters');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { key: await keyFor(password, salt), salt: b64(salt) };
}
export async function openBackup(file: any, password: string) {
  if (file?.version !== 1) throw new Error('This backup was made by a newer Daftar');
  const key = await keyFor(password, unb64(file.salt));
  try {
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.data))));
  } catch { throw new Error('Wrong password, most likely: check Caps Lock and the keyboard language. (A damaged file gives the same answer, but that is rare.) Nothing was imported.'); }
}
