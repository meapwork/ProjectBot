import { execFile } from 'node:child_process';
import { stat, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const LOW = 2 * GB;
const NEARLY_NONE = 500 * MB;
/** More than the mark has to be free before a warning goes, so that it does not come and go. */
const ROOM = 1.25;
const LOOK_MS = 60_000;
/** A page file this large, and larger than half the memory, is worth a word: nobody looks for it. */
const LARGE_PAGES = 8 * GB;
/** The same for the file that holds the memory while the computer hibernates. */
const LARGE_SLEEP = 4 * GB;

export interface WatchedFolder {
  folder: string;
  /** What lies there, for a system whose drives have no letters. */
  holds: string;
}
type Level = 'fine' | 'low' | 'none';

/** Free bytes, and which drive it is: two folders are often on one. */
async function look(folder: string): Promise<{ drive: string; free: number }> {
  const [{ bavail, bsize }, { dev }] = await Promise.all([statfs(folder), stat(folder)]);
  return { drive: String(dev), free: bavail * bsize };
}

const systemFile = async (root: string, name: string): Promise<number> => {
  // Node may not look at these files (EPERM), but a listing of their folder tells the size.
  const args = ['/d', '/c', 'dir', '/a', '/-c', path.win32.join(root, name)];
  const { stdout } = await promisify(execFile)('cmd.exe', args, {
    windowsHide: true,
    timeout: 5000,
  });
  return systemFileSize(stdout);
};
/** The file in which Windows keeps memory. It grows with what programs reserve, and shrinks with a restart. */
const pageFile = (root: string) => systemFile(root, 'pagefile.sys');
const sleepFile = (root: string) => systemFile(root, 'hiberfil.sys');
/** `12/29/2026  09:35 AM       29340459008 pagefile.sys`, in the date format of any language. */
export const systemFileSize = (listing: string): number =>
  Number(/(\d+)\s+(?:pagefile|hiberfil)\.sys\s*$/im.exec(listing)?.[1] ?? 0);

/** Warns before a drive is full: then logins cannot be renewed and messages cannot be kept. Deletes nothing. */
export class DiskWatch {
  private readonly levels = new Map<string, Level>();
  private text: string | null = null;
  private asked = -Infinity;
  private looking = false;

  constructor(
    private readonly folders: WatchedFolder[],
    private readonly free = look,
    private readonly clock: () => number = Date.now,
    private readonly platform: string = process.platform,
    private readonly pages = pageFile,
    private readonly memory = os.totalmem(),
    private readonly sleep = sleepFile,
  ) {}

  /** What was found last. It looks again behind the answer, as a drive of the network may take long. */
  trouble(): string | null {
    if (!this.looking && this.clock() - this.asked >= LOOK_MS) void this.refresh();
    return this.text;
  }

  /** Whether a drive has so little left that nothing should start by itself. */
  full(): boolean {
    this.trouble();
    return [...this.levels.values()].includes('none');
  }

  async refresh(): Promise<void> {
    this.asked = this.clock();
    this.looking = true;
    try {
      const said = new Map<string, string>();
      const tips = new Set<string>();
      for (const { folder, holds } of this.folders) {
        const found = await this.free(folder).catch(() => null);
        if (!found || said.has(found.drive)) continue;
        const level = levelOf(found.free, this.levels.get(found.drive) ?? 'fine');
        this.levels.set(found.drive, level);
        if (level === 'fine') {
          said.set(found.drive, '');
          continue;
        }
        const root = this.platform === 'win32' ? path.win32.parse(folder).root : null;
        const name = root ? `Drive ${root.replace(/[\\/]+$/, '')}` : `The disk with ${holds}`;
        const pages = root ? await this.pages(root).catch(() => 0) : 0;
        if (pages > Math.max(LARGE_PAGES, this.memory / 2))
          tips.add(
            'The page file of Windows takes a large part of it. It grows while many programs run: close some, then restart the computer.',
          );
        const sleep = root ? await this.sleep(root).catch(() => 0) : 0;
        if (sleep > LARGE_SLEEP)
          tips.add(
            `The hibernation file takes ${Math.round(sleep / GB)} GB. If you never use hibernation, "powercfg /h off" in a terminal opened as administrator gives that back at once.`,
          );
        said.set(found.drive, `${name} has less than ${level === 'low' ? '2 GB' : '500 MB'} free.`);
      }
      const low = [...said.values()].filter(Boolean);
      this.text = low.length
        ? `${low.join(' ')} When it is full, AI tools can lose their logins and work can be lost. ${[...tips].join(' ') || 'Free some space there.'}`
        : null;
    } finally {
      this.looking = false;
    }
  }
}

function levelOf(free: number, before: Level): Level {
  if (free < NEARLY_NONE * (before === 'none' ? ROOM : 1)) return 'none';
  if (free < LOW * (before === 'fine' ? 1 : ROOM)) return 'low';
  return 'fine';
}
