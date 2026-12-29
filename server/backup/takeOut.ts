import type { Db } from '../db.js';
import { titleFrom, UNNAMED } from '../team/titles.js';
import { TeamStore } from '../team/store.js';
import type { Gone } from './settings.js';

/** Takes messages that were deleted for good out of a database that is not in use. Says whether it had any.
 *  The same as removeMessage in server/team/service.ts, for bots that are not there to be told. */
export function takeOut(db: Db, what: Gone[]): boolean {
  const store = new TeamStore(db);
  let touched = false;
  for (const { messages, since } of what) {
    const rows = messages.flatMap(({ id, at }) => {
      const m = store.message(id);
      return m && m.created_at === at ? [m] : [];
    });
    if (!rows.length) continue;
    touched = true;
    const threads = [...new Set(rows.map((m) => m.to_thread))];
    const room = store.thread(threads[0]!)?.room_id ?? null;
    const heard = room ? store.roomThreads(room, true).map((t) => t.id) : threads;
    // An extract may tell of it. The next session gets one made anew.
    for (const id of heard) store.patchThread(id, { handoff: null });
    // Threads are named after what was said first, and so are those that branched off.
    const words = rows.filter((m) => m.from_name === null && m.body).map((m) => titleFrom(m.body));
    const agents = new Set(heard.map((id) => store.thread(id)!.agent_id));
    for (const agent of agents)
      for (const t of store.threads(agent))
        if (!t.is_main && words.includes(t.title.replace(/ \(\d+\)$/, '')))
          store.patchThread(t.id, { title: `${UNNAMED} ${t.id}` });
    store.removeMessages(
      rows.map((m) => m.id),
      heard,
      since,
      room,
    );
  }
  return touched;
}
