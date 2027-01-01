// Specialists: definitions, runs, the queue and the move to a backup target.

import { byName } from '../../shared/names.js';
import { noteTurn } from '../usage/book.js';
import path from 'node:path';
import type {
  Specialist,
  SpecialistAttempt,
  SpecialistHold,
  SpecialistInput,
  SpecialistRun,
  SpecialistRunStatus,
  SpecialistTarget,
  SpecialistView,
} from '../../shared/specialists.js';
import { SPECIALIST_PROVIDERS, SPECIALIST_TASK_MAX } from '../../shared/specialists.js';
import { sameTargets } from '../../shared/team.js';
import { globalDefaults, projectDefaults } from '../team/newBots.js';
import type { OrchestratorFailoverKind } from '../../shared/orchestrator.js';
import { diffSince, snapshotTree } from '../agents/gitChanges.js';
import type { Db } from '../db.js';
import { OWN_LOGIN } from '../../shared/team.js';
import { resetsIn } from '../agents/limitSaid.js';
import { classifyFailoverError } from '../orchestrator/failoverGate.js';
import { type RunTools, type SubagentTools, toolWords } from '../toolServers/subagents.js';
import { isLeftover } from './leftover.js';
import { capText, killTree, runAttempt, type SpawnFn } from './runner.js';

export const MAX_RUNS_PER_PROJECT = 3;
export const MAX_RUNS = 6;
export const MAX_CALLS_PER_HOUR = 20;
const STOPPED = 'ProjectBot stopped while it ran';

export interface SpecialistOptions {
  /** Where logs go: <dataDir>/specialists/. */
  dataDir: string;
  projectPath(projectId: number): string | null;
  accountEnv(accountId: string): Record<string, string>;
  prepareModels?(targets: SpecialistTarget[]): Promise<void>;
  /** Per-tool environment variables (PM-1770). */
  providerEnv?(providerId: string): Promise<Record<string, string>>;
  /** The model a short name stands for. */
  fullModel?(providerId: string, model: string, accountId: string | null): Promise<string>;
  /** The folder of an added login. */
  accountHome?(accountId: string): string;
  /** The environment with the key of a login that is one. */
  withKey?(accountId: string, env: Record<string, string>): Promise<Record<string, string>>;
  /** Variables that would win over the account's login, such as an API key. */
  accountOverrides?(accountId: string): string[];
  /** Quota holds shared with the rest of the app. A plain string is a reason with no end time. */
  held(target: SpecialistTarget): SpecialistHold | string | null;
  hold(target: SpecialistTarget, kind: OrchestratorFailoverKind, resetsAt?: string): void;
  /** Whether so little of a limit is left that another model should go first. */
  low?(target: SpecialistTarget, percentLeft: number): boolean;
  /** The logins a tool may use in turn, for a target that names none; null is this computer's own. */
  logins?(
    providerId: string,
    model: string | null,
    reasoningEffort: string | null,
  ): (string | null)[];
  onFinished?(run: SpecialistRun): void;
  /** Connected servers, for the subagents the owner gave some of their tools. */
  tools?: Pick<SubagentTools, 'forRun'>;
  spawn?: SpawnFn;
}

export class SpecialistError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 429,
    message: string,
  ) {
    super(message);
  }
}

interface SpecialistRow {
  id: number;
  project_id: number | null;
  name: string;
  purpose: string;
  instructions: string;
  access: Specialist['access'];
  timeout_minutes: number;
  targets: string;
  inherit_models: number;
  rotation: Specialist['rotation'];
  switch_at_percent: number | null;
  created_at: string;
  updated_at: string;
}

interface RunRow {
  id: number;
  pid: number | null;
  pid_at: string | null;
  tools_bot: number | null;
  specialist_id: number | null;
  definition: string;
  session_id: number | null;
  project_id: number;
  task: string;
  status: SpecialistRunStatus;
  attempts: string;
  answer: string | null;
  files: string;
  error: string | null;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
}

const now = () => new Date().toISOString();

