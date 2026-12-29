import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import type { Backup, BackupState } from '../../shared/backup.js';
import { MIGRATIONS, openDb } from '../db.js';
import { TEAM_MIGRATIONS } from '../team/schema.js';
import { checkDb, copyDb, DamagedError, isDamage } from './copy.js';
import * as files from './files.js';
import { load, ownFolder, settingsFile, type Gone, type Settings } from './settings.js';
import { takeOut } from './takeOut.js';
import { ASIDE } from './restore.js';

const CHECK_MS = 10 * 60_000;
const FIRST_MS = 2 * 60_000;
/** Without a backup for so long, the owner is told in the bell. */
const LATE_MS = 2 * 86_400_000;
/** Left free on the disk after a backup. */
export const SPARE = 500 * 1024 * 1024;

export const VERSIONS: [number, number] = [MIGRATIONS.length, TEAM_MIGRATIONS.length];

/** Every backup there is, newest first, wherever it was made. */
export function allBackups(dataDir: string): Backup[] {
  return load(dataDir)
    .places.flatMap((p) => {
      try {
        return files.list(p, VERSIONS);
      } catch {
        return []; // A disk that is not there.
      }
    })
    .sort((a, b) => b.madeAt.localeCompare(a.madeAt));
}

export class Backups {
  private timer: NodeJS.Timeout | undefined;
  private first: NodeJS.Timeout | undefined;
  private working: Promise<unknown> = Promise.resolve();
  private told: { until: number; text: string | null } | null = null;

  constructor(
    readonly dataDir: string,
    private readonly clock: () => number = Date.now,
  ) {}

