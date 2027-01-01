import type { MessageFile } from '../../shared/messageFiles.js';
import type { TeamDelivery } from '../../shared/team.js';
import { cleanBody } from '../../shared/teamMessage.js';
import { roomPosts } from './rooms.js';
import { threadName, type RoomRow, type TeamStore, type ThreadRow } from './store.js';

// A conversation as a Markdown file, for the owner to keep or give to somebody. It says what the
// screen says: what the bots asked each other for it is there, what the app told a bot is not.

/** All of it. */
const EVERYTHING = 1_000_000;

interface Entry {
  who: string;
  at: string;
  text: string;
  files?: MessageFile[];
  /** Why there is no answer. */
  note?: string | null;
}

const two = (n: number) => String(n).padStart(2, '0');
const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const time = (d: Date) => `${day(d)} ${two(d.getHours())}:${two(d.getMinutes())}`;

/** A block of code that was cut off would take in everything after it. */
function closed(text: string): string {
  let open = '';
  for (const line of text.split('\n')) {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) continue;
    const [, mark, rest] = fence as unknown as [string, string, string];
    if (!open) open = mark;
    else if (mark[0] === open[0] && mark.length >= open.length && !rest.trim()) open = '';
  }
  return open ? `${text}\n${open}` : text;
}
/** A name in a heading or in emphasis, as it is and on one line. */
const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/([\\`*_[\]<>#|])/g, '\\$1');

function write(title: string, about: string, entries: Entry[], now: Date): string {
  const parts = entries.map(({ who, at, text, files = [], note }) =>
    [
      `### ${plain(who)}, ${time(new Date(at))}`,
      closed(cleanBody(text)),
      files.length ? `Files: ${files.map((f) => plain(f.name)).join(', ')}` : '',
      note ? `*${plain(note)}*` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  return [`# ${plain(title)}`, `${plain(about)} Saved ${time(now)}.`, ...parts].join('\n\n') + '\n';
}

const OVER: Partial<Record<TeamDelivery['status'], string>> = {
  failed: 'Failed',
  interrupted: 'Stopped',
  cancelled: 'Not sent',
  unconfirmed: 'It is not known whether this arrived',
};
function noteOf(m: TeamDelivery): string | null {
  if (m.held) return 'Not sent yet: it waits for your OK.';
  const word = OVER[m.status];
  if (word) return m.reason ? `${word}: ${m.reason}` : `${word}.`;
  return m.status === 'completed' ? null : 'No answer yet.';
}

function ofThread(store: TeamStore, thread: ThreadRow, me: string): Entry[] {
  return store.history(thread.id, null, EVERYTHING).flatMap((row): Entry[] => {
    const m = store.toDelivery(row);
    if (m.quiet) return [];
    const from = m.from.kind === 'agent' ? m.from : null;
    // Its answer comes back as a message of its own, further down.
    if (from?.threadId === thread.id)
      return [
        {
          who: `${me} ${m.kind === 'update' ? 'told' : 'asked'} ${m.to.name}`,
          at: m.createdAt,
          text: m.body,
          note: m.status === 'completed' ? null : noteOf(m),
        },
      ];
    const answer: Entry[] = m.answer
      ? [{ who: me, at: m.endedAt ?? m.createdAt, text: m.answer }]
      : [];
    // Why the bot speaks up now is between the app and the bot.
    if (from && from.agentId === null && m.kind === 'update') return answer;
    const who = !from
      ? 'You'
      : m.kind === 'routine'
        ? `Routine “${from.name}”`
        : m.kind === 'result'
          ? `${from.name} answered ${me}`
          : `${from.name} ${m.kind === 'update' ? 'told' : 'asked'} ${me}`;
    const note = m.answer && m.status === 'completed' ? null : noteOf(m);
    const replies = (m.replies ?? []).map(({ at, text }) => ({ who: me, at, text }));
    const text = m.quote ? `> ${m.quote.text}\n\n${m.body}` : m.body;
    return [{ who, at: m.createdAt, text, files: m.files, note }, ...replies, ...answer];
  });
}

function ofRoom(store: TeamStore, room: RoomRow): Entry[] {
  return roomPosts(store, room.id, EVERYTHING)
    .filter((p) => !p.quiet)
    .map((p) => {
      const name = p.author?.name ?? 'You';
      const to = p.to.map((t) => t.name).join(', ');
      const who =
        p.kind === 'routine'
          ? `Routine “${name}”`
          : p.kind === 'said'
            ? to
              ? `${name} to ${to}`
              : name
            : `${name} ${p.kind} ${to}`;
      const over = p.parts.filter((m) => m.status !== 'completed');
      const note = over
        .map((m) => (p.to.length > 1 ? `${m.to.name}: ${noteOf(m)}` : noteOf(m)))
        .join(' ');
      return { who, at: p.at, text: p.text, files: p.files, note };
    });
}

export function saveChat(
  store: TeamStore,
  of: { thread: ThreadRow } | { room: RoomRow },
  now: Date,
): { name: string; text: string } {
  let title: string, projectId: number, entries: Entry[];
  if ('room' in of) {
    title = of.room.name;
    projectId = of.room.project_id;
    entries = ofRoom(store, of.room);
  } else {
    const agent = store.agent(of.thread.agent_id)!;
    title = threadName(agent, of.thread);
    projectId = agent.project_id;
    entries = ofThread(store, of.thread, agent.name);
  }
  const { name } = store.db.prepare('SELECT name FROM projects WHERE id = ?').get(projectId) as {
    name: string;
  };
  const file = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    name: `${file.slice(0, 80) || 'Conversation'} ${day(now)}.md`,
    text: write(title, `A conversation in ${name}.`, entries, now),
  };
}
