// What a CLI says it changed in a file, in one form for all of them: hunks of a unified diff, without file heads.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { AskFile } from '../../../shared/team.js';
import { list, num, record, str } from './channel.js';

export interface FileEdit {
  path: string;
  kind: 'add' | 'change' | 'delete';
  /** Null: it said which file, and not what it was before. */
  patch: string | null;
}

const CONTEXT = 3;
/** Above this many pairs of lines the whole middle counts as replaced. */
const MAX_PAIRS = 1_000_000;

function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}
const whole = (text: string, sign: '+' | '-'): string => {
  const lines = linesOf(text);
  const range = `${lines.length ? 1 : 0},${lines.length}`;
  return [
    sign === '+' ? `@@ -0,0 +${range} @@` : `@@ -${range} +0,0 @@`,
    ...lines.map((l) => sign + l),
  ].join('\n');
};

/** The difference between two texts. */
export function between(before: string, after: string): string {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const lines = [
    ...a.slice(0, start).map((l) => ` ${l}`),
    ...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    ...a.slice(a.length - end).map((l) => ` ${l}`),
  ];
  return hunks(lines);
}

/** By the longest common run of lines. */
function middle(a: string[], b: string[]): string[] {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_PAIRS) return [...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
  const width = m + 1;
  const best = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      best[i * width + j] =
        a[i] === b[j]
          ? best[(i + 1) * width + j + 1]! + 1
          : Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      out.push(` ${a[i++]}`);
      j++;
    } else if (i < n && (j === m || best[(i + 1) * width + j]! >= best[i * width + j + 1]!))
      out.push(`-${a[i++]}`);
    else out.push(`+${b[j++]}`);
  }
  return out;
}

/** Keeps the changed lines with a few around them. */
function hunks(lines: string[]): string {
  const near = new Uint8Array(lines.length);
  lines.forEach((l, i) => {
    if (l[0] !== ' ') near.fill(1, Math.max(0, i - CONTEXT), i + CONTEXT + 1);
  });
  const out: string[] = [];
  let old = 1;
  let now = 1;
  for (let i = 0; i < lines.length;) {
    if (!near[i]) {
      old++;
      now++;
      i++;
      continue;
    }
    let to = i;
    while (to < lines.length && near[to]) to++;
    const part = lines.slice(i, to);
    const olds = part.filter((l) => l[0] !== '+').length;
    const news = part.filter((l) => l[0] !== '-').length;
    out.push(`@@ -${old},${olds} +${now},${news} @@`, ...part);
    old += olds;
    now += news;
    i = to;
  }
  return out.join('\n');
}

/** Claude Code: what came of its Edit or Write. */
export function claudeEdits(result: unknown): FileEdit[] {
  const r = record(result);
  const file = str(r.filePath);
  if (!file || !Array.isArray(r.structuredPatch)) return [];
  if (r.type === 'create') return [{ path: file, kind: 'add', patch: whole(str(r.content), '+') }];
  const patch = list(r.structuredPatch)
    .map((h) =>
      [
        `@@ -${num(h.oldStart) ?? 0},${num(h.oldLines) ?? 0} +${num(h.newStart) ?? 0},${num(h.newLines) ?? 0} @@`,
        ...(Array.isArray(h.lines) ? h.lines.map(str) : []),
      ].join('\n'),
    )
    .join('\n');
  // Written again with the same words.
  return patch ? [{ path: file, kind: 'change', patch }] : [];
}

/** Codex: a file change that was carried out. */
export function codexEdits(item: Record<string, unknown>): FileEdit[] {
  if (item.type !== 'fileChange' || item.status !== 'completed') return [];
  return list(item.changes).flatMap((c): FileEdit[] => {
    const file = str(c.path);
    const kind = record(c.kind);
    const diff = str(c.diff);
    if (!file) return [];
    if (kind.type === 'add') return [{ path: file, kind: 'add', patch: whole(diff, '+') }];
    if (kind.type === 'delete') return [{ path: file, kind: 'delete', patch: whole(diff, '-') }];
    const patch = diff.replace(/\n$/, '');
    const moved = str(kind.move_path);
    return moved
      ? [
          { path: file, kind: 'delete', patch: null },
          { path: moved, kind: 'add', patch: null },
        ]
      : [{ path: file, kind: 'change', patch }];
  });
}

