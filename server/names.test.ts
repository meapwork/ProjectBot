import { expect, it } from 'vitest';
import { byName } from '../shared/names.js';
import { openDb } from './db.js';
import { insertProject, listProjects } from './store.js';

const NAMES = ['Shop 10', 'shop 2', 'Zebra', 'Élan', 'Đại', 'apple', 'Shop 1', 'Emu'];
const SORTED = ['apple', 'Đại', 'Élan', 'Emu', 'Shop 1', 'shop 2', 'Shop 10', 'Zebra'];

it('sorts names as people do: numbers by size, accents beside their letter, capitals alike', () => {
  expect(byName(NAMES.map((name) => ({ name }))).map((x) => x.name)).toEqual(SORTED);
  const db = openDb(':memory:');
  for (const [i, name] of NAMES.entries()) insertProject(db, name, `C:/p${i}`);
  expect(listProjects(db, () => ({}) as never).map((p) => p.name)).toEqual(SORTED);
  db.close();
});
