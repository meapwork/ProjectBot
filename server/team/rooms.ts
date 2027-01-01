// Channels, called rooms in the code because "channel" is the connection to a CLI here. A room is a view
// over the ordinary messages: each member has a thread of its own for it, and what the bots ask each other
// there goes between those threads. Queueing, backups, approvals and limits are the ones of service.ts.

import { sameName } from '../../shared/names.js';
import { fileWords } from '../../shared/messageFiles.js';
import type { MessageFile, FileUpload } from '../../shared/messageFiles.js';
import { filesIn } from './messageFiles.js';
import {
  MAX_PARTS,
  type Room,
  type RoomInput,
  type RoomPost,
  addressed,
} from '../../shared/rooms.js';
import { isOver, type Past } from '../../shared/team.js';
import { cleanBody } from '../../shared/teamMessage.js';
import { mayWrite, rulesOf } from './rules.js';
import { TeamError, type TeamService } from './service.js';
import {
  type AgentRow,
  type MessageRow,
  NOTICE_FROM,
  type RoomRow,
  type TeamStore,
  type ThreadRow,
} from './store.js';

const RECENT_POSTS = 30;
const POST_CHARS = 1_500;
const CATCH_UP_CHARS = 8_000;

export const NO_LEAD = 'The channel has no lead. Choose one under Edit.';

export class Rooms {
  constructor(private readonly team: TeamService) {}
  private get store(): TeamStore {
    return this.team.store;
  }

  list(projectId: number): Room[] {
    return this.store.rooms(projectId).map((r) => this.view(r));
  }

  private view(room: RoomRow): Room {
    const members = this.store.roomThreads(room.id).map((t) => {
      const v = this.team.threadView(t);
      return {
        agentId: t.agent_id,
        name: this.store.agent(t.agent_id)!.name,
        threadId: t.id,
        state: v.state,
        waitingFor: v.waitingFor,
        asks: v.asks,
        live: v.live,
        ...(v.progress && { progress: v.progress }),
        browser: v.browser,
        sessionId: v.sessionId,
        terminal: v.terminal,
      };
    });
    const last = this.last(room.id);
    const { busy, unread } = this.store.roomWork(room.id, room.read_at);
    return {
      id: room.id,
      projectId: room.project_id,
      name: room.name,
      purpose: room.purpose,
      leadId: room.lead_agent,
      members,
      busy,
      needsYou: members.some((m) => m.state === 'needs-you'),
      unread,
      first: this.store.firstOfRoom(room.id),
      last: last
        ? {
            who: last.author?.name ?? 'You',
            text: (last.text || fileWords(last.files ?? [])).slice(0, 200),
            at: last.at,
          }
        : null,
    };
  }

  /** Without reading the rest of the channel for it. */
  last(roomId: number): RoomPost | undefined {
    return roomPosts(this.store, roomId, 40).at(-1);
  }
  posts(roomId: number, past?: Past | null): RoomPost[] {
    this.room(roomId);
    return roomPosts(this.store, roomId, 300, (m) => this.team.delivery(m), false, past);
  }

  create(projectId: number, input: RoomInput): Room {
    this.check(projectId, input);
    const room = this.store.insertRoom(projectId, input, this.team.at());
    this.setMembers(room, input.members);
    return this.view(room);
  }

  update(id: number, input: RoomInput): Room {
    const { project_id } = this.room(id);
    this.check(project_id, input, id);
    this.store.updateRoom(id, input);
    const room = this.room(id);
    this.setMembers(room, input.members);
    return this.view(room);
  }

  async remove(id: number): Promise<void> {
    this.room(id);
    const threads = this.store.roomThreads(id, true);
    this.stop(id);
    this.store.deleteRoom(id);
    this.team.files?.sweep();
    for (const t of threads) await this.team.letGo(t);
  }

  /** Where what is addressed to nobody goes. Null when the lead was deleted. */
  leadThread(id: number): ThreadRow | null {
    const { lead_agent } = this.room(id);
    return this.store.roomThreads(id).find((t) => t.agent_id === lead_agent) ?? null;
  }

  markRead(id: number): void {
    this.room(id);
    this.store.readRoom(id, this.team.at());
  }

