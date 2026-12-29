/** One copy of the bots, chats, boards and settings. */
export interface Backup {
  /** The name of its folder. */
  id: string;
  /** Where that folder is. */
  folder: string;
  madeAt: string;
  bytes: number;
  /** Why it was made. before: ahead of putting another one back. came: from another computer. */
  why: 'day' | 'hand' | 'before' | 'came';
  /** A newer ProjectBot made it, so this one cannot read it. */
  tooNew: boolean;
}

export interface BackupState {
  /** One a day while the app runs. */
  daily: boolean;
  /** null: in the data folder. */
  folder: string | null;
  /** The folder that is in use now, written out. */
  into: string;
  /** Why the last try gave none. */
  failed: string | null;
  backups: Backup[];
  /** Whether the app can start again by itself after one is put back. */
  restarts: boolean;
  /** Folders with a damaged database that was replaced. */
  damaged: string[];
}

/** The newest ones always stay. Of the others, the last of each of the newest 7 days, and of each of 4 weeks before. */
export const KEEP_LAST = 5;
export const KEEP_DAYS = 7;
export const KEEP_WEEKS = 4;
