import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openDb } from './db.js';

it('refuses a data folder that belongs to ProjectManager', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-data-'));
  try {
    writeFileSync(path.join(dir, 'projectmanager.db'), '');
    expect(() => openDb(dir)).toThrow(/belongs to ProjectManager/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
