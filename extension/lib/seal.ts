/** End-to-end encryption. The server sees the sync ID, a login value, sealed records and their edit times. */
export interface Keys { auth: string; enc: CryptoKey; mac: CryptoKey }
const text = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/** Login and encryption keys are separate, so the login value the server sees cannot decrypt anything. */
export async function keysFrom(master: Uint8Array): Promise<Keys> {
  const root = await crypto.subtle.importKey('raw', new Uint8Array(master), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const use = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: text.encode(info) });
  return {
    auth: hex(await crypto.subtle.deriveBits(use('login'), root, 256)),
    enc: await crypto.subtle.deriveKey(use('encrypt'), root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    mac: await crypto.subtle.deriveKey(use('record ids'), root, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']),
  };
}

export const sealedId = async (k: Keys, kind: string, id: string) => hex(await crypto.subtle.sign('HMAC', k.mac, text.encode(`${kind}:${id}`)));

export interface Sealed { id: string; updated_at: number; rev: number; data: string }
export async function seal(k: Keys, kind: string, record: any): Promise<Sealed> {
  const id = await sealedId(k, kind, record.id), iv = crypto.getRandomValues(new Uint8Array(12));
  // Padding with spaces, which JSON ignores, hides exact lengths.
  const plain = text.encode(JSON.stringify({ kind, record }));
  const padded = new Uint8Array(Math.ceil(plain.length / 256) * 256).fill(32);
  padded.set(plain);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(id) }, k.enc, padded));
  const out = new Uint8Array(12 + body.length);
  out.set(iv); out.set(body, 12);
  return { id, updated_at: record.updated_at, rev: 0, data: b64(out) };
}

/** Throws if the record was altered, moved to another id or given another edit time. */
export async function unseal(k: Keys, s: Sealed): Promise<{ kind: string; record: any }> {
  try {
    const raw = unb64(s.data);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: text.encode(s.id) }, k.enc, raw.subarray(12));
    const out = JSON.parse(new TextDecoder().decode(plain));
    if (out.record.updated_at !== s.updated_at || await sealedId(k, out.kind, out.record.id) !== s.id) throw 0;
    return { kind: out.kind, record: { ...out.record, rev: s.rev } };
  } catch { throw new Error('The server sent a record that was damaged or altered. Nothing from it was used.'); }
}