  private get settings(): Settings {
    return load(this.dataDir);
  }
  private save(patch: Partial<Settings>): void {
    this.told = null;
    mkdirSync(this.dataDir, { recursive: true });
    files.writeWhole(
      settingsFile(this.dataDir),
      JSON.stringify({ ...this.settings, ...patch }, null, 2),
    );
  }
  private get into(): string {
    return this.settings.folder ?? ownFolder(this.dataDir);
  }
  private get attachments(): string {
    return path.join(this.dataDir, 'attachments');
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), CHECK_MS);
    this.timer.unref();
    this.first ??= setTimeout(() => void this.tick(), FIRST_MS);
    this.first.unref();
  }
  async stop(): Promise<void> {
    clearInterval(this.timer);
    clearTimeout(this.first);
    this.timer = this.first = undefined;
    await this.working.catch(() => undefined);
  }

  /** One after another: two would write to the same place. */
  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = this.working.catch(() => undefined).then(job);
    this.working = run;
    return run;
  }

  async tick(): Promise<void> {
    await this.inTurn(async () => this.cleanWaiting()).catch(report);
    const { daily } = this.settings;
    const today = new Date(this.clock()).toDateString();
    const last = files.list(this.into, VERSIONS).find((b) => b.why !== 'came');
    if (daily && (!last || new Date(last.madeAt).toDateString() !== today))
      await this.make('day').catch(report);
  }

  state(restarts: boolean): BackupState {
    const { daily, folder, failed } = this.settings;
    const backups = allBackups(this.dataDir);
    const damaged = readdirSync(this.dataDir)
      .filter((f) => f.startsWith(ASIDE))
      .map((f) => path.join(this.dataDir, f));
    return { daily, folder, into: this.into, failed, backups, restarts, damaged };
  }

  /** What the owner should do something about. Asked for every few seconds, so looked up once a minute. */
  trouble(): string | null {
    const now = this.clock();
    if (!this.told || now >= this.told.until)
      this.told = { until: now + 60_000, text: this.findTrouble(now) };
    return this.told.text;
  }
  private findTrouble(now: number): string | null {
    const { daily, failed, gone } = this.settings;
    const [place] = gone.map((g) => g.place);
    if (place)
      return `A message you deleted is still in a backup in ${place}. It is taken out once that can be written to.`;
    // Not for days on which the app was off: nothing failed then.
    if (!daily || !failed) return null;
    const last = allBackups(this.dataDir)[0];
    if (last && now - Date.parse(last.madeAt) < LATE_MS) return null;
    const days = last && Math.floor((now - Date.parse(last.madeAt)) / 86_400_000);
    return `${days ? `The last backup is ${days} days old` : 'There is no backup'}. ${failed}`;
  }

  /** For the owner to read in Settings. */
  note(failed: string): void {
    this.save({ failed });
  }

  setDaily(daily: boolean): void {
    this.save({ daily });
  }

  /** What was made elsewhere stays there, is still listed, and is still cleaned. */
  setFolder(folder: string | null): void {
    const { places } = this.settings;
    const place = folder ?? ownFolder(this.dataDir);
    this.save({ folder, places: [...new Set([...places, place])], failed: null });
  }

  find(id: string): Backup | null {
    return allBackups(this.dataDir).find((b) => b.id === id) ?? null;
  }

  remove(id: string): Promise<void> {
    return this.inTurn(async () => {
      const b = this.find(id);
      if (!b) return;
      files.remove(b.folder, b.id);
      files.sweepPool(b.folder);
    });
  }

  make(why: Backup['why']): Promise<Backup> {
    return this.inTurn(async () => {
      try {
        const made = await this.copy(why);
        if (this.settings.failed) this.save({ failed: null });
        return made;
      } catch (e) {
        this.save({ failed: reason(e, this.into) });
        throw e;
      }
    });
  }

  /** Where the parts of one are, for sending it elsewhere. */
  partsOf(b: Backup): { name: string; file: string }[] {
    const list = files.contents(b.folder, b.id)?.files ?? [];
    return [
      { name: files.DB, file: path.join(b.folder, b.id, files.DB) },
      ...list.map((name) => ({ name, file: files.poolFile(b.folder, name) })),
    ];
  }

  /** One that came from another computer, laid out in a folder of its own. */
  receive(from: string, list: string[]): Promise<Backup> {
    return this.inTurn(async () => {
      const into = this.into;
      if (this.settings.folder && !existsSync(into))
        throw new Error('The folder for backups is not there');
      await checkDb(path.join(from, files.DB));
      mkdirSync(into, { recursive: true });
      const at = new Date(this.clock());
      const id = files.nameFor(at, into);
      const half = path.join(into, `${id}.new`);
      try {
        files.keepFiles(into, from, list);
        mkdirSync(half, { recursive: true });
        files.moveFile(path.join(from, files.DB), path.join(half, files.DB));
        files.writeWhole(
          path.join(half, 'backup.json'),
          JSON.stringify({
            madeAt: at.toISOString(),
            why: 'came',
            versions: VERSIONS,
            files: list,
          }),
        );
        renameSync(half, path.join(into, id));
      } finally {
        rmSync(half, { recursive: true, force: true });
      }
      return this.find(id)!;
    });
  }

  private async copy(why: Backup['why']): Promise<Backup> {
    const into = this.into;
    // Not made anew: on a disk that is not there, this would write beside it.
    if (this.settings.folder && !existsSync(into)) throw new Error('The folder is not there');
    mkdirSync(into, { recursive: true });
    const from = path.join(this.dataDir, files.DB);
    const size = statSync(from).size;
    const disk = statfsSync(into);
    if (disk.bavail * disk.bsize < size + SPARE) throw new Error('The disk is nearly full');
    // Here first: only what is without the secrets reaches the other folder.
    const draft = path.join(this.dataDir, 'backup.new.db');
    clear(draft);
    const at = new Date(this.clock());
    const id = files.nameFor(at, into);
    const half = path.join(into, `${id}.new`);
    try {
      await copyDb(from, draft);
      const list = files.attachments(this.attachments);
      files.keepFiles(into, this.attachments, list);
      mkdirSync(half, { recursive: true });
      const madeAt = at.toISOString();
      files.moveFile(draft, path.join(half, files.DB));
      files.writeWhole(
        path.join(half, 'backup.json'),
        JSON.stringify({ madeAt, why, versions: VERSIONS, files: list }),
      );
      renameSync(half, path.join(into, id));
    } finally {
      clear(draft);
      rmSync(half, { recursive: true, force: true });
    }
    // Only now that there is a new one.
    // Ahead of putting one back nothing goes: it may be the one.
    if (why !== 'before') {
      for (const old of files.outdated(files.list(into, VERSIONS))) files.remove(into, old.id);
      files.sweepPool(into);
    }
    return this.find(id)!;
  }

  // ---- What was deleted for good ----------------------------------------------------------------

  /** Writes down that messages go, before they do. Then settle() takes them out of every backup, and what it cannot
   *  reach or clean now waits. A backup is never put back with something still waiting. */
  forget(messages: Gone['messages'], since: string): void {
    const { places, gone } = this.settings;
    const what = { messages, since };
    this.save({ gone: [...gone, ...places.map((place) => ({ place, what }))] });
  }

  private cleanWaiting(): void {
    const { gone } = this.settings;
    const places = [...new Set(gone.map((g) => g.place))].filter(
      // The app's own folder is there whenever the app is: without backups nothing waits.
      (p) => existsSync(p) || p === ownFolder(this.dataDir),
    );
    if (!places.length) return;
    const done = new Set<string>();
    for (const place of places) {
      const what = gone.filter((g) => g.place === place).map((g) => g.what);
      let left = 0;
      for (const b of files.list(place, VERSIONS))
        try {
          clean(this.dataDir, b, what);
        } catch (e) {
          // Nobody can use a damaged one. Any other stays, and is tried again: a full disk must not cost them all.
          if (isDamage(e)) files.remove(b.folder, b.id);
          else {
            left++;
            this.note(`A deleted message is still in the backup ${b.id}. ${(e as Error).message}`);
          }
        }
      files.sweepPool(place);
      if (!left) done.add(place);
    }
    this.save({ gone: gone.filter((g) => !done.has(g.place)) });
  }

  settle(): Promise<void> {
    return this.inTurn(async () => this.cleanWaiting());
  }
}