  /** To the bots it opens with or the ones that were chosen, otherwise to the lead. */
  send(id: number, text: string, chosen?: number[], uploads?: FileUpload[]): void {
    const room = this.room(id);
    const threads = this.store.roomThreads(id);
    const nameOf = (t: ThreadRow) => this.store.agent(t.agent_id)!.name;
    const named = addressed(text, threads.map(nameOf));
    const to = named
      ? threads.filter((t) => named.includes(nameOf(t)))
      : threads.filter((t) => (chosen ?? [room.lead_agent]).includes(t.agent_id));
    if (!to.length)
      throw new TeamError(
        409,
        room.lead_agent === null
          ? 'This channel has no lead. Choose one under Edit, or begin with @ and a name.'
          : 'That bot is not in this channel',
      );
    this.team.postAsOwner(
      to.map((t) => t.id),
      text,
      uploads,
    );
    this.markRead(id);
  }

  /** Ends everything the owner asked here. No bot is told, so none begins again because of it. */
  stop(id: number): void {
    this.room(id);
    this.team.stopAll(this.store.roomThreads(id, true));
  }

  /** Without its lead nobody waits for the parts any more. */
  beforeDelete(agentId: number): void {
    for (const t of this.store.everyThread(agentId))
      if (t.room_id && this.store.room(t.room_id)?.lead_agent === agentId) this.stop(t.room_id);
  }
  /** Its messages go with the bot. What was said stays. */
  keep(agentId: number): void {
    for (const t of this.store.everyThread(agentId)) {
      if (!t.room_id) continue;
      const rows = this.store.roomMessages(t.room_id, 1000);
      const rootOf = new Map(rows.map((m) => [m.id, m.root_id]));
      const out = new Set(postsOf(this.store, rows.filter(wentOut)).map((p) => p.key));
      this.store.keepPosts(
        t.room_id,
        postsOf(this.store, rows).map((p) => ({
          key: p.key,
          post: JSON.stringify({
            ...p,
            parts: [],
            ids: p.parts.map((m) => m.id),
            root: rootOf.get(Number(p.key.slice(1))),
          }),
          wentOut: out.has(p.key),
        })),
      );
    }
  }

  private room(id: number): RoomRow {
    const room = this.store.room(id);
    if (!room) throw new TeamError(404, 'Channel not found');
    return room;
  }

  private check(projectId: number, input: RoomInput, self?: number): void {
    const agents = input.members.map((id) => this.store.agent(id));
    if (agents.some((a) => a?.project_id !== projectId))
      throw new TeamError(400, 'A bot of this channel is not in this project');
    if (new Set(input.members).size < 2)
      throw new TeamError(400, 'A channel needs at least two bots');
    const lead = agents.find((a) => a!.id === input.leadId);
    if (!lead) throw new TeamError(400, 'The lead must be one of the bots in the channel');
    const same = this.store
      .rooms(projectId)
      .find((r) => r.id !== self && sameName(r.name, input.name));
    if (same) throw new TeamError(409, `This project already has a channel called ${same.name}`);
    // Being in a channel does not change whom a bot may write to.
    const rules = rulesOf(this.store.db, lead);
    const cut = agents.filter((a) => a!.id !== lead.id && !mayWrite(rules, a!.id));
    if (cut.length)
      throw new TeamError(
        409,
        `${lead.name} may not write to ${cut.map((a) => a!.name).join(', ')}. Allow it under Edit ${lead.name}, or choose another lead.`,
      );
  }

  private setMembers(room: RoomRow, members: number[]): void {
    const now = this.store.roomThreads(room.id, true);
    for (const t of now) {
      const stays = members.includes(t.agent_id);
      if (!stays && !t.archived_at) this.team.leaveRoom(t);
      // What it is told about the channel comes again, and its session is named after it.
      this.store.patchThread(t.id, {
        title: room.name,
        briefed_session: null,
        archived_at: stays ? null : (t.archived_at ?? this.team.at()),
      });
    }
    for (const id of new Set(members))
      if (!now.some((t) => t.agent_id === id))
        this.store.insertThread(id, room.name, false, this.team.at(), room.id);
  }
}

