import path from 'node:path';
import { readJson } from './files.js';

/** Set in a database that was put back, until the bots have been told what was said. */
export const PUT_BACK = 'backup-put-back';

/** A message that was deleted for good, for backups that could not be reached then. Its words are not in here. */
export interface Gone {
  /** What must have been said when, for the ids: they are given out anew after an old backup was put back. */
  messages: { id: number; at: string }[];
  since: string;
}
export interface Settings {
  daily: boolean;
  folder: string | null;
  /** Everywhere backups were made. All of them are cleaned. */
  places: string[];
  gone: { place: string; what: Gone }[];
  failed: string | null;
}

/** Beside the database and not in it: a damaged one must not take along where its backups are. */
export const settingsFile = (dataDir: string) => path.join(dataDir, 'backups.json');
export const ownFolder = (dataDir: string): string => path.join(dataDir, 'backups');

export function load(dataDir: string): Settings {
  const own = ownFolder(dataDir);
  const kept = readJson<Partial<Settings>>(settingsFile(dataDir));
  return { daily: true, folder: null, places: [own], gone: [], failed: null, ...kept };
}
