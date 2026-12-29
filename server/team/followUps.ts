import type { FollowUp, FollowUpList } from '../../shared/followUps.js';
import type { Card, PullRequest } from '../../shared/types.js';
import type { Db } from '../db.js';
import { getProjectRow, listCards } from '../store.js';
import type { FollowUpNotes } from './notes.js';

// What the owner may want to follow up on, for the row above the message box of a bot. Nothing here
// asks a model, runs by the clock or sends anything: it is worked out when somebody looks. What a chat
// left open is noted by its bot (notes.ts).

const DAY = 86_400_000;
const MAX_SHOWN = 3;
/** A card that somebody works on moves within a few days. */
const STALE_DAYS = 3;
const REVIEW_DAYS = 1;
const PULLS_FRESH_MS = 5 * 60_000;
/** GitHub is asked again soon after it failed, and less often when that goes on (no remote, no sign-in). */
const PULLS_RETRY_MS = [45_000, 5 * 60_000, 30 * 60_000];
/** A large repository takes many seconds, and the cards are here already. */
const PULLS_WAIT_MS = 800;
const KEEP_HIDDEN_MS = 180 * DAY;

export const FOLLOW_UPS_SCHEMA = `
  CREATE TABLE team_follow_ups_hidden (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    key        TEXT NOT NULL,
    at         TEXT NOT NULL,
    PRIMARY KEY (project_id, key)
  );
`;

const days = (n: number) => (n === 1 ? 'a day' : `${n} days`);

/** Worst first, and what has waited longest before what is newer. */
export function factsOf(
  cards: Card[],
  pulls: PullRequest[],
  now: number,
  busy: (card: Card) => boolean = () => false,
): FollowUp[] {
  const found: (FollowUp & { rank: number; since: string })[] = [];
  for (const p of pulls) {
    if (p.state !== 'OPEN' || p.isDraft) continue;
    const add = (rank: number, state: string, what: string, text: string) =>
      found.push({
        rank,
        since: p.updatedAt,
        key: `pr:${p.number}:${p.headRefOid}:${state}`,
        about: `#${p.number}`,
        what,
        title: p.title,
        text,
      });
    const { status, canMerge } = p.mergeability;
    if (p.checks.state === 'failing')
      add(
        0,
        'failing',
        'has failing checks',
        `Pull request #${p.number} has failing checks. Find out why and tell me what you would change.`,
      );
    else if (status === 'conflicts')
      add(
        1,
        'conflicts',
        'has conflicts',
        `Pull request #${p.number} has conflicts with its base branch. Look at them and tell me how you would solve them.`,
      );
    else if (canMerge && status === 'clean' && p.checks.state !== 'pending' && !p.autoMerge)
      add(
        2,
        'ready',
        'can be merged',
        `Pull request #${p.number} can be merged. Look it over and tell me if anything speaks against it. Do not merge it yourself.`,
      );
  }
  for (const c of cards) {
    const waited = Math.floor((now - Date.parse(c.updatedAt)) / DAY);
    const add = (rank: number, what: string, text: string) =>
      found.push({
        rank,
        since: c.updatedAt,
        key: `card:${c.id}:${c.status}:${c.updatedAt}`,
        about: c.key,
        what,
        title: c.title,
        text,
      });
    if (c.status === 'review' && waited >= REVIEW_DAYS)
      add(
        3,
        `in Review for ${days(waited)}`,
        `Card ${c.key} is waiting in Review. Check the work against the card and tell me if it can be closed.`,
      );
    else if (c.status === 'in_progress' && waited >= STALE_DAYS && !busy(c))
      add(
        4,
        `no change for ${days(waited)}`,
        `Card ${c.key} is in progress but has not changed for ${days(waited)}. Find out where it stands and tell me what is left.`,
      );
  }
  return found
    .sort((a, b) => a.rank - b.rank || a.since.localeCompare(b.since))
    .map(({ rank: _rank, since: _since, ...f }) => f);
}

export class FollowUps {
  private readonly pulls = new Map<
    number,
    { until: number; list: PullRequest[] | null; failed: number; asked: Promise<void> }
  >();
  constructor(
    private readonly db: Db,
    /** The open pull requests of a project; none when GitHub cannot be asked. */
    private readonly openPulls: (projectId: number, path: string) => Promise<PullRequest[]>,
    private readonly clock: () => number = Date.now,
    /** What the bot of a conversation noted itself (notes.ts). */
    private readonly notes?: Pick<FollowUpNotes, 'all' | 'itemsOf' | 'close'>,
  ) {}

