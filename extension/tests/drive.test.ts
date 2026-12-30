import { expect, test } from 'vitest';
import { drive, SIGN_IN_AGAIN } from '../lib/drive';

/** A pretend Drive: files by id, answering the few calls Daftar makes. */
function fakeDrive() {
  const files = new Map<string, { name: string; body: string }>();
  let next = 0;
  const http = async (url: string, init: RequestInit = {}) => {
    const u = new URL(url), id = u.pathname.split('/').pop()!;
    if (init.method === 'DELETE') { files.delete(id); return new Response(null, { status: 204 }); }
    if (init.method === 'PATCH') { files.get(id)!.body = String(init.body); return new Response('{}'); }
    if (init.method === 'POST') {
      const form = init.body as FormData;
      const meta = JSON.parse(await (form.get('metadata') as Blob).text());
      expect(meta.parents).toEqual(['appDataFolder']);
      files.set(String(++next), { name: meta.name, body: await (form.get('file') as Blob).text() });
      return new Response('{}');
    }
    if (u.searchParams.get('alt') === 'media') return new Response(files.get(id)!.body);
    expect(u.searchParams.get('spaces')).toBe('appDataFolder');
    const list = [...files].map(([id, f]) => ({ id, name: f.name, modifiedTime: '' })).sort((a, b) => b.name.localeCompare(a.name));
    return Response.json({ files: list });
  };
  return { files, http };
}

test('Drive keeps one backup per day, the newest 7, and reads the newest first', async () => {
  const { files, http } = fakeDrive(), d = drive('t', http);
  for (let day = 1; day <= 9; day++) await d.save(`daftar-backup-2026-01-0${day}.json`, `day ${day}`);
  await d.save('daftar-backup-2026-01-09.json', 'day 9, again');
  expect([...files.values()].map(f => f.name).sort()).toEqual(Array.from({ length: 7 }, (_, i) => `daftar-backup-2026-01-0${i + 3}.json`));
  const [newest] = await d.list();
  expect(await d.read(newest!.id)).toBe('day 9, again');
});

test('an expired sign-in is reported so the user can sign in again', async () => {
  await expect(drive('t', async () => new Response(null, { status: 401 })).list()).rejects.toThrow(SIGN_IN_AGAIN);
});
