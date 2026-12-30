import 'fake-indexeddb/auto';
import { expect, test } from 'vitest';
import { DaftarDB } from '../lib/db';
import { watchDatabase, type Notes } from '../lib/guard';
import * as s from '../lib/store';

const memory = (): Notes & { data: Record<string, unknown> } => {
  const data: Record<string, unknown> = {};
  return { data, get: async k => data[k], set: async (k, v) => { data[k] = v; } };
};

test('a database replaced by an empty one is reported, once, with what it held', async () => {
  const notes = memory(), db = new DaftarDB('g1');
  await watchDatabase(db, notes, 1000);
  expect(notes.data.lost).toBeUndefined(); // first run: nothing to compare with
  await s.createFolder(db, 'a'); await s.createFolder(db, 'b');
  await watchDatabase(db, notes, 2000);
  const fresh = new DaftarDB('g2'); // as the browser leaves it after deleting a damaged database
  await watchDatabase(fresh, notes, 3000);
  expect(notes.data.lost).toEqual({ records: 2, at: 2000 });
  await s.createFolder(fresh, 'c');
  await watchDatabase(new DaftarDB('g3'), notes, 4000);
  expect(notes.data.lost).toEqual({ records: 2, at: 2000 }); // the first report is kept
});

test('emptying Daftar by hand is not reported', async () => {
  const notes = memory(), db = new DaftarDB('g4');
  await s.createFolder(db, 'a');
  await watchDatabase(db, notes);
  await db.folders.clear();
  await watchDatabase(db, notes);
  await watchDatabase(db, notes);
  expect(notes.data.lost).toBeUndefined();
});