const toSpecialist = (r: SpecialistRow): Specialist => ({
  id: r.id,
  projectId: r.project_id,
  name: r.name,
  purpose: r.purpose,
  instructions: r.instructions,
  access: r.access,
  timeoutMinutes: r.timeout_minutes,
  targets: JSON.parse(r.targets) as SpecialistTarget[],
  inheritModels: !!r.inherit_models,
  rotation: r.rotation,
  switchAtPercent: r.switch_at_percent,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toRun = (r: RunRow): SpecialistRun => ({
  id: r.id,
  specialistId: r.specialist_id,
  specialistName: (JSON.parse(r.definition) as Specialist).name,
  sessionId: r.session_id,
  projectId: r.project_id,
  task: r.task,
  status: r.status,
  attempts: JSON.parse(r.attempts) as SpecialistAttempt[],
  answer: r.answer,
  files: JSON.parse(r.files) as string[],
  error: r.error,
  createdAt: r.created_at,
  startedAt: r.started_at,
  endedAt: r.ended_at,
});

const targetKey = (t: SpecialistTarget) =>
  JSON.stringify([t.providerId, t.model, t.reasoningEffort, t.accountId]);

const OWN = String(OWN_LOGIN);
const loginKey = (t: SpecialistTarget) => `${t.providerId}#${t.accountId ?? ''}`;

export const describeTarget = (t: SpecialistTarget) =>
  [t.providerId, t.model, t.reasoningEffort, t.accountId && `account ${t.accountId}`]
    .filter(Boolean)
    .join(' ');

/** A reset time named in the error itself, when the CLI gives one. */
export function resetTime(error: string, from = Date.now()): string | undefined {
  const epoch = /limit reached\|(\d{10})\b/i.exec(error)?.[1];
  if (epoch) return new Date(Number(epoch) * 1000).toISOString();
  const wait = /try again in ((?:\d+ (?:day|hour|minute)s?[ ,]*(?:and )?)+)/i.exec(error)?.[1];
  if (!wait) return resetsIn(error, from) ?? undefined;
  const unit = { day: 86_400_000, hour: 3_600_000, minute: 60_000 };
  let ms = 0;
  for (const [, n, u] of wait.matchAll(/(\d+) (day|hour|minute)/gi))
    ms += Number(n) * unit[u!.toLowerCase() as keyof typeof unit];
  return new Date(from + ms).toISOString();
}

/** What an attempt had done when its model was cut off, for the one that carries on. */
interface CutOff {
  /** Null: nobody can tell. */
  files: string[] | null;
  words: string;
}

/** Whether a text speaks of a file, by its name alone or with its folder. */
function names(text: string, file: string): boolean {
  const name = path.posix.basename(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w.-])${name}(?![\\w-]|\\.\\w)`, 'im').test(text);
}

function carryOn({ files, words }: CutOff): string {
  const said = words.trim().slice(-1500);
  return [
    'Another model began this task. A limit or a problem with its service ended its work early.',
    files?.length
      ? `Files that changed meanwhile: ${files.slice(0, 30).join(', ')}${files.length > 30 ? ' and more' : ''}.`
      : 'It may have changed files in the project.',
    said && `The last thing it wrote:\n${said}`,
    'Look at what is there first. Keep what is good, repeat nothing that is done, and finish the task.',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildPrompt(
  definition: Specialist,
  task: string,
  before: CutOff | null,
  tools: string,
): string {
  return [
    // A fixed first line: a bare task like "review" or "-x" must not read as a CLI command.
    'You are doing one task for another agent. It sees only your final answer.',
    definition.instructions.trim(),
    before && carryOn(before),
    tools,
    `Task:\n${task}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export const STOPPED_BY_OWNER = 'You stopped it';

export class SpecialistService {
  private running = new Map<
    number,
    { projectId: number; abort: AbortController; done: Promise<void> }
  >();
  private waiters = new Map<number, Set<() => void>>();
  /** Which login each run is on now: the next run takes another one if it can. */
  private using = new Map<number, string>();
  private closed = false;
  /** Nothing new starts beside what the last app left. */
  private ending: boolean;

  constructor(
    private db: Db,
    private options: SpecialistOptions,
  ) {
    const lost = this.db
      .prepare(`SELECT * FROM specialist_runs WHERE status = 'running'`)
      .all() as unknown as RunRow[];
    this.ending = lost.length > 0;
    // After the caller has finished wiring itself up (onFinished and the holds may need it).
    queueMicrotask(() => {
      void this.endLeftovers(lost).then(() => {
        if (this.closed) return;
        this.ending = false;
        this.settleLost(lost);
        this.pump();
      });
    });
  }

  /** The app was stopped hard, and the processes of these runs may still be at work. */
  private async endLeftovers(lost: RunRow[]): Promise<void> {
    for (const { pid, pid_at } of lost)
      if (pid && pid_at && (await isLeftover(pid, pid_at))) killTree(pid);
  }

  private settleLost(lost: RunRow[]): void {
    for (const row of lost) {
      const attempts = (JSON.parse(row.attempts) as SpecialistAttempt[]).map((a) =>
        a.outcome === 'running'
          ? { ...a, outcome: 'failed' as const, endedAt: now(), reason: STOPPED }
          : a,
      );
      this.finish(row.id, 'failed', { error: STOPPED, attempts });
    }
  }

  /** Kills what is running. Queued runs stay queued for the next start. */
  async close(): Promise<void> {
    this.closed = true;
    const live = [...this.running];
    for (const [id, run] of live) {
      this.finish(id, 'failed', { error: STOPPED });
      run.abort.abort();
    }
    await Promise.all(live.map(([, run]) => run.done));
  }

  // ---- Definitions --------------------------------------------------------------------------

  /** With a project: its own and the global ones. Without: all. */
  list(projectId?: number): Specialist[] {
    const rows =
      projectId === undefined
        ? this.db.prepare('SELECT * FROM specialists').all()
        : this.db
            .prepare('SELECT * FROM specialists WHERE project_id IS NULL OR project_id = ?')
            .all(projectId);
    return byName(rows as unknown as SpecialistRow[]).map(toSpecialist);
  }

  get(id: number): Specialist {
    const row = this.db.prepare('SELECT * FROM specialists WHERE id = ?').get(id);
    if (!row) throw new SpecialistError(404, 'Specialist not found');
    return toSpecialist(row as unknown as SpecialistRow);
  }

  view(definition: Specialist): SpecialistView {
    const holds = definition.targets.map((t) => this.holdOf(t));
    const next = this.choose(definition);
    return {
      ...definition,
      holds,
      nextTarget: next
        ? definition.targets.findIndex((t) => targetKey(t) === targetKey(next.wanted))
        : null,
    };
  }

  private withModels(input: SpecialistInput, installed: readonly string[]) {
    if (!input.inheritModels) return input;
    const shared =
      input.projectId === null
        ? globalDefaults(this.db, installed)
        : projectDefaults(this.db, input.projectId, installed);
    const plan = shared.subagentPlan;
    if (!plan) throw new SpecialistError(400, 'Install an AI tool before using shared models.');
    return {
      ...input,
      ...plan,
      targets: plan.targets.map((t): SpecialistTarget => ({
        ...t,
        providerId: t.providerId as SpecialistTarget['providerId'],
        accountId: null,
      })),
    };
  }

  create(input: SpecialistInput, installed: readonly string[] = SPECIALIST_PROVIDERS): Specialist {
    input = this.withModels(input, installed);
    const at = now();
    const id = this.write(() =>
      this.db
        .prepare(
          `INSERT INTO specialists (project_id, name, purpose, instructions, access,
             timeout_minutes, targets, rotation, switch_at_percent, inherit_models, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(...this.columns(input), at, at),
    ).lastInsertRowid;
    return this.get(Number(id));
  }

  update(
    id: number,
    patch: Partial<SpecialistInput>,
    installed: readonly string[] = SPECIALIST_PROVIDERS,
  ): Specialist {
    const previous = this.get(id);
    const changed =
      (patch.targets && !sameTargets(patch.targets, previous.targets)) ||
      (patch.switchAtPercent !== undefined && patch.switchAtPercent !== previous.switchAtPercent);
    const inheritModels = patch.inheritModels ?? (!!previous.inheritModels && !changed);
    const next = this.withModels({ ...previous, ...patch, inheritModels }, installed);
    this.write(() =>
      this.db
        .prepare(
          `UPDATE specialists SET project_id = ?, name = ?, purpose = ?, instructions = ?,
             access = ?, timeout_minutes = ?, targets = ?, rotation = ?,
             switch_at_percent = ?, inherit_models = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(...this.columns(next), now(), id),
    );
    return this.get(id);
  }

  delete(id: number): void {
    this.get(id);
    const open = this.db
      .prepare(
        `SELECT id FROM specialist_runs WHERE specialist_id = ? AND status IN ('queued','running')`,
      )
      .all(id) as unknown as { id: number }[];
    for (const run of open) this.cancel(run.id);
    this.db.prepare('DELETE FROM specialists WHERE id = ?').run(id);
  }

  private columns(input: SpecialistInput) {
    return [
      input.projectId,
      input.name,
      input.purpose,
      input.instructions,
      input.access,
      input.timeoutMinutes,
      JSON.stringify(input.targets),
      input.rotation,
      input.switchAtPercent,
      Number(!!input.inheritModels),
    ] as const;
  }

  private write<T>(run: () => T): T {
    try {
      return run();
    } catch (e) {
      const message = (e as Error).message;
      if (message.includes('UNIQUE'))
        throw new SpecialistError(409, 'A specialist with this name already exists');
      if (message.includes('FOREIGN KEY')) throw new SpecialistError(404, 'Project not found');
      throw e;
    }
  }

  // ---- Runs ---------------------------------------------------------------------------------

  runs(projectId?: number, limit = 30): SpecialistRun[] {
    const rows =
      projectId === undefined
        ? this.db.prepare('SELECT * FROM specialist_runs ORDER BY id DESC LIMIT ?').all(limit)
        : this.db
            .prepare('SELECT * FROM specialist_runs WHERE project_id = ? ORDER BY id DESC LIMIT ?')
            .all(projectId, limit);
    return (rows as unknown as RunRow[]).map(toRun);
  }

  /** What one thread of an agent called, over all the sessions it has had. Newest first. */
  runsForThread(threadId: number, limit = 50): SpecialistRun[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM specialist_runs
         WHERE session_id IN (SELECT session_id FROM team_sessions WHERE thread_id = ?)
         ORDER BY id DESC LIMIT ?`,
      )
      .all(threadId, limit);
    return (rows as unknown as RunRow[]).map(toRun);
  }

  /** What the bots of a channel called there. Newest first. */
  runsForRoom(roomId: number, limit = 50): SpecialistRun[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, a.name AS by_name FROM specialist_runs r
           JOIN team_sessions s ON s.session_id = r.session_id
           JOIN team_threads t ON t.id = s.thread_id
           JOIN team_agents a ON a.id = t.agent_id
         WHERE t.room_id = ? ORDER BY r.id DESC LIMIT ?`,
      )
      .all(roomId, limit) as unknown as (RunRow & { by_name: string })[];
    return rows.map((r) => ({ ...toRun(r), by: r.by_name }));
  }

  getRun(id: number): SpecialistRun {
    const row = this.row(id);
    if (!row) throw new SpecialistError(404, 'Run not found');
    return toRun(row);
  }

  run(input: {
    specialistId: number;
    projectId: number;
    sessionId: number | null;
    task: string;
    /** The bot whose connected servers it may use. */
    toolsBot?: number | null;
  }): SpecialistRun {
    const definition = this.get(input.specialistId);
    if (definition.projectId !== null && definition.projectId !== input.projectId)
      throw new SpecialistError(404, 'Specialist not found');
    if (!this.options.projectPath(input.projectId))
      throw new SpecialistError(404, 'Project not found');
    const task = input.task.trim();
    if (!task) throw new SpecialistError(400, 'The task is empty');
    if (task.length > SPECIALIST_TASK_MAX)
      throw new SpecialistError(400, `The task is over ${SPECIALIST_TASK_MAX} characters`);
    if (input.sessionId !== null) {
      const { n } = this.db
        .prepare(
          'SELECT COUNT(*) AS n FROM specialist_runs WHERE session_id = ? AND created_at > ?',
        )
        .get(input.sessionId, new Date(Date.now() - 3_600_000).toISOString()) as { n: number };
      if (n >= MAX_CALLS_PER_HOUR)
        throw new SpecialistError(
          429,
          `This session has made ${MAX_CALLS_PER_HOUR} subagent calls in the last hour`,
        );
    }
    const id = Number(
      this.db
        .prepare(
          `INSERT INTO specialist_runs
             (specialist_id, definition, session_id, project_id, task, status, created_at, tools_bot)
           VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
        )
        .run(
          definition.id,
          JSON.stringify(definition),
          input.sessionId,
          input.projectId,
          task,
          now(),
          input.toolsBot ?? null,
        ).lastInsertRowid,
    );
    // No point queueing a run that cannot start.
    if (definition.targets.every((t) => this.holdOf(t)))
      this.finish(id, 'failed', { error: this.allHeld(definition.targets) });
    else this.pump();
    return this.getRun(id);
  }

  private async toolsOf(row: RunRow): Promise<RunTools | null> {
    const { access } = JSON.parse(row.definition) as Specialist;
    if (!row.specialist_id || !this.options.tools || access !== 'edit') return null;
    return this.options.tools.forRun({
      specialistId: row.specialist_id,
      projectId: row.project_id,
      bot: row.tools_bot,
    });
  }
  /** Connected servers the owner gave the subagent that this run does without. */
  async toolsLeftOut(id: number): Promise<string[]> {
    const row = this.row(id);
    if (!row) return [];
    const tools = await this.toolsOf(row).catch(() => null);
    tools?.end();
    return tools?.without ?? [];
  }

  cancel(id: number, byOwner = false): SpecialistRun {
    this.getRun(id);
    this.finish(id, 'cancelled', { error: byOwner ? STOPPED_BY_OWNER : 'Cancelled' });
    this.running.get(id)?.abort.abort();
    return this.getRun(id);
  }

  /** Resolves when the run ends or the time is up, whichever is first. */
  async wait(id: number, seconds: number): Promise<SpecialistRun> {
    const run = this.getRun(id);
    if (seconds <= 0 || (run.status !== 'queued' && run.status !== 'running')) return run;
    await new Promise<void>((resolve) => {
      const set = this.waiters.get(id) ?? new Set();
      this.waiters.set(id, set);
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        resolve();
      };
      const timer = setTimeout(done, seconds * 1000);
      set.add(done);
    });
    return this.getRun(id);
  }

  private row(id: number): RunRow | undefined {
    return this.db.prepare('SELECT * FROM specialist_runs WHERE id = ?').get(id) as
      RunRow | undefined;
  }

  /** Ends a run that is still open. Anything after the first ending is ignored. */
  private finish(
    id: number,
    status: SpecialistRunStatus,
    fields: {
      error?: string;
      answer?: string;
      files?: string[];
      attempts?: SpecialistAttempt[];
    } = {},
  ): void {
    const row = this.row(id);
    if (!row || (row.status !== 'queued' && row.status !== 'running')) return;
    const at = now();
    // A cancelled or stopped run has an attempt that will not report back.
    const attempts = (fields.attempts ?? (JSON.parse(row.attempts) as SpecialistAttempt[])).map(
      (a) =>
        a.outcome === 'running'
          ? {
              ...a,
              outcome: status === 'cancelled' ? ('cancelled' as const) : ('failed' as const),
              endedAt: at,
              reason: fields.error ?? null,
            }
          : a,
    );
    this.db
      .prepare(
        `UPDATE specialist_runs SET status = ?, error = ?, answer = ?, files = ?, attempts = ?,
           ended_at = ? WHERE id = ?`,
      )
      .run(
        status,
        fields.error ?? null,
        fields.answer === undefined ? null : capText(fields.answer),
        JSON.stringify(fields.files ?? JSON.parse(row.files)),
        JSON.stringify(attempts),
        at,
        id,
      );
    for (const wake of [...(this.waiters.get(id) ?? [])]) wake();
    this.waiters.delete(id);
    try {
      this.options.onFinished?.(this.getRun(id));
    } catch (e) {
      console.error('[specialists]', e);
    }
  }

  private pump(): void {
    if (this.closed || this.ending) return;
    const queued = this.db
      .prepare(`SELECT * FROM specialist_runs WHERE status = 'queued' ORDER BY id`)
      .all() as unknown as RunRow[];
    for (const row of queued) {
      if (this.running.size >= MAX_RUNS) return;
      const inProject = [...this.running.values()].filter((r) => r.projectId === row.project_id);
      // A full project must not hold back the others.
      if (inProject.length >= MAX_RUNS_PER_PROJECT) continue;
      const changed = this.db
        .prepare(
          `UPDATE specialist_runs SET status = 'running', started_at = ?
             WHERE id = ? AND status = 'queued'`,
        )
        .run(now(), row.id).changes;
      if (!changed) continue;
      const abort = new AbortController();
      const slot = { projectId: row.project_id, abort, done: Promise.resolve() };
      this.running.set(row.id, slot);
      slot.done = this.execute(row, abort.signal)
        .catch((e: unknown) => {
          console.error('[specialists]', e);
          if (!this.closed) this.finish(row.id, 'failed', { error: (e as Error).message });
        })
        .finally(() => {
          this.running.delete(row.id);
          this.using.delete(row.id);
          this.pump();
        });
    }
  }

  /** A target that names no login stands for each of them. */
  private loginsOf(target: SpecialistTarget): SpecialistTarget[] {
    if (target.accountId === OWN) return [{ ...target, accountId: null }];
    if (target.accountId !== null || !this.options.logins) return [target];
    return this.options
      .logins(target.providerId, target.model, target.reasoningEffort)
      .map((accountId) => ({ ...target, accountId }));
  }

  /** Held only when every login it may use is; then until the first one is back. */
  private holdOf(target: SpecialistTarget): SpecialistHold | null {
    let first: SpecialistHold | null = null;
    for (const one of this.loginsOf(target)) {
      const hold = this.holdOn(one);
      if (!hold) return null;
      if (!first || (hold.until && (!first.until || hold.until < first.until))) first = hold;
    }
    return first;
  }
  /**
   * What to run on now: the first model of the order with room, on a login no other run is using
   * if there is one. A model with little left is passed over while another is ready.
   */
  private choose(definition: Specialist, tried: ReadonlySet<string> = new Set()) {
    const ready = this.order(definition).flatMap((wanted) =>
      this.loginsOf(wanted)
        .filter((target) => !tried.has(targetKey(target)) && !this.holdOn(target))
        .map((target) => ({ wanted, target })),
    );
    // Runs asked for before this setting existed have no value.
    const percent = definition.switchAtPercent ?? null;
    const roomy =
      percent === null ? ready : ready.filter(({ target }) => !this.options.low?.(target, percent));
    const from = roomy.length ? roomy : ready;
    const busy = new Set(this.using.values());
    return (
      from.find((c) => c.wanted === from[0]!.wanted && !busy.has(loginKey(c.target))) ??
      from[0] ??
      null
    );
  }

  private holdOn(target: SpecialistTarget): SpecialistHold | null {
    const held = this.options.held(target);
    return typeof held === 'string' ? { reason: held, until: null } : held;
  }

  private allHeld(targets: SpecialistTarget[]): string {
    const holds = targets.map((t) => this.holdOf(t)).filter((h) => h !== null);
    const back = holds
      .map((h) => h.until)
      .filter((u) => u !== null)
      .sort()[0];
    return (
      `Every target is held (${holds[0]?.reason ?? 'no target is ready'}).` +
      (back ? ` The first one is expected back at ${back}.` : '')
    );
  }

  /** The order targets are tried in. */
  private order(definition: Specialist): SpecialistTarget[] {
    if (definition.rotation !== 'spread') return definition.targets;
    const used = new Map<string, string>();
    const rows = this.db
      .prepare('SELECT attempts FROM specialist_runs ORDER BY id DESC LIMIT 200')
      .all() as unknown as { attempts: string }[];
    for (const row of rows)
      for (const a of JSON.parse(row.attempts) as SpecialistAttempt[]) {
        // It may have run for a target that names no login.
        for (const key of [
          targetKey(a.target),
          targetKey({ ...a.target, accountId: null }),
          ...(a.target.accountId === null ? [targetKey({ ...a.target, accountId: OWN })] : []),
        ])
          if (a.startedAt > (used.get(key) ?? '')) used.set(key, a.startedAt);
      }
    // Stable sort: targets never used keep the list's order.
    return [...definition.targets].sort((a, b) =>
      (used.get(targetKey(a)) ?? '').localeCompare(used.get(targetKey(b)) ?? ''),
    );
  }

  /** Of what changed in the folder, without what only another run at the same time speaks of. */
  private ownOf(
    row: RunRow,
    since: string,
    changed: string[],
    result: { files: string[]; answer: string },
  ): string[] {
    const others = this.db
      .prepare(
        `SELECT task, answer FROM specialist_runs WHERE project_id = ? AND id != ?
           AND started_at IS NOT NULL AND (ended_at IS NULL OR ended_at >= ?)`,
      )
      .all(row.project_id, row.id, since) as { task: string; answer: string | null }[];
    const theirs = others.map((o) => `${o.task}\n${o.answer ?? ''}`);
    const mine = [row.task, result.answer, ...result.files].join('\n');
    return changed.filter((file) => names(mine, file) || !theirs.some((t) => names(t, file)));
  }

  private async execute(row: RunRow, signal: AbortSignal): Promise<void> {
    const definition = JSON.parse(row.definition) as Specialist;
    const choose = () => this.choose(definition, tried);
    const cwd = this.options.projectPath(row.project_id);
    if (!cwd) return this.finish(row.id, 'failed', { error: 'Project not found' });
    const logPath = path.join(this.options.dataDir, 'specialists', `run-${row.id}.log`);
    const attempts: SpecialistAttempt[] = [];
    const files = new Set<string>();
    const save = () =>
      this.db
        .prepare('UPDATE specialist_runs SET attempts = ?, files = ? WHERE id = ?')
        .run(JSON.stringify(attempts), JSON.stringify([...files].slice(0, 500)), row.id);

    const tried = new Set<string>();
    let cutOff: CutOff | null = null;
    if (this.options.prepareModels) await this.options.prepareModels(definition.targets);
    if (signal.aborted || this.closed) return;
    for (let next = choose(); next; next = choose()) {
      const { target } = next;
      if (signal.aborted || this.closed) return;
      tried.add(targetKey(target));
      this.using.set(row.id, loginKey(target));
      const before = await snapshotTree(cwd);
      if (signal.aborted || this.closed) return;
      const attempt: SpecialistAttempt = {
        target,
        startedAt: now(),
        endedAt: null,
        outcome: 'running',
        reason: null,
      };
      attempts.push(attempt);
      save();
      let accountEnv: Record<string, string> = {};
      let dropEnv: string[] = [];
      let accountHome: string | undefined;
      try {
        if (target.accountId) {
          accountEnv = this.options.accountEnv(target.accountId);
          accountHome = this.options.accountHome?.(target.accountId);
          dropEnv = this.options.accountOverrides?.(target.accountId) ?? [];
        }
      } catch (e) {
        // Signed out or removed: the same as a refused sign-in.
        attempt.endedAt = now();
        attempt.outcome = 'failed';
        attempt.reason = (e as Error).message;
        save();
        this.options.hold(target, 'auth_refused');
        continue;
      }
      const provEnv = this.options.providerEnv
        ? await this.options.providerEnv(target.providerId)
        : {};
      // Read only is plan mode there, which would swap a short name for a bigger model.
      const full =
        (definition.access === 'read' &&
          target.model &&
          (await this.options.fullModel?.(target.providerId, target.model, target.accountId))) ||
        target.model;
      const tools = await this.toolsOf(row);
      if (signal.aborted || this.closed) return tools?.end();
      const result = await runAttempt({
        tools,
        target: { ...target, model: full },
        access: definition.access,
        prompt: buildPrompt(definition, row.task, cutOff, toolWords(tools)),
        cwd,
        inGit: before !== null,
        accountEnv: { ...accountEnv, ...provEnv },
        accountHome,
        dropEnv,
        withKey: (env) =>
          (target.accountId && this.options.withKey?.(target.accountId, env)) ||
          Promise.resolve(env),
        logPath,
        timeoutMs: definition.timeoutMinutes * 60_000,
        signal,
        spawn: this.options.spawn,
        started: (pid) =>
          !this.closed &&
          void this.db
            .prepare('UPDATE specialist_runs SET pid = ?, pid_at = ? WHERE id = ?')
            .run(pid, now(), row.id),
      }).finally(() => tools?.end());
      if (!this.closed && result.outcome !== 'unstarted' && (result.tokens || result.toolRan))
        noteTurn(this.db, {
          at: now(),
          projectId: row.project_id,
          kind: 'subagent',
          who: definition.name,
          providerId: target.providerId,
          model: target.model,
          accountId: Number(target.accountId) || null,
          tokens: result.tokens,
        });
      // Cancelled or shut down: the run is already ended, and the database may be closing.
      if (signal.aborted || this.closed) return;

      for (const file of result.files) {
        const rel = path.relative(cwd, path.resolve(cwd, file));
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel))
          files.add(rel.replaceAll('\\', '/'));
      }
      let changed = false;
      if (definition.access === 'edit' && result.outcome !== 'unstarted') {
        if (before) {
          const diff = await diffSince(cwd, before);
          if (signal.aborted || this.closed) return;
          // Others edit the same tree. Without a tool, the changes are not this attempt's.
          if (result.toolRan) {
            const own = this.ownOf(row, attempt.startedAt, diff?.files ?? [], result);
            for (const file of own) files.add(file);
            changed = !diff || own.length > 0 || diff.commits > 0;
          }
        } else changed = result.toolRan;
        if (changed) cutOff = { files: before ? [...files] : null, words: result.answer };
      }
      attempt.endedAt = now();
      attempt.outcome = result.outcome === 'unstarted' ? 'failed' : result.outcome;
      attempt.reason = result.reason;
      save();
      const end = { attempts, files: [...files].slice(0, 500) };

      if (result.outcome === 'completed')
        return this.finish(row.id, 'completed', { ...end, answer: result.answer });
      if (result.outcome === 'unstarted') continue;
      if (result.outcome === 'timed_out')
        return this.finish(row.id, 'failed', {
          ...end,
          error: `Timed out after ${definition.timeoutMinutes} minutes`,
        });
      const kind = classifyFailoverError(result.errorText);
      if (!kind) return this.finish(row.id, 'failed', { ...end, error: result.reason ?? 'Failed' });
      this.options.hold(target, kind, resetTime(result.errorText));
      // The next one carries on from what is there (docs/TEAM.md).
    }
    const last = attempts.at(-1);
    this.finish(row.id, 'failed', {
      attempts,
      files: [...files].slice(0, 500),
      error: last
        ? `No target could finish the task. Last (${describeTarget(last.target)}): ${last.reason}`
        : this.allHeld(definition.targets),
    });
  }
}