/** A backup of long before a message cannot have it. The hour is for one that was being made just then. */
const mayHave = (b: Backup, g: Gone) =>
  Date.parse(b.madeAt) + 3_600_000 >= Math.min(...g.messages.map((m) => Date.parse(m.at)));

/** Takes it out of one backup, or throws and leaves that as it is. */
function clean(dataDir: string, b: Backup, what: Gone[]): void {
  const mine = what.filter((g) => mayHave(b, g));
  if (!mine.length) return;
  // It is not known what a newer version keeps, and where.
  if (b.tooNew) throw new Error('A newer ProjectBot made it');
  const dir = path.join(b.folder, b.id);
  const work = path.join(dataDir, 'backup-clean');
  try {
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    copyFileSync(path.join(dir, files.DB), path.join(work, files.DB));
    const db = openDb(work);
    const list = files.contents(b.folder, b.id)!;
    try {
      if (!takeOut(db, mine)) return;
      db.exec('PRAGMA journal_mode = DELETE; VACUUM');
      const used = JSON.stringify(
        db.prepare('SELECT pictures_json FROM team_messages WHERE pictures_json IS NOT NULL').all(),
      );
      list.files = list.files.filter((f) => !f.startsWith('chat/') || used.includes(f.slice(5)));
    } finally {
      db.close();
    }
    copyFileSync(path.join(work, files.DB), path.join(dir, `${files.DB}.new`));
    files.moveFile(path.join(dir, `${files.DB}.new`), path.join(dir, files.DB));
    files.writeContents(b.folder, b.id, { ...list, versions: VERSIONS });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const clear = (db: string) => {
  for (const end of ['', '-wal', '-shm', '-journal']) rmSync(`${db}${end}`, { force: true });
};
const report = (e: unknown) => console.error('[backup]', (e as Error).message);

function reason(e: unknown, folder: string): string {
  if (e instanceof DamagedError)
    return 'The database is damaged. No new backup was made, and the older ones are kept. Put the newest one back.';
  return `${(e as Error).message}: ${folder}`;
}