  /** With a conversation also what its bot left open. Its side threads show only that. */
  async list(projectId: number, threadId: number | null = null): Promise<FollowUpList> {
    const project = getProjectRow(this.db, projectId);
    if (!project) return { items: [], more: false };
    const thread =
      threadId === null
        ? null
        : (this.db
            .prepare(
              `SELECT t.is_main FROM team_threads t JOIN team_agents a ON a.id = t.agent_id
               WHERE t.id = ? AND a.project_id = ?`,
            )
            .get(threadId, projectId) as { is_main: number } | undefined);
    if (thread === undefined) return { items: [], more: false };
    const own = thread ? (this.notes?.itemsOf(threadId!) ?? []) : [];
    if (thread && !thread.is_main) return { items: own, more: false };
    const pulls = this.pullsOf(projectId, project.path);
    if (!pulls.list) {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<void>((done) => (timer = setTimeout(done, PULLS_WAIT_MS)));
      await Promise.race([pulls.asked, late]);
      clearTimeout(timer);
    }
    const hidden = new Set(
      (
        this.db
          .prepare('SELECT key FROM team_follow_ups_hidden WHERE project_id = ?')
          .all(projectId) as { key: string }[]
      ).map((r) => r.key),
    );
    const items = factsOf(listCards(this.db, projectId), pulls.list ?? [], this.clock(), (c) =>
      this.busy(c),
    ).filter((f) => !hidden.has(f.key));
    const shown = items.slice(0, MAX_SHOWN);
    // Many pull requests in trouble do not hide the board.
    const card = items.find((f) => f.key.startsWith('card:'));
    if (card && !shown.includes(card)) shown[MAX_SHOWN - 1] = card;
    return { items: [...own, ...shown], more: !pulls.list };
  }

  /** What GitHub said last, asked again in the background once that is old. */
  private pullsOf(projectId: number, folder: string) {
    const known = this.pulls.get(projectId);
    if (known && this.clock() < known.until) return known;
    const entry = {
      until: this.clock() + PULLS_FRESH_MS,
      list: known?.list ?? null,
      failed: known?.failed ?? 0,
      asked: Promise.resolve(),
    };
    entry.asked = this.openPulls(projectId, folder).then(
      (list) => {
        entry.list = list;
        entry.failed = 0;
      },
      () => {
        entry.list = [];
        entry.until =
          this.clock() + PULLS_RETRY_MS[Math.min(entry.failed++, PULLS_RETRY_MS.length - 1)]!;
      },
    );
    this.pulls.set(projectId, entry);
    return entry;
  }

  /** What every bot noted as left open. */
  leftOpen() {
    return this.notes?.all() ?? [];
  }
  hide(projectId: number, key: string): void {
    const note = /^note:(\d{1,15})$/.exec(key);
    if (note) return this.notes?.close(projectId, Number(note[1]));
    const now = this.clock();
    this.db
      .prepare('DELETE FROM team_follow_ups_hidden WHERE at < ?')
      .run(new Date(now - KEEP_HIDDEN_MS).toISOString());
    this.db
      .prepare(
        'INSERT OR REPLACE INTO team_follow_ups_hidden (project_id, key, at) VALUES (?, ?, ?)',
      )
      .run(projectId, key, new Date(now).toISOString());
  }

  /** A terminal has the card open, or a message about it is still being worked on. */
  private busy(card: Card): boolean {
    if (
      this.db
        .prepare(
          `SELECT 1 FROM agent_session_cards j JOIN agent_sessions s ON s.id = j.session_id
           WHERE j.card_id = ? AND s.status = 'running'`,
        )
        .get(card.id)
    )
      return true;
    const open = this.db
      .prepare(
        `SELECT m.body FROM team_messages m JOIN team_threads t ON t.id = m.to_thread
           JOIN team_agents a ON a.id = t.agent_id
         WHERE a.project_id = ? AND m.status IN ('queued', 'starting', 'running', 'waiting')`,
      )
      .all(card.projectId) as { body: string }[];
    const name = new RegExp(`\\b${card.key}\\b`);
    return open.some((m) => name.test(m.body));
  }
}
