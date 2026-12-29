import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { onPath } from './resolve.js';

const root = mkdtempSync(path.join(os.tmpdir(), 'pb-path-'));
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('finds every match in PATH order, without asking Windows', () => {
  const [a, b] = [path.join(root, 'a'), path.join(root, 'b')];
  for (const dir of [a, b]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(a, 'tool.cmd'), '');
  writeFileSync(path.join(a, 'tool'), ''); // The sh script npm puts beside it.
  writeFileSync(path.join(b, 'tool.exe'), '');
  mkdirSync(path.join(b, 'folder.exe'));
  const env = {
    PATH: [path.join(root, 'gone'), 'relative', `"${a}"`, '', b].join(path.delimiter),
    PATHEXT: '.EXE;.CMD',
  };
  expect(onPath('tool', env)).toEqual([path.join(a, 'tool.cmd'), path.join(b, 'tool.exe')]);
  expect(onPath('tool.exe', env)).toEqual([path.join(b, 'tool.exe')]);
  expect(onPath('folder', env)).toEqual([]);
  expect(onPath('missing', env)).toEqual([]);
});
