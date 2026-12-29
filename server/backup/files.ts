import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { KEEP_DAYS, KEEP_LAST, KEEP_WEEKS, type Backup } from '../../shared/backup.js';

// What is on the disk. A backup is a folder of its own with the database and a list of the files that
// belong to it. The files themselves never change and have names of their own, so all backups in one
// place share them (files/).

export const DB = 'projectbot.db';
const LIST = 'backup.json';
const POOL = 'files';
/** The only folders this module makes, lists or deletes. */
export const NAME = /^projectbot-\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?$/;
/** A file of a card or of a message, below attachments/. */
const FILE = /^(\d+|chat)\/[0-9a-f-]{36}__[\w .()-]{1,100}$/;

export const isFile = (f: string): boolean => FILE.test(f);

export interface Contents {
  madeAt: string;
  why: Backup['why'];
  /** Of ProjectManager's tables and of the bots'. */
  versions: [number, number];
  files: string[];
}

/** Whole or not at all. */
export function writeWhole(file: string, text: string): void {
  writeFileSync(`${file}.new`, text, { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Also to another disk, where a file cannot be renamed to. */
export function moveFile(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    copyFileSync(from, `${to}.part`);
    renameSync(`${to}.part`, to);
    rmSync(from, { force: true });
  }
}

const two = (n: number) => String(n).padStart(2, '0');
export function nameFor(at: Date, folder: string): string {
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const name = `projectbot-${day}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  for (let n = 1; ; n++) {
    const free = n === 1 ? name : `${name}-${n}`;
    if (!existsSync(path.join(folder, free))) return free;
  }
}

export function contents(folder: string, id: string): Contents | null {
  if (!NAME.test(id)) return null;
  const c = readJson<Contents>(path.join(folder, id, LIST));
  if (!c || !Array.isArray(c.files) || !existsSync(path.join(folder, id, DB))) return null;
  return { ...c, files: c.files.filter((f) => FILE.test(f)) };
}

export const writeContents = (folder: string, id: string, c: Contents): void =>
  writeWhole(path.join(folder, id, LIST), JSON.stringify(c));

/** Newest first. A folder that is not there has none. */
export function list(folder: string, versions: [number, number]): Backup[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .flatMap((id): Backup[] => {
      const c = contents(folder, id);
      if (!c) return [];
      const size = (file: string) => {
        try {
          return statSync(file).size;
        } catch {
          return 0;
        }
      };
      return [
        {
          id,
          folder,
          madeAt: c.madeAt,
          why: c.why,
          tooNew: c.versions.some((v, i) => v > versions[i]!),
          bytes:
            size(path.join(folder, id, DB)) +
            c.files.reduce((sum, f) => sum + size(path.join(folder, POOL, f)), 0),
        },
      ];
    })
    .sort((a, b) => b.madeAt.localeCompare(a.madeAt) || b.id.localeCompare(a.id));
}

/** Every file of the cards and messages there is now. */
export function attachments(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^(\d+|chat)$/.test(d.name))
    .flatMap((d) => readdirSync(path.join(root, d.name)).map((f) => `${d.name}/${f}`))
    .filter((f) => FILE.test(f));
}

function copyMissing(from: string, to: string, files: string[]): void {
  for (const f of files) {
    const target = path.join(to, f);
    const source = path.join(from, f);
    if (existsSync(target) || !existsSync(source)) continue;
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(source, `${target}.new`);
    renameSync(`${target}.new`, target);
  }
}
export const poolFile = (folder: string, name: string): string => path.join(folder, POOL, name);
export const keepFiles = (folder: string, root: string, files: string[]): void =>
  copyMissing(root, path.join(folder, POOL), files);
export const putFilesBack = (folder: string, root: string, files: string[]): void =>
  copyMissing(path.join(folder, POOL), root, files);

/** Deletes files that no backup in this place has any more. */
export function sweepPool(folder: string): void {
  const pool = path.join(folder, POOL);
  if (!existsSync(pool)) return;
  const names = readdirSync(folder).filter((id) => NAME.test(id));
  const lists = names.map((id) => contents(folder, id));
  // With a list that cannot be read, nobody knows what it needs.
  if (lists.some((c) => !c)) return;
  const used = new Set(lists.flatMap((c) => c!.files));
  for (const f of attachments(pool)) if (!used.has(f)) rmSync(path.join(pool, f), { force: true });
}

export function remove(folder: string, id: string): void {
  if (!NAME.test(id)) return;
  rmSync(path.join(folder, id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** Those that may go. They come newest first. */
export function outdated(backups: Backup[]): Backup[] {
  const days = new Set<string>();
  const weeks = new Set<number>();
  return backups.filter((b, n) => {
    const at = new Date(b.madeAt);
    const day = at.toDateString();
    if (days.has(day)) return n >= KEEP_LAST;
    if (days.size < KEEP_DAYS) {
      days.add(day);
      return false;
    }
    const week = Math.floor(at.getTime() / (7 * 86_400_000));
    if (weeks.has(week) || weeks.size >= KEEP_WEEKS) return n >= KEEP_LAST;
    weeks.add(week);
    return false;
  });
}