/** Antigravity puts a slash in front of a drive. */
const noSlash = (file: string): string => file.replace(/^[\\/](?=[a-z]:)/i, '');

/** The CLIs that speak ACP: what a tool call shows, and for OpenCode's new files what it was asked to write. */
export function acpEdits(update: Record<string, unknown>, input: unknown): FileEdit[] {
  const shown = list(update.content).filter((c) => c.type === 'diff' && str(c.path));
  if (shown.length)
    return shown.flatMap((c): FileEdit[] => {
      const file = noSlash(str(c.path));
      const before = str(c.oldText);
      const after = str(c.newText);
      if (before === after) return [];
      if (!before) return [{ path: file, kind: 'add', patch: whole(after, '+') }];
      return [{ path: file, kind: 'change', patch: between(before, after) }];
    });
  const wrote = record(input);
  const file = str(wrote.filePath);
  const meta = record(record(update.rawOutput).metadata);
  if (!file || typeof wrote.content !== 'string' || typeof meta.exists !== 'boolean') return [];
  return [
    meta.exists
      ? { path: file, kind: 'change', patch: null }
      : { path: file, kind: 'add', patch: whole(wrote.content, '+') },
  ];
}

// ---- Before it happens: what a request to the owner is about -----------------------------------------

const MAX_READ = 1_000_000;
/** Of all files of one request: it goes along with every look at the chat. */
const MAX_ASKED = 20_000;

/** What is in a file now. Null: nothing there. Undefined: there, but not to be compared. */
function textNow(file: string): string | null | undefined {
  try {
    if (!path.isAbsolute(file)) return undefined;
    const now = statSync(file);
    return now.isFile() && now.size <= MAX_READ ? readFileSync(file, 'utf8') : undefined;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

/** From the arguments of a tool that edits, under the names that the CLIs have for them. */
export function wantedEdits(input: Record<string, unknown>): FileEdit[] {
  const one = (...keys: string[]) =>
    keys.map((k) => input[k]).find((v): v is string => typeof v === 'string');
  const file = one('file_path', 'filePath', 'filepath', 'Path', 'notebook_path');
  if (!file) return [];
  const before = one('old_string', 'oldString', 'Target');
  const after = one('new_string', 'newString', 'Replacement');
  if (before !== undefined && after !== undefined)
    return [{ path: file, kind: before ? 'change' : 'add', patch: between(before, after) }];
  const cell = one('new_source');
  if (cell !== undefined) return [{ path: file, kind: 'change', patch: whole(cell, '+') }];
  const text = one('content', 'Content');
  if (text === undefined) return [];
  const now = textNow(file);
  if (now === null) return [{ path: file, kind: 'add', patch: whole(text, '+') }];
  // It is written over: that must not look like a new file.
  return [{ path: file, kind: 'change', patch: now === undefined ? null : between(now, text) }];
}

/** For the owner's eyes: every file by name, and as much of the changes as fits. */
export function asked(edits: FileEdit[], named: string[] = []): AskFile[] {
  const all = [...edits];
  for (const file of named.map(noSlash))
    if (!all.some((e) => path.resolve(e.path) === path.resolve(file)))
      all.push({ path: file, kind: 'change', patch: null });
  let left = MAX_ASKED;
  return all.map(({ path: file, kind, patch }) => {
    if (patch === null || patch.length <= left) {
      left -= patch?.length ?? 0;
      return { path: file, kind, patch };
    }
    const part = patch.slice(0, patch.lastIndexOf('\n', left) + 1).trimEnd();
    left = 0;
    return { path: file, kind, patch: part || null, cut: true };
  });
}
