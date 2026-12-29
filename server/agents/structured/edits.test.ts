import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { countLines } from '../../../shared/patch.js';
import { acpEdits, asked, between, claudeEdits, codexEdits, wantedEdits } from './edits.js';

const file = 'S:\\garden\\plants.txt';
const lily = '@@ -1,3 +1,3 @@\n rose\n-tulip\n+lily\n oak';
const made = '@@ -0,0 +1,2 @@\n+a\n+b';

// As the CLIs sent it, recorded on 2026-12-26.
it('reads what Claude Code changed', () => {
  const structuredPatch = [
    {
      oldStart: 1,
      oldLines: 3,
      newStart: 1,
      newLines: 3,
      lines: [' rose', '-tulip', '+lily', ' oak'],
    },
  ];
  expect(
    claudeEdits({ filePath: file, oldString: 'tulip', newString: 'lily', structuredPatch }),
  ).toEqual([{ path: file, kind: 'change', patch: lily }]);
  expect(
    claudeEdits({
      type: 'create',
      filePath: file,
      content: 'a\nb',
      structuredPatch: [],
      originalFile: null,
    }),
  ).toEqual([{ path: file, kind: 'add', patch: made }]);
  // Only read, or a command.
  expect(claudeEdits({ type: 'text', file: { filePath: file, content: 'rose' } })).toEqual([]);
  expect(claudeEdits('Error: not found')).toEqual([]);
});

it('reads what Codex changed, once it was carried out', () => {
  const item = {
    type: 'fileChange',
    status: 'completed',
    changes: [
      { path: 'new.txt', kind: { type: 'add' }, diff: 'a\nb\n' },
      { path: 'old.txt', kind: { type: 'delete' }, diff: 'bye\n' },
      { path: file, kind: { type: 'update', move_path: null }, diff: `${lily}\n` },
    ],
  };
  expect(codexEdits(item)).toEqual([
    { path: 'new.txt', kind: 'add', patch: made },
    { path: 'old.txt', kind: 'delete', patch: '@@ -1,1 +0,0 @@\n-bye' },
    { path: file, kind: 'change', patch: lily },
  ]);
  expect(codexEdits({ ...item, status: 'declined' })).toEqual([]);
});

it('reads what the tools that speak ACP changed', () => {
  const diff = (over: object) => ({
    status: 'completed',
    content: [{ type: 'diff', path: file, ...over }],
  });
  // Antigravity: whole files, with a slash before the drive.
  expect(
    acpEdits(
      diff({
        path: '/S:/garden/plants.txt',
        oldText: 'rose\ntulip\noak\n',
        newText: 'rose\nlily\noak\n',
      }),
      {},
    ),
  ).toEqual([{ path: 'S:/garden/plants.txt', kind: 'change', patch: lily }]);
  // Grok: the words themselves, and nothing before for a new file.
  expect(acpEdits(diff({ oldText: '', newText: 'a\nb\n' }), {})).toEqual([
    { path: file, kind: 'add', patch: made },
  ]);
  // OpenCode shows nothing for a file it wrote whole.
  const wrote = (exists: boolean) =>
    acpEdits(
      { status: 'completed', rawOutput: { metadata: { exists } } },
      { filePath: file, content: 'a\nb' },
    );
  expect(wrote(false)).toEqual([{ path: file, kind: 'add', patch: made }]);
  expect(wrote(true)).toEqual([{ path: file, kind: 'change', patch: null }]);
  expect(acpEdits({ status: 'completed', content: [] }, { filePath: file })).toEqual([]);
});

it('finds the difference between two texts, with a few lines around it', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
  const after = lines.flatMap((l, i) =>
    i === 4 ? ['five'] : i === 24 ? [] : i === 14 ? [l, 'more'] : [l],
  );
  const patch = between(lines.join('\n'), after.join('\n'));
  expect(patch.match(/^@@.*/gm)).toEqual([
    '@@ -2,7 +2,7 @@',
    '@@ -13,6 +13,7 @@',
    '@@ -22,7 +23,6 @@',
  ]);
  expect(countLines(patch)).toEqual({ added: 2, removed: 2 });
  expect(between('a\r\nb\r\n', 'a\nb\n')).toBe('');
});

it('shows that a file is written over, and never leaves one out', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-asked-'));
  try {
    const there = path.join(dir, 'a.txt');
    writeFileSync(there, 'rose\ntulip\noak\n');
    const over = wantedEdits({ filePath: there, content: 'rose\nlily\noak\n' });
    expect(over).toEqual([{ path: there, kind: 'change', patch: lily }]);
    // One that the arguments name and the shown change does not.
    const other = path.join(dir, 'b.txt');
    expect(asked(over, [there, other])).toEqual([
      { path: there, kind: 'change', patch: lily },
      { path: other, kind: 'change', patch: null },
    ]);
    const long = asked(wantedEdits({ file_path: other, content: 'word\n'.repeat(9_000) }))[0]!;
    expect(long).toMatchObject({ kind: 'add', cut: true });
    expect(long.patch!.length).toBeLessThan(20_001);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
