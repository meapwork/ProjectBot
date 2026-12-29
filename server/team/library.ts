import type { Library, LibraryItem } from '../../shared/library.js';
import { isPicture } from '../../shared/messageFiles.js';
import { linksIn, namesIn } from '../../shared/namedFiles.js';
import { MAX_NAMED_FILES } from '../../shared/types.js';
import type { Db } from '../db.js';
import { namedFiles } from '../projectFiles.js';
import { filesIn, type MessageFiles } from './messageFiles.js';

const MOST_MESSAGES = 2000;
/** Most of what stands in `code` is no file, so many are looked for. */
const MOST_NAMES = 2000;

interface Row {
  id: number;
  thread: number;
  room: number | null;
  /** Null when others wrote it and it is only passed on here. */
  body: string | null;
  from_name: string | null;
  answer: string | null;
  pictures_json: string | null;
  created_at: string;
  ended_at: string | null;
}

/**
 * Every file and link in the chats of a bot. It is read from the messages each time and kept nowhere, so what
 * the owner deletes is gone from here too.
 */
export async function libraryOf(
  db: Db,
  files: MessageFiles | null,
  bot: { id: number; name: string },
  root: string,
): Promise<Library> {
  const rows = db
    .prepare(
      `SELECT m.id, t.id AS thread, t.room_id AS room, m.from_name, m.answer, m.pictures_json,
              m.created_at, m.ended_at,
              CASE WHEN m.kind = 'request' AND m.routine = 0 THEN m.body END AS body
       FROM team_messages m JOIN team_threads t ON t.id = m.to_thread
       WHERE t.agent_id = ? AND m.copy_of IS NULL AND m.quiet = 0 AND m.held = 0
       ORDER BY m.id DESC LIMIT ?`,
    )
    .all(bot.id, MOST_MESSAGES + 1) as unknown as Row[];
  let more = rows.length > MOST_MESSAGES;
  const said: LibraryItem[] = [];
  const named: { name: string; item: Omit<LibraryItem, 'name' | 'target'> }[] = [];
  for (const row of rows.slice(0, MOST_MESSAGES)) {
    const { id: message, thread, room } = row;
    const none = { bytes: null, picture: null, changed: null };
    const asked = { ...none, who: row.from_name, message, thread, room, at: row.created_at };
    const answered = { ...asked, who: bot.name, at: row.ended_at ?? row.created_at };
    for (const f of filesIn(row.pictures_json))
      if (files?.given([f]).length)
        said.push({
          ...asked,
          kind: 'sent',
          name: f.name,
          target: f.file,
          bytes: f.bytes,
          picture: isPicture(f) ? { width: f.width, height: f.height } : null,
        });
    for (const [text, by] of [
      [row.answer, answered],
      [row.body, asked],
    ] as const)
      for (const { url, label } of linksIn(text ?? ''))
        said.push({ ...by, kind: 'link', name: label ?? url, target: url });
    for (const name of namesIn(row.answer ?? ''))
      named.push({ name, item: { ...answered, kind: 'project' } });
  }

  const names = [...new Set(named.map((n) => n.name))];
  more ||= names.length > MOST_NAMES;
  const found = new Map<string, Awaited<ReturnType<typeof namedFiles>>[number]>();
  for (let i = 0; i < Math.min(names.length, MOST_NAMES); i += MAX_NAMED_FILES)
    for (const f of await namedFiles(
      root,
      names.slice(i, Math.min(i + MAX_NAMED_FILES, MOST_NAMES)),
    ))
      if (!f.folder) found.set(f.name, f);
  for (const { name, item } of named) {
    const f = found.get(name);
    if (f)
      said.push({
        ...item,
        name: f.path.slice(f.path.lastIndexOf('/') + 1),
        target: f.path,
        picture: f.picture,
        changed: f.changed,
      });
  }

  said.sort((a, b) => b.at.localeCompare(a.at) || b.message - a.message);
  // Each once, where it was said last. Words for a link are kept from wherever it had some.
  const once = new Map<string, LibraryItem>();
  for (const item of said) {
    const key = `${item.kind} ${item.target}`;
    const had = once.get(key);
    if (!had) once.set(key, item);
    else if (item.kind === 'link' && had.name === had.target) had.name = item.name;
  }
  return { items: [...once.values()], more };
}
