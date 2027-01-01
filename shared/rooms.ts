import type { Noted } from './memory.js';
import type { MessageFile } from './messageFiles.js';
import { sameName } from './names.js';
import type { BotAsk, TeamDelivery, TurnSteps, TurnWork, TeamThread, ThreadState } from './team.js';

// A channel on screen, a room in the code: several bots in one conversation, one of them leading.

export const MAX_MEMBERS = 8;
/** Messages between the bots of a room for one thing the owner wrote. */
export const MAX_PARTS = 8;

export interface RoomInput {
  name: string;
  purpose: string;
  /** Bots, the lead among them. */
  members: number[];
  leadId: number;
}

export interface RoomMember {
  agentId: number;
  name: string;
  /** Its own thread for this room. */
  threadId: number;
  state: ThreadState;
  waitingFor: string[];
  asks: BotAsk[];
  live: string;
  progress?: TeamThread['progress'];
  browser: TeamThread['browser'];
  sessionId: number | null;
  terminal: boolean;
}

export interface Room {
  id: number;
  projectId: number;
  name: string;
  purpose: string;
  /** Null once the lead was deleted: the owner chooses another. */
  leadId: number | null;
  members: RoomMember[];
  /** Something the owner asked is not finished. */
  busy: boolean;
  needsYou: boolean;
  /** Requests of the owner that ended since they last looked. */
  unread: number;
  /** The oldest message there is, to tell whether more can be shown. */
  first?: number | null;
  last: { who: string; text: string; at: string } | null;
}

/** Something said in a room, by the owner or a bot. */
export interface RoomPost {
  key: string;
  /** Null: the owner. */
  author: { agentId: number | null; name: string } | null;
  /** `asked` and `told` go from one bot to others; `said` is for everyone. A `routine` started by itself,
   *  and the author has its name. */
  kind: 'said' | 'asked' | 'told' | 'routine';
  to: { agentId: number; name: string }[];
  text: string;
  files?: MessageFile[];
  at: string;
  /** A routine that had nothing to tell. What was said for it is left out. */
  quiet?: boolean;
  /** What the bot changed in files for this. */
  work?: TurnWork;
  did?: TurnSteps;
  noted?: Noted[];
  /** The messages behind it, for their status. */
  parts: TeamDelivery[];
}

/** Whom a message opens with: "@Forge, @Iris ...", "@everyone ...". Null: nobody by name. */
export function addressed(text: string, names: string[]): string[] | null {
  const byLength = [...names].sort((a, b) => b.length - a.length);
  const found = new Set<string>();
  let rest = text.normalize('NFC').trimStart();
  for (;;) {
    if (!rest.startsWith('@')) break;
    const said = rest.slice(1);
    const long = (n: string) => n.normalize('NFC').length;
    const ends = (n: string) =>
      sameName(said.slice(0, long(n)), n) && !/^[\p{L}\p{N}_-]/u.test(said.slice(long(n)));
    if (ends('everyone')) return names;
    const name = byLength.find(ends);
    if (!name) break;
    found.add(name);
    rest = rest.slice(1 + long(name)).replace(/^[\s,:&]+(?:and\s+(?=@))?/i, '');
  }
  return found.size ? names.filter((n) => found.has(n)) : null;
}