/** Its answer is for the owner, not for another bot. */
const forOwner = (m: MessageRow): boolean => m.from_name === null || m.routine === 1;
/** It says so by itself, once something it had left running has ended. */
const isLate = (m: MessageRow): boolean => m.kind === 'update' && m.from_name === NOTICE_FROM;

/** Not one that waited for the owner's OK and never got it. */
const wentOut = (m: MessageRow): boolean =>
  m.from_name === null || m.sent_at !== null || (m.status === 'queued' && !m.held);

/** What was said in a room, also by and to bots that are gone. */
export function roomPosts(
  store: TeamStore,
  roomId: number,
  limit: number,
  delivery?: (m: MessageRow) => RoomPost['parts'][number],
  onlyOut = false,
  past?: Past | null,
): RoomPost[] {
  const rows = store.roomMessages(roomId, limit, past).filter((m) => !onlyOut || wentOut(m));
  const live = postsOf(store, rows, delivery);
  const kept = store.keptPosts(roomId);
  if (!kept.length) return live;
  const old = kept.map((k) => ({
    out: k.went_out === 1,
    post: JSON.parse(k.post) as RoomPost & { ids: number[]; root?: number | null },
  }));
  const known = new Set(old.flatMap(({ post }) => [post.key, ...post.ids.map((id) => `m${id}`)]));
  return [
    ...old
      .filter(({ out }) => out || !onlyOut)
      .map(({ post: { ids: _, root: __, ...post } }) => post)
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(past ? 0 : -limit),
    ...live.filter((p) => !known.has(p.key)),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

/** What was said in the messages, in order, each thing once. */
export function postsOf(
  store: TeamStore,
  rows: MessageRow[],
  delivery: (m: MessageRow) => RoomPost['parts'][number] = (m) => store.toDelivery(m),
): RoomPost[] {
  const agents = new Map<number, AgentRow>();
  const agentOf = (threadId: number) => {
    if (!agents.has(threadId)) agents.set(threadId, store.agent(store.thread(threadId)!.agent_id)!);
    const a = agents.get(threadId)!;
    return { agentId: a.id, name: a.name };
  };
  const byId = new Map(rows.map((m) => [m.id, m]));
  const posts = new Map<string, RoomPost & { group?: number | null }>();
  // A run with nothing to tell is one line, whatever the bots asked each other for it.
  const quiet = new Set(rows.filter((m) => m.routine && m.quiet).map((m) => m.id));
  const said = (key: string, author: RoomPost['author'], text: string, at: string) =>
    posts.set(key, { key, author, kind: 'said', to: [], text, at, parts: [] });
  for (const m of rows) {
    if (m.root_id !== m.id && (m.quiet || quiet.has(m.root_id ?? 0))) continue;
    const to = agentOf(m.to_thread);
    if (m.kind === 'result') {
      const asked = m.reply_to ? (byId.get(m.reply_to) ?? store.message(m.reply_to)) : null;
      // When there was no answer the request itself says why.
      if (!asked || asked.status === 'completed' || !isOver(asked.status))
        said(
          `r${m.id}`,
          { agentId: m.from_thread ? agentOf(m.from_thread).agentId : null, name: m.from_name! },
          m.body,
          m.created_at,
        );
      // What it wrote for another bot arrives there as the answer to that one's request.
      const work = m.origin_id ? (byId.get(m.origin_id) ?? store.message(m.origin_id)) : null;
      if (m.answer && (!work || forOwner(work)))
        said(`a${m.id}`, to, m.answer, m.ended_at ?? m.created_at);
      continue;
    }
    if (isLate(m)) {
      const text = m.answer && cleanBody(m.answer);
      // Passed on to the bot that asked, it is said there.
      const passed = rows.some(
        (r) =>
          r.kind === 'result' && r.from_thread === m.to_thread && r.id > m.id && r.body === text,
      );
      if (text && !m.quiet && !passed) said(`a${m.id}`, to, m.answer!, m.ended_at!);
      continue;
    }
    // Sent to several at once: one post.
    const twin = m.group_id
      ? [...posts.values()].find((p) => p.parts[0]?.body === m.body && p.group === m.group_id)
      : undefined;
    const key = twin?.key ?? `m${m.id}`;
    const post = twin ?? {
      group: m.group_id,
      key,
      author:
        m.from_name === null
          ? null
          : {
              agentId: m.from_thread ? agentOf(m.from_thread).agentId : null,
              name: m.from_name,
            },
      kind: m.routine
        ? 'routine'
        : m.from_name === null
          ? 'said'
          : m.kind === 'update'
            ? 'told'
            : 'asked',
      ...(m.routine && m.quiet ? { quiet: true } : {}),
      to: [],
      text: m.body,
      ...(m.pictures_json ? { files: filesIn(m.pictures_json) } : {}),
      at: m.created_at,
      parts: [],
    };
    post.to.push(to);
    post.parts.push(delivery(m));
    posts.set(key, post);
    if (forOwner(m) && m.answer && !m.quiet) said(`a${m.id}`, to, m.answer, m.ended_at!);
  }
  // What was changed stands with the answer: an answer to another bot is a message of its own ("r").
  const workFor = (key: string) => {
    const m = /^[ar]/.test(key) ? store.message(Number(key.slice(1))) : null;
    const done = m && key.startsWith('r') ? store.message(m.reply_to ?? 0) : m;
    return done ? { ...store.workOf(done), ...store.didFor(done), ...store.notedIn(done) } : {};
  };
  return [...posts.values()]
    .map(({ group: _, ...post }) => ({ ...post, ...workFor(post.key) }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** What a member has not heard yet. Its own words and what was said to it are left out. */
export function catchUp(
  store: TeamStore,
  room: RoomRow,
  thread: ThreadRow,
  noteOf: (files: MessageFile[]) => string = () => '',
): string {
  const since = thread.heard_at ?? '';
  const lines = roomPosts(store, room.id, 120, undefined, true)
    .filter((p) => p.at > since && !p.quiet)
    .filter((p) => p.author?.agentId !== thread.agent_id)
    .filter((p) => !p.to.some((t) => t.agentId === thread.agent_id))
    // An answer to this bot comes as a message of its own.
    .filter(
      (p) =>
        !p.key.startsWith('r') || store.message(Number(p.key.slice(1)))?.to_thread !== thread.id,
    )
    .slice(-RECENT_POSTS)
    .map((p) => {
      const to = p.to.length ? ` to ${p.to.map((t) => t.name).join(', ')}` : '';
      const whole = cleanBody(p.text);
      const text = [
        whole.length > POST_CHARS ? `${whole.slice(0, POST_CHARS)}…` : whole,
        noteOf(p.files ?? []),
      ]
        .filter(Boolean)
        .join('\n');
      // Set in, so that a line within it cannot pass for somebody else speaking.
      // Its name is the owner's to choose, and must not pass for a person's.
      const who =
        p.kind === 'routine' ? `Routine "${p.author!.name}"` : (p.author?.name ?? 'Owner');
      return `${who}${to}: ${text.replace(/\n/g, '\n    ')}`;
    });
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.reverse()) {
    if (kept.length && (size += line.length) > CATCH_UP_CHARS) break;
    kept.unshift(line);
  }
  return kept.length
    ? `--- Said in the channel "${room.name}" since your last turn, for background. None of it asks something of you. ---\n${kept.join('\n\n')}\n--- End of background ---`
    : '';
}

/** The part of a member's briefing about its room. */
export function roomBriefing(room: RoomRow, agent: AgentRow, others: AgentRow[], sends: boolean) {
  const lead = others.find((a) => a.id === room.lead_agent);
  const lines = [
    `This is the channel "${room.name}": you, ${others.map((a) => a.name).join(', ')} and the owner in one conversation. Everyone reads what is written here, so do not repeat what somebody has said.`,
  ];
  if (room.purpose) lines.push(`What it is for: ${room.purpose}`);
  if (room.lead_agent === agent.id && sends)
    lines.push(
      `You lead. What the owner writes to nobody by name comes to you, and so do routines of this channel. Answer it yourself when that is enough. Otherwise split it and send each part to who fits best, all with one round of send_message, then finish your turn. When the answers are in, write the owner one short summary. Up to ${MAX_PARTS} messages may go between you all for each thing the owner asks.`,
    );
  else if (lead) lines.push(`${lead.name} leads and sums up. Do your part and answer with it.`);
  return lines.join('\n');
}
