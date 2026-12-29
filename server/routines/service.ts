import { createHash } from 'node:crypto';
import { OTHER_WAY } from '../../shared/routines.js';
import type {
  Routine,
  RoutineInput,
  RoutineRun,
  RoutineRunStatus,
  Schedule,
} from '../../shared/routines.js';
import { isOver, type ModelTarget } from '../../shared/team.js';
import type { Db } from '../db.js';
import { getProjectRow } from '../store.js';
import { BODY_CHARS, TeamError, type TeamService } from '../team/service.js';
import { NO_LEAD } from '../team/rooms.js';
import type { AgentRow, MessageRow, ThreadRow } from '../team/store.js';
import {
  formatCheckOutput,
  listProjectScripts,
  runCheckScript,
  validateCheckScript,
  type CheckRunner,
} from './check.js';
import { nextTime, replanned } from './schedule.js';

/*
 * Routines start work by the clock (docs/TEAM.md), or when their address is called (hooks.ts). A run is a message to the bot like any other, in a
 * thread of the routine's own, so the queue, backups, limits, Stop and approvals are the team's. The run
 * is recorded in the same transaction that moves the schedule on, so a crash can lose neither and a
 * restart starts nothing twice.
 */

const TICK_MS = 10_000;
/** Later than this, the app was off or asleep. */
export const LATE_MS = 10 * 60_000;
/** A missed run is not made up for this shortly before the next one. */
const NEXT_IS_NEAR_MS = 60 * 60_000;
/** For each bot, and for each channel. */
const MAX_EACH = 20;
/** Runs in a row the provider has to fail before the owner is told in the bot's own chat. */
const TELL_AFTER = 3;
const SHOWN_RUNS = 10;
const KEPT_RUNS = 200;

interface RoutineRow {
  id: number;
  project_id: number;
  agent_id: number | null;
  room_id: number | null;
  thread_id: number | null;
  title: string;
  task: string;
  schedule_json: string;
  active: number;
  next_at: string | null;
  made_by_bot: number;
  failures: number;
  ends_at: string | null;
  ended: 'done' | 'time' | null;
  catch_up: number;
  target_json: string | null;
  check_script: string | null;
  steps_json: string | null;
  step_agents_json: string | null;
  review_steps: number;
  continue_on: string | null;
  fallback_task: string | null;
  fallback_agent: number | null;
  join_step: number | null;
}
interface RunRow {
  remaining_json: string | null;
  remaining_agents_json: string | null;
  review_steps: number;
  continue_on: string | null;
  fallback_task: string | null;
  fallback_agent: number | null;
  join_step: number | null;
  path_json: string | null;
  plan_hash: string | null;
  id: number;
  routine_id: number;
  message_id: number | null;
  by_hand: number;
  status: RoutineRunStatus;
  note: string | null;
  started_at: string;
  ended_at: string | null;
  due_at: string | null;
}

/** What the steps of a routine are, to know later whether they are still those. Null for a single task. */
const planOf = (row: RoutineRow): string | null =>
  row.steps_json &&
  createHash('sha256')
    .update(
      JSON.stringify([
        row.task,
        row.steps_json,
        row.agent_id,
        row.step_agents_json,
        row.continue_on,
        row.fallback_task,
        ...(row.join_step ? ['join', row.join_step] : []),
        ...(row.fallback_agent ? [row.fallback_agent] : []),
      ]),
    )
    .digest('hex');
const pathOf = (run: RunRow): number[] | null =>
  run.path_json ? (JSON.parse(run.path_json) as number[]) : null;

/** A single run needs no end. */
const endOf = (schedule: Schedule, ends: string | null | undefined): string | null =>
  schedule.kind === 'once' ? null : (ends ?? null);

/** A routine called by its address gets its data from the caller, not a check script. */
const checkOf = (schedule: Schedule, script: string | null | undefined): string | null =>
  schedule.kind === 'web' ? null : (script ?? null);

const clockWords = (ms: number): string =>
  new Date(ms).toLocaleString('en', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
const lateWords = (due: number, now: number): string =>
  `This run is late. It was due ${clockWords(due)}, when ProjectBot was not running, and it is ${clockWords(now)} now. Do what still makes sense, and say if something does not.`;

export class RoutineService {
  private timer: NodeJS.Timeout | undefined;
  private checking = new Map<number, { abort: AbortController; done: Promise<void> }>();
  /** After the runs that ended are noted. */
  onTick: () => void = () => undefined;
  /** What waits for this routine must not start it any more. */
  onHalt: (id: number) => void = () => undefined;

  constructor(
    private readonly db: Db,
    private readonly team: TeamService,
    private readonly clock: () => number = Date.now,
    private readonly runCheck: CheckRunner = runCheckScript,
  ) {
    team.onRerun = (messageId) => {
      const run = this.runs('WHERE message_id = ?', messageId)[0];
      if (!run) return () => undefined;
      const open = this.openRun(run.routine_id);
      if (open && open.id !== run.id)
        throw new TeamError(409, 'This routine is running again already');
      return (again) =>
        void this.db
          .prepare(
            `UPDATE routine_runs SET message_id = ?, status = 'running', note = NULL, ended_at = NULL
             WHERE id = ?`,
          )
          .run(again, run.id);
    };
  }

  start(): void {
    this.timer ??= setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
  }
  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const c of this.checking.values()) c.abort.abort();
    this.checking.clear();
  }

  async waitForChecks(): Promise<void> {
    await Promise.allSettled([...this.checking.values()].map((c) => c.done));
  }

  async scripts(projectId: number): Promise<string[]> {
    const project = getProjectRow(this.db, projectId);
    if (!project) throw new TeamError(404, 'Project not found');
    return listProjectScripts(project.path);
  }

  // ---- For the owner ----------------------------------------------------------------------------

  list(projectId: number): Routine[] {
    return this.rows('WHERE project_id = ? ORDER BY id', projectId).map((r) => this.view(r));
  }

  get(id: number): Routine {
    return this.view(this.row(id));
  }

  create(input: RoutineInput, madeByBot = false): Routine {
    const who = this.whoDoes(input);
    if (
      (input.steps?.length || input.stepAgents?.length) &&
      (madeByBot || who.room !== null || input.schedule.kind === 'web')
    )
      throw new TeamError(400, 'Choose one bot and a time for a sequence of steps.');
    const ends = endOf(input.schedule, input.endsAt);
    const check = madeByBot
      ? null
      : this.validateScript(who.project, checkOf(input.schedule, input.checkScript));
    if (this.rows('WHERE agent_id IS ? AND room_id IS ?', who.agent, who.room).length >= MAX_EACH)
      throw new TeamError(409, `${who.name} already has ${MAX_EACH} routines`);
    const stepAgents = this.normalizeStepAgents(
      who.project,
      input.steps ?? [],
      input.stepAgents,
      who.agent,
    );
    const continueOn = input.steps?.length ? input.continueOn?.trim() || null : null;
    const fallbackTask = !madeByBot && continueOn ? input.fallbackTask?.trim() || null : null;
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO routines
           (project_id, agent_id, room_id, title, task, schedule_json, active, next_at, made_by_bot, created_at, ends_at, catch_up, target_json, check_script, steps_json, step_agents_json, review_steps, continue_on, fallback_task, fallback_agent, join_step)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        who.project,
        who.agent,
        who.room,
        input.title,
        input.task,
        JSON.stringify(input.schedule),
        input.active ? 1 : 0,
        this.first(input.schedule, input.active, ends),
        madeByBot ? 1 : 0,
        this.at(),
        ends,
        input.catchUp === false ? 0 : 1,
        input.model ? JSON.stringify(input.model) : null,
        check,
        input.steps?.length ? JSON.stringify(input.steps) : null,
        stepAgents ? JSON.stringify(stepAgents) : null,
        input.steps?.length && input.reviewSteps ? 1 : 0,
        continueOn,
        fallbackTask,
        fallbackTask ? this.stepAgent(who.project, input.fallbackAgent, who.agent) : null,
        fallbackTask
          ? this.joinPosition(
              input.joinStep ?? (input.joinFinal ? input.steps!.length : null),
              input.steps!.length,
            )
          : null,
      );
    return this.view(this.row(Number(lastInsertRowid)));
  }

  update(id: number, patch: Partial<RoutineInput>): Routine {
    const row = this.row(id);
    const previous = row.steps_json ? (JSON.parse(row.steps_json) as string[]) : [];
    const steps = patch.steps ?? previous;
    const savedJoin = row.join_step === previous.length ? steps.length : row.join_step;
    const join =
      patch.joinStep != null
        ? this.joinPosition(patch.joinStep, steps.length)
        : patch.joinFinal
          ? steps.length
          : patch.joinFinal === false || patch.joinStep === null
            ? null
            : savedJoin && savedJoin <= steps.length
              ? savedJoin
              : null;
    const schedule = patch.schedule ?? (JSON.parse(row.schedule_json) as Schedule);
    const nextRoom = patch.roomId === undefined ? row.room_id : patch.roomId;
    const nextAgent = patch.agentId === undefined ? row.agent_id : patch.agentId;
    if (steps.length && (schedule.kind === 'web' || nextRoom !== null))
      throw new TeamError(400, 'Choose one bot and a time for a sequence of steps.');
    const fallbackAgent =
      patch.fallbackAgent === undefined
        ? row.fallback_agent
        : this.stepAgent(row.project_id, patch.fallbackAgent, nextAgent);
    if (patch.agentId !== undefined || patch.roomId !== undefined) {
      const who = this.whoDoes({ agentId: patch.agentId ?? null, roomId: patch.roomId ?? null });
      if (who.agent !== row.agent_id || who.room !== row.room_id) {
        if (who.project !== row.project_id) throw new TeamError(404, 'Not in this project');
        if (this.openRun(id))
          throw new TeamError(409, 'It is running now. Wait for it, or stop it.');
        // The thread stays with the bot that wrote it.
        this.patch(id, { agent_id: who.agent, room_id: who.room, thread_id: null });
      }
    }
    const existingAgents = row.step_agents_json
      ? (JSON.parse(row.step_agents_json) as (number | null)[])
      : undefined;
    const stepAgents = this.normalizeStepAgents(
      row.project_id,
      steps,
      patch.stepAgents !== undefined ? patch.stepAgents : existingAgents,
      nextAgent,
    );
    const active = patch.active ?? row.active === 1;
    const ends = endOf(schedule, patch.endsAt === undefined ? row.ends_at : patch.endsAt);
    const rawCheck = patch.checkScript === undefined ? row.check_script : patch.checkScript;
    const nextCheck = checkOf(schedule, rawCheck);
    const check_script =
      nextCheck !== null && (patch.checkScript !== undefined || nextCheck !== row.check_script)
        ? this.validateScript(row.project_id, nextCheck)
        : nextCheck;
    const replanned =
      patch.schedule !== undefined || active !== (row.active === 1) || ends !== row.ends_at;
    const continue_on = steps.length ? (patch.continueOn ?? row.continue_on)?.trim() || null : null;
    const fallback_task = continue_on
      ? (patch.fallbackTask ?? row.fallback_task)?.trim() || null
      : null;
    this.patch(id, {
      title: patch.title ?? row.title,
      task: patch.task ?? row.task,
      continue_on,
      fallback_task,
      join_step: fallback_task ? join : null,
      fallback_agent: fallback_task && fallbackAgent !== nextAgent ? fallbackAgent : null,
      review_steps: steps.length && (patch.reviewSteps ?? row.review_steps) ? 1 : 0,
      steps_json: steps.length ? JSON.stringify(steps) : null,
      step_agents_json: stepAgents ? JSON.stringify(stepAgents) : null,
      schedule_json: JSON.stringify(schedule),
      active: active ? 1 : 0,
      ends_at: ends,
      catch_up: (patch.catchUp ?? row.catch_up === 1) ? 1 : 0,
      check_script,
      ...(active ? { ended: null } : {}),
      ...(replanned ? { next_at: this.first(schedule, active, ends), failures: 0 } : {}),
    });
    if (patch.model !== undefined) {
      const target_json = patch.model && JSON.stringify(patch.model);
      const { thread_id } = this.row(id);
      if (target_json !== row.target_json) {
        this.patch(id, { target_json });
        if (thread_id) this.team.chooseModel(thread_id, patch.model);
      }
    }
    if (patch.active === false)
      this.db
        .prepare(
          "UPDATE routine_runs SET remaining_json = NULL, remaining_agents_json = NULL, fallback_task = NULL WHERE routine_id = ? AND status = 'running'",
        )
        .run(id);
    if (!active || schedule.kind !== 'web') this.onHalt(id);
    return this.view(this.row(id));
  }

  private stepAgent(projectId: number, id: number | null | undefined, primary: number | null) {
    if (id == null || id === primary) return null;
    if (this.team.store.agent(id)?.project_id !== projectId)
      throw new TeamError(400, 'Choose bots from this project for the steps.');
    return id;
  }

  private normalizeStepAgents(
    projectId: number,
    steps: string[],
    raw: (number | null)[] | undefined,
    primaryAgentId: number | null,
  ): (number | null)[] | null {
    if (!steps.length || !raw?.length) return null;
    const out = steps.map((_, i) => this.stepAgent(projectId, raw[i], primaryAgentId));
    return out.some((id) => id !== null) ? out : null;
  }

  private validateScript(projectId: number, raw: string | null): string | null {
    if (!raw) return null;
    const project = getProjectRow(this.db, projectId);
    if (!project) throw new TeamError(404, 'Project not found');
    return validateCheckScript(project.path, raw);
  }

  private whoDoes({ agentId, roomId }: Pick<RoutineInput, 'agentId' | 'roomId'>) {
    if ((agentId === null) === (roomId === null))
      throw new TeamError(400, 'Choose a bot or a channel');
    const found = roomId === null ? this.team.store.agent(agentId!) : this.team.store.room(roomId);
    if (!found) throw new TeamError(404, roomId === null ? 'Bot not found' : 'Channel not found');
    return { name: found.name, project: found.project_id, agent: agentId, room: roomId };
  }

  /** Its past runs stay readable in their thread. */
  remove(id: number): void {
    const open = this.openRun(this.row(id).id);
    if (open) throw new TeamError(409, 'It is running now. Wait for it, or stop it.');
    this.db.prepare('DELETE FROM routines WHERE id = ?').run(id);
  }

  runNow(id: number): Routine {
    const row = this.row(id);
    if (this.openRun(id)) throw new TeamError(409, 'It is running already');
    if (this.leaderless(row)) throw new TeamError(409, NO_LEAD);
    this.begin(row, true);
    return this.view(this.row(id));
  }

  /** A run for something that arrived, unless one is going or it is paused. `noted` is part of the same
   *  transaction, so what arrived is neither lost nor worked on twice. */
  runFor(id: number, received: (room: number) => string, noted: () => void): void {
    const row = this.row(id);
    const { kind } = JSON.parse(row.schedule_json) as Schedule;
    if (!row.active || kind !== 'web' || this.isPast(row) || this.openRun(id)) return;
    this.begin(row, true, received(BODY_CHARS - row.task.length - 2), noted);
  }

  // ---- For bots. Who calls comes from the session, as with messages. ------------------------------

  /** The bot, once it is sure that the owner is behind this and not another bot or the clock. */
  private asked(sessionId: number, ownRoutine?: number) {
    const { agent, thread } = this.team.callerThread(sessionId);
    const work = this.team.workOf(thread.id);
    const own = work?.routine === 1 && this.runOf(work)?.routine_id === ownRoutine;
    if (work && work.from_name !== null && !own)
      throw new TeamError(
        409,
        'Only the owner decides about routines. Say in your answer what you suggest.',
      );
    return { agent, thread, own };
  }
  /** In a channel its routines, elsewhere the bot's own. */
  private mine(id: number, { agent, thread }: { agent: AgentRow; thread: ThreadRow }): void {
    const row = this.row(id);
    if (thread.room_id ? row.room_id !== thread.room_id : row.agent_id !== agent.id)
      throw new TeamError(404, 'That is not your routine');
  }

  ofBot(sessionId: number) {
    const { agent, thread } = this.team.callerThread(sessionId);
    const where = thread.room_id ? 'room_id' : 'agent_id';
    return this.rows(`WHERE ${where} = ? ORDER BY id`, thread.room_id ?? agent.id).map((r) => {
      const { id, title, task, schedule, active, nextAt, endsAt, ended, catchUp, runs } =
        this.view(r);
      const lastRuns = runs.slice(0, 3);
      const rest = { until: endsAt, catch_up: catchUp, ended, lastRuns };
      return { id, title, task, schedule, active, nextAt, ...rest };
    });
  }
  createAsBot(
    sessionId: number,
    input: Omit<RoutineInput, 'agentId' | 'roomId' | 'active' | 'checkScript'>,
  ) {
    if ('checkScript' in input)
      throw new TeamError(409, 'Only the owner can choose a check script.');
    if (
      'joinFinal' in input ||
      'joinStep' in input ||
      'fallbackAgent' in input ||
      'fallbackTask' in input ||
      'stepAgents' in input
    )
      throw new TeamError(409, 'Only the owner can change the steps.');
    const { agent, thread } = this.asked(sessionId);
    const who = thread.room_id
      ? { agentId: null, roomId: thread.room_id }
      : { agentId: agent.id, roomId: null };
    const r = this.create({ ...input, ...who, active: true }, true);
    const note = 'Tell the owner when it runs, what it does and when it ends.';
    return { id: r.id, nextAt: r.nextAt, until: r.endsAt, note };
  }
  updateAsBot(
    sessionId: number,
    id: number,
    patch: Partial<Omit<RoutineInput, 'agentId' | 'roomId' | 'checkScript'>>,
  ) {
    if ('checkScript' in patch)
      throw new TeamError(409, 'Only the owner can change a check script.');
    if (
      'steps' in patch ||
      'stepAgents' in patch ||
      'reviewSteps' in patch ||
      'continueOn' in patch ||
      'joinFinal' in patch ||
      'joinStep' in patch ||
      'fallbackAgent' in patch ||
      'fallbackTask' in patch
    )
      throw new TeamError(409, 'Only the owner can change the steps.');
    const asked = this.asked(sessionId, id);
    this.mine(id, asked);
    // In its own run it may end itself, e.g. once the reply it looked for has come. Nothing more.
    if (asked.own && (Object.keys(patch).length !== 1 || patch.active !== false))
      throw new TeamError(409, 'During its run a routine can only be paused (active: false).');
    const r = this.update(id, patch);
    if (asked.own) this.patch(id, { ended: 'done' });
    return { id, active: r.active, nextAt: r.nextAt, until: r.endsAt };
  }
  removeAsBot(sessionId: number, id: number) {
    this.mine(id, this.asked(sessionId));
    this.remove(id);
    return { deleted: true };
  }

  /**
   * In its own run: what it was for is done, so it does not run again. The owner always hears of it.
   * Bots took "finished" for "this run is done" and switched weekly routines off, so they have to
   * show the words of the task that give it an end.
   */
  finish(sessionId: number, untilWords: string) {
    const { thread } = this.team.callerThread(sessionId);
    const work = this.team.workOf(thread.id);
    const run = work?.routine ? this.runOf(work) : undefined;
    if (!run)
      throw new TeamError(409, 'This is not a run of a routine. Write your answer as usual.');
    if (run.remaining_json)
      throw new TeamError(
        409,
        'More steps of this run follow, and start by themselves. Write your answer as usual.',
      );
    const row = this.row(run.routine_id);
    const steps = row.steps_json ? (JSON.parse(row.steps_json) as string[]) : [];
    const plain = (text: string) =>
      text
        .toLowerCase()
        .replace(/[\s"'“”‘’.]+/g, ' ')
        .trim();
    const words = plain(untilWords);
    if (!words || ![row.task, ...steps].some((task) => plain(task).includes(words)))
      throw new TeamError(
        409,
        'The task does not say that, so the routine stays on and runs again by itself. Write your answer as usual.',
      );
    this.update(run.routine_id, { active: false });
    this.patch(run.routine_id, { ended: 'done' });
    this.team.store.patchMessage(work!.id, { quiet: 0 });
    return {
      noted: true,
      note: 'It does not run again. Tell the owner in your answer how it ended.',
    };
  }

  /** How this run went, in the bot's own word: nothing new, or not done and why. */
  report(sessionId: number, failure: string | null) {
    const { thread } = this.team.callerThread(sessionId);
    const work = this.team.workOf(thread.id);
    if (!work?.routine)
      throw new TeamError(409, 'This is not a run of a routine. Write your answer as usual.');
    // A failure stands, whatever is said after it.
    if (failure !== null) this.team.store.patchMessage(work.id, { failure, quiet: 0 });
    else if (!work.failure && !this.isDone(work))
      this.team.store.patchMessage(work.id, { quiet: 1 });
    return { noted: true, note: 'End your turn now.' };
  }

  private isDone(work: MessageRow): boolean {
    const run = this.runOf(work);
    return !!run && this.row(run.routine_id).ended === 'done';
  }

  // ---- The clock ----------------------------------------------------------------------------------

  tick(): void {
    for (const run of this.runs(`WHERE status = 'running'`)) this.guard(() => this.settle(run));
    this.guard(() => this.holdToClock());
    const due = this.rows(
      'WHERE active = 1 AND next_at <= ? AND (ends_at IS NULL OR next_at <= ends_at) ORDER BY next_at',
      this.at(),
    );
    for (const row of due) this.guard(() => this.due(row));
    // As soon as no run fits before the end, but not under a run that is still going.
    const over = this.rows('WHERE active = 1 AND (ends_at <= ? OR next_at > ends_at)', this.at());
    for (const row of over) if (!this.openRun(row.id)) this.guard(() => this.end(row));
    this.guard(() => this.onTick());
  }

  /** When the next runs were last held against the clock. */
  private heldAt = -Infinity;
  private holdToClock(): void {
    const now = this.clock();
    if (Math.abs(now - this.heldAt) < 60_000) return;
    this.heldAt = now;
    for (const row of this.rows('WHERE active = 1 AND next_at > ?', this.at())) {
      const planned = Date.parse(row.next_at!);
      const next = replanned(JSON.parse(row.schedule_json) as Schedule, now, planned);
      if (next !== planned) this.patch(row.id, { next_at: new Date(next).toISOString() });
    }
  }

  private guard(step: () => void): void {
    try {
      step();
    } catch (e) {
      console.error('[routines]', (e as Error).message);
    }
  }

  private end(row: RoutineRow): void {
    this.transaction(() => {
      this.patch(row.id, { active: 0, next_at: null, ended: 'time' });
      this.tell(
        row,
        `The routine "${row.title}" has reached its end and does not run again. You can let it go on under Routines.`,
      );
    });
    this.onHalt(row.id);
  }
  /** In the chat of its bot, or of the channel's lead. */
  private tell(row: RoutineRow, text: string): void {
    const bot = row.agent_id ?? (row.room_id && this.team.rooms.leadThread(row.room_id)?.agent_id);
    if (bot) this.team.tell(bot, text);
  }

  private due(row: RoutineRow): void {
    const dueAt = Date.parse(row.next_at!);
    const late = this.clock() - dueAt > LATE_MS;
    if (late && !this.isWorthIt(row))
      return this.pass(row, dueAt, 'missed', 'ProjectBot was not running');
    if (this.openRun(row.id))
      return this.pass(row, dueAt, 'skipped', 'The run before it was still going');
    this.begin(row, false, late ? lateWords(dueAt, this.clock()) : undefined);
  }

  /** Whether to make up for a run that was missed. */
  private isWorthIt(row: RoutineRow): boolean {
    const schedule = JSON.parse(row.schedule_json) as Schedule;
    // An interval goes on by itself.
    if (!row.catch_up || schedule.kind === 'every' || this.isPast(row)) return false;
    const next = nextTime(schedule, this.clock(), Date.parse(row.next_at!));
    return next === null || next - this.clock() > NEXT_IS_NEAR_MS;
  }

  /** Notes a run that does not happen, and moves on. */
  private pass(row: RoutineRow, dueAt: number, status: 'missed' | 'skipped', note: string): void {
    this.transaction(() => {
      const at = new Date(dueAt).toISOString();
      this.insertRun(row.id, { status, note, started_at: at, ended_at: at });
      this.advance(row);
      // It does not come again, so nothing else would say it.
      if (status === 'missed' && (JSON.parse(row.schedule_json) as Schedule).kind === 'once')
        this.tell(
          row,
          `The routine "${row.title}" did not run: it was due ${clockWords(dueAt)}, when ProjectBot was not running. You can start it under Routines with Run now.`,
        );
    });
  }

  /** `keep`: the clock did not start it, so the schedule stays where it is. `more` goes below the task:
   *  what was received, or that it is late. */
  private begin(row: RoutineRow, keep: boolean, more?: string, noted?: () => void): void {
    if (row.check_script && !noted) {
      let runId: number | null = null;
      this.transaction(() => {
        if (this.leaderless(row)) {
          const at = this.at();
          this.insertRun(row.id, { status: 'failed', note: NO_LEAD, started_at: at, ended_at: at });
          if (!keep) this.advance(row);
          return;
        }
        runId = this.insertRun(row.id, {
          status: 'running',
          remaining_json: row.steps_json,
          remaining_agents_json: row.step_agents_json,
          review_steps: row.review_steps,
          continue_on: row.continue_on,
          fallback_task: row.fallback_task,
          fallback_agent: row.fallback_agent,
          join_step: row.join_step,
          plan_hash: planOf(row),
          message_id: null,
          by_hand: keep && !more ? 1 : 0,
          started_at: this.at(),
          due_at: !keep && more ? row.next_at : null,
        });
        if (!keep) this.advance(row);
      });
      if (runId !== null) this.startCheck(row, runId, more);
      return;
    }
    this.transaction(() => {
      noted?.();
      if (this.leaderless(row)) {
        const at = this.at();
        this.insertRun(row.id, { status: 'failed', note: NO_LEAD, started_at: at, ended_at: at });
        if (!keep) this.advance(row);
        return;
      }
      const task = more ? `${row.task}\n\n${more}` : row.task;
      const m = this.team.startRoutine(
        row.room_id === null
          ? { agentId: row.agent_id!, threadId: row.thread_id }
          : { roomId: row.room_id },
        row.title,
        task,
        row.target_json,
      );
      this.insertRun(row.id, {
        status: 'running',
        remaining_json: row.steps_json,
        remaining_agents_json: row.step_agents_json,
        review_steps: row.review_steps,
        continue_on: row.continue_on,
        fallback_task: row.fallback_task,
        fallback_agent: row.fallback_agent,
        join_step: row.join_step,
        plan_hash: planOf(row),
        message_id: m.id,
        by_hand: keep && !more ? 1 : 0,
        started_at: this.at(),
        due_at: !keep && more ? row.next_at : null,
      });
      if (row.room_id === null && row.thread_id !== m.to_thread)
        this.patch(row.id, { thread_id: m.to_thread });
      if (!keep) this.advance(row);
    });
    this.team.wake();
  }

  private startCheck(row: RoutineRow, runId: number, lateNote?: string): void {
    const abort = new AbortController();
    const done = this.runChecked(row, runId, lateNote, abort)
      .catch((e) => {
        console.error('[routines]', (e as Error).message);
      })
      .finally(() => {
        const current = this.checking.get(runId);
        if (current?.abort === abort) this.checking.delete(runId);
      });
    this.checking.set(runId, { abort, done });
  }

  private async runChecked(
    row: RoutineRow,
    runId: number,
    lateNote: string | undefined,
    abort: AbortController,
  ): Promise<void> {
    const project = getProjectRow(this.db, row.project_id);
    const result = project
      ? await this.runCheck(project.path, row.check_script!, { signal: abort.signal })
      : { outcome: 'failed' as const, reason: 'Project folder not found' };
    if (abort.signal.aborted) {
      try {
        this.db
          .prepare(
            `UPDATE routine_runs SET remaining_json = NULL, remaining_agents_json = NULL, status = 'stopped', note = 'Stopped', ended_at = ?
             WHERE id = ? AND status = 'running'`,
          )
          .run(this.at(), runId);
      } catch {
        // The database may already be closed during shutdown.
      }
      return;
    }
    const current = this.rows('WHERE id = ?', row.id)[0];
    const run = this.runs('WHERE id = ?', runId)[0];
    if (!current || !run || run.status !== 'running') return;
    if (result.outcome === 'nothing') {
      this.transaction(() => {
        this.db
          .prepare(
            `UPDATE routine_runs SET remaining_json = NULL, remaining_agents_json = NULL, status = 'quiet', note = 'Checked by script', ended_at = ?
             WHERE id = ?`,
          )
          .run(this.at(), runId);
        this.patch(current.id, { failures: 0 });
      });
      return;
    }
    if (result.outcome === 'failed') {
      const failures = current.failures + 1;
      this.transaction(() => {
        this.db
          .prepare(
            `UPDATE routine_runs SET remaining_json = NULL, remaining_agents_json = NULL, status = 'failed', note = ?, ended_at = ? WHERE id = ?`,
          )
          .run(result.reason, this.at(), runId);
        this.patch(current.id, { failures });
        if (failures === TELL_AFTER)
          this.tell(
            current,
            `The routine "${current.title}" has failed ${TELL_AFTER} times in a row: ${result.reason}. It stays on. You can pause it under Routines.`,
          );
      });
      return;
    }
    if (this.leaderless(current)) {
      this.db
        .prepare(
          `UPDATE routine_runs SET remaining_json = NULL, remaining_agents_json = NULL, status = 'failed', note = ?, ended_at = ? WHERE id = ?`,
        )
        .run(NO_LEAD, this.at(), runId);
      return;
    }
    const prefix = lateNote ? `${lateNote}\n\n` : '';
    const room = BODY_CHARS - row.task.length - 2 - prefix.length;
    const extra =
      prefix +
      formatCheckOutput(row.check_script!, result.output, result.truncated, Math.max(200, room));
    const task = `${row.task}\n\n${extra}`;
    this.transaction(() => {
      const m = this.team.startRoutine(
        current.room_id === null
          ? { agentId: current.agent_id!, threadId: current.thread_id }
          : { roomId: current.room_id },
        current.title,
        task,
        current.target_json,
      );
      this.db.prepare('UPDATE routine_runs SET message_id = ? WHERE id = ?').run(m.id, runId);
      if (current.room_id === null && current.thread_id !== m.to_thread)
        this.patch(current.id, { thread_id: m.to_thread });
    });
    this.team.wake();
  }

  /** Its channel lost its lead: nobody is there to begin. */
  private leaderless(row: RoutineRow): boolean {
    return row.room_id !== null && !this.team.rooms.leadThread(row.room_id);
  }

  private advance(row: RoutineRow): void {
    const next = nextTime(
      JSON.parse(row.schedule_json) as Schedule,
      this.clock(),
      row.next_at ? Date.parse(row.next_at) : null,
    );
    // Nothing follows a "once": it is over, and stays in the list with its run.
    this.patch(row.id, {
      next_at: next === null ? null : new Date(next).toISOString(),
      ...(next === null ? { active: 0 } : {}),
    });
  }

  private matches(run: RunRow, answer: string | null): boolean {
    if (!run.continue_on) return true;
    const text = answer?.trimEnd() ?? '';
    return (
      text.slice(Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r')) + 1).trim() ===
      run.continue_on
    );
  }

  private nextPlan(
    run: RunRow,
    answer: string | null,
  ): { steps: string[]; agents: (number | null)[] } | null {
    if (!run.remaining_json) return null;
    if (this.matches(run, answer)) {
      const steps = JSON.parse(run.remaining_json) as string[];
      const rawAgents = run.remaining_agents_json
        ? (JSON.parse(run.remaining_agents_json) as (number | null)[])
        : [];
      return { steps, agents: steps.map((_, i) => rawAgents[i] ?? null) };
    }
    if (!run.fallback_task) return null;
    const steps = [run.fallback_task],
      agents = [run.fallback_agent];
    if (run.join_step) {
      const index = run.join_step - 1;
      const saved = JSON.parse(run.remaining_json) as string[];
      const bots = run.remaining_agents_json
        ? (JSON.parse(run.remaining_agents_json) as (number | null)[])
        : [];
      for (let i = index; i < saved.length; i++) {
        steps.push(saved[i]!);
        agents.push(bots[i] ?? null);
      }
    }
    return { steps, agents };
  }

  /**
   * Whether "nothing new" ends the run here. Not under an open condition that leads on: a bot says
   * it just when the condition is not met, and the task for "otherwise" would never start.
   */
  private endsQuietly(run: RunRow, m: MessageRow): boolean {
    return !!m.quiet && !(run.continue_on && this.nextPlan(run, m.answer)?.steps.length);
  }

  /** Where a run goes next: a step by its place, or the other way. */
  private stepAfter(run: RunRow, answer: string | null, skip = 0): number {
    const last = pathOf(run)?.at(-1) ?? 0;
    if (!this.matches(run, answer))
      return skip && run.join_step ? run.join_step + skip - 1 : OTHER_WAY;
    if (last === OTHER_WAY && run.join_step) return run.join_step + skip;
    return last + 1 + skip;
  }

  private checkpoint(run: RunRow | undefined): Routine['pendingStep'] {
    if (!run?.review_steps || !run.remaining_json || !run.message_id) return;
    const m = this.team.store.message(run.message_id);
    if (m?.status !== 'completed' || m.failure || this.endsQuietly(run, m)) return;
    const plan = this.nextPlan(run, m.answer);
    if (!plan?.steps.length) return;
    const [task, ...later] = plan.steps;
    const [agentId = null, ...laterAgents] = plan.agents;
    if (task)
      return {
        run: run.id,
        ...(run.path_json ? { step: this.stepAfter(run, m.answer) } : {}),
        after: m.id,
        task,
        ...(agentId !== null ? { agentId } : {}),
        ...(later.length ? { later } : {}),
        ...(laterAgents.some((a) => a !== null) ? { laterAgents } : {}),
      };
  }

  decideStep(
    id: number,
    decision: { run: number; after: number; proceed: boolean; skip?: number },
  ): Routine {
    const run = this.openRun(id);
    const pending = this.checkpoint(run);
    if (!run || !pending || pending.run !== decision.run || pending.after !== decision.after)
      throw new TeamError(409, 'That step is no longer waiting.');
    const skip = decision.skip ?? 0;
    if (
      !Number.isInteger(skip) ||
      skip < 0 ||
      skip > (pending.later?.length ?? 0) ||
      (!decision.proceed && skip)
    )
      throw new TeamError(400, 'Choose a remaining step.');
    if (decision.proceed) this.settle(run, skip);
    else
      this.db
        .prepare(
          "UPDATE routine_runs SET status = 'stopped', remaining_json = NULL, remaining_agents_json = NULL, fallback_task = NULL, ended_at = ?, note = 'Stopped before the next step' WHERE id = ?",
        )
        .run(this.at(), run.id);
    return this.get(id);
  }

  private settle(run: RunRow, approvedSkip?: number): void {
    if (this.checking.has(run.id)) return;
    const m = run.message_id ? this.team.store.message(run.message_id) : null;
    if (m && !isOver(m.status)) return;
    const row = this.row(run.routine_id);
    // In a channel a bot may still be at work that nobody waits for.
    if (row.room_id !== null && run.message_id !== null && this.team.store.openFor(run.message_id))
      return;
    const [status, note]: [RoutineRunStatus, string | null] = !m
      ? [
          'stopped',
          run.message_id === null
            ? 'ProjectBot stopped during the check'
            : row.room_id === null
              ? 'Its conversation was deleted'
              : 'The lead was deleted',
        ]
      : m.failure
        ? ['failed', m.failure]
        : m.status === 'completed'
          ? [this.endsQuietly(run, m) ? 'quiet' : 'done', null]
          : [m.status === 'failed' ? 'failed' : 'stopped', m.reason];
    const plan = status === 'done' && m && run.remaining_json ? this.nextPlan(run, m.answer) : null;
    const unmatched = status === 'done' && m && run.remaining_json && !plan;
    if (plan && m && row.agent_id !== null) {
      if (run.review_steps && approvedSkip === undefined) return;
      const offset = approvedSkip ?? 0;
      const [task, ...rest] = plan.steps.slice(offset);
      const [nextAgentId = null, ...restAgents] = plan.agents.slice(offset);
      if (task) {
        const targetAgentId = nextAgentId ?? row.agent_id;
        const targetBot = this.team.store.agent(targetAgentId);
        if (!targetBot || targetBot.project_id !== row.project_id) {
          this.db
            .prepare(
              "UPDATE routine_runs SET status = 'failed', note = ?, ended_at = ?, remaining_json = NULL, remaining_agents_json = NULL, fallback_task = NULL WHERE id = ?",
            )
            .run('A bot in the next step was deleted', m.ended_at ?? this.at(), run.id);
          return;
        }
        const prevThread = this.team.store.thread(m.to_thread);
        const sameBot = prevThread?.agent_id === targetAgentId;
        const prompt = sameBot
          ? task
          : this.handoffPrompt(
              this.team.store.agent(prevThread?.agent_id ?? row.agent_id)?.name ?? 'Previous bot',
              m.answer ?? '',
              task,
            );
        const path = pathOf(run);
        const threadId = sameBot
          ? m.to_thread
          : targetAgentId === row.agent_id
            ? row.thread_id
            : ((
                this.db
                  .prepare(
                    'SELECT id FROM team_threads WHERE agent_id = ? AND title = ? AND archived_at IS NULL ORDER BY id DESC LIMIT 1',
                  )
                  .get(targetAgentId, row.title) as { id: number } | undefined
              )?.id ?? null);
        this.transaction(() => {
          const next = this.team.startRoutine(
            { agentId: targetAgentId, threadId },
            row.title,
            prompt,
            targetAgentId === row.agent_id ? row.target_json : null,
          );
          this.db
            .prepare(
              'UPDATE routine_runs SET message_id = ?, remaining_json = ?, remaining_agents_json = ?, path_json = ?, continue_on = NULL, fallback_task = NULL WHERE id = ?',
            )
            .run(
              next.id,
              rest.length ? JSON.stringify(rest) : null,
              rest.length && restAgents.some((a) => a !== null) ? JSON.stringify(restAgents) : null,
              path && JSON.stringify([...path, this.stepAfter(run, m.answer, offset)]),
              run.id,
            );
        });
        this.team.wake();
        return;
      }
    }
    const failures = m?.status === 'failed' ? row.failures + 1 : 0;
    this.transaction(() => {
      this.db
        .prepare(
          'UPDATE routine_runs SET status = ?, note = ?, ended_at = ?, remaining_json = NULL, remaining_agents_json = NULL, fallback_task = NULL WHERE id = ?',
        )
        .run(
          status,
          unmatched ? 'First reply did not match the condition' : note,
          m?.ended_at ?? this.at(),
          run.id,
        );
      this.patch(row.id, { failures });
      if (m?.quiet && m.root_id) this.team.store.quietAll(m.root_id);
      if (failures === TELL_AFTER)
        this.tell(
          row,
          `The routine "${row.title}" has failed ${TELL_AFTER} times in a row: ${note ?? 'no reason given'}. It stays on. You can pause it under Routines.`,
        );
    });
  }

  // ---- Rows ---------------------------------------------------------------------------------------

  private at = (): string => new Date(this.clock()).toISOString();

  private isPast = (row: RoutineRow): boolean => !!row.ends_at && row.ends_at <= this.at();

  private first(schedule: Schedule, active: boolean, ends: string | null): string | null {
    if (!active) return null;
    if (ends && ends <= this.at())
      throw new TeamError(400, 'Its end has passed. Choose a later one.');
    if (schedule.kind === 'web') return null;
    const next = nextTime(schedule, this.clock(), null);
    if (next === null) throw new TeamError(400, 'Choose a time in the future');
    const at = new Date(next).toISOString();
    if (ends && at > ends) throw new TeamError(400, 'It would end before its first run');
    return at;
  }

  private transaction(run: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      run();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  private rows(where: string, ...args: (string | number | null)[]): RoutineRow[] {
    return this.db
      .prepare(`SELECT * FROM routines ${where}`)
      .all(...args) as unknown as RoutineRow[];
  }
  private runs(where: string, ...args: (string | number)[]): RunRow[] {
    return this.db
      .prepare(`SELECT * FROM routine_runs ${where}`)
      .all(...args) as unknown as RunRow[];
  }
  private row(id: number): RoutineRow {
    const row = this.rows('WHERE id = ?', id)[0];
    if (!row) throw new TeamError(404, 'Routine not found');
    return row;
  }
  private openRun(routineId: number): RunRow | undefined {
    return this.runs(`WHERE routine_id = ? AND status = 'running'`, routineId)[0];
  }
  private runOf(m: MessageRow): RunRow | undefined {
    return this.runs('WHERE message_id = ?', m.id)[0];
  }
  private insertRun(routineId: number, run: Partial<RunRow>): number {
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO routine_runs (routine_id, message_id, by_hand, status, note, started_at, ended_at, due_at, remaining_json, remaining_agents_json, review_steps, continue_on, fallback_task, fallback_agent, join_step, path_json, plan_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        routineId,
        run.message_id ?? null,
        run.by_hand ?? 0,
        run.status!,
        run.note ?? null,
        run.started_at!,
        run.ended_at ?? null,
        run.due_at ?? null,
        run.remaining_json ?? null,
        run.remaining_agents_json ?? null,
        run.review_steps ?? 0,
        run.continue_on ?? null,
        run.fallback_task ?? null,
        run.fallback_agent ?? null,
        run.join_step ?? null,
        run.plan_hash ? '[0]' : null,
        run.plan_hash ?? null,
      );
    this.db
      .prepare(
        `DELETE FROM routine_runs WHERE routine_id = ?1 AND status != 'running' AND id <=
           (SELECT id FROM routine_runs WHERE routine_id = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)`,
      )
      .run(routineId, KEPT_RUNS);
    return Number(lastInsertRowid);
  }
  /** Column names come from literals in this file. */
  private patch(id: number, patch: Partial<RoutineRow>): void {
    const keys = Object.keys(patch) as (keyof RoutineRow)[];
    this.db
      .prepare(`UPDATE routines SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
      .run(...keys.map((k) => patch[k] ?? null), id);
  }

  private handoffPrompt(prevName: string, answer: string, task: string): string {
    const head = `Previous step from ${prevName}:\n`;
    const tail = `\n\nYour step:\n${task}`;
    const room = Math.max(0, BODY_CHARS - head.length - tail.length);
    const body = answer.trim();
    const shown = body.length > room ? `${body.slice(0, Math.max(0, room - 1)).trimEnd()}…` : body;
    return `${head}${shown || '(no answer text)'}${tail}`;
  }

  private joinPosition(position: number | null | undefined, count: number) {
    if (position == null) return null;
    if (!Number.isInteger(position) || position < 1 || position > count)
      throw new TeamError(400, 'Choose a later step in this routine.');
    return position;
  }

  private view(r: RoutineRow): Routine {
    const pendingStep = this.checkpoint(this.openRun(r.id));
    const plan = planOf(r);
    const steps = r.steps_json ? (JSON.parse(r.steps_json) as string[]) : undefined;
    return {
      ...(pendingStep ? { pendingStep } : {}),
      ...(r.continue_on ? { continueOn: r.continue_on } : {}),
      ...(r.join_step
        ? r.join_step === steps?.length
          ? { joinFinal: true }
          : { joinStep: r.join_step }
        : {}),
      ...(r.fallback_agent ? { fallbackAgent: r.fallback_agent } : {}),
      ...(r.fallback_task ? { fallbackTask: r.fallback_task } : {}),
      ...(r.review_steps ? { reviewSteps: true } : {}),
      id: r.id,
      projectId: r.project_id,
      agentId: r.agent_id,
      roomId: r.room_id,
      title: r.title,
      task: r.task,
      ...(steps ? { steps } : {}),
      ...(r.step_agents_json
        ? { stepAgents: JSON.parse(r.step_agents_json) as (number | null)[] }
        : {}),
      schedule: JSON.parse(r.schedule_json) as Schedule,
      active: r.active === 1,
      nextAt: r.next_at,
      endsAt: r.ends_at,
      ended: r.ended,
      catchUp: r.catch_up === 1,
      model: r.target_json ? (JSON.parse(r.target_json) as ModelTarget) : null,
      checkScript: r.check_script,
      threadId: r.thread_id,
      madeByBot: r.made_by_bot === 1,
      runs: this.runs('WHERE routine_id = ? ORDER BY id DESC LIMIT ?', r.id, SHOWN_RUNS).map(
        (run): RoutineRun => ({
          id: run.id,
          status: run.status,
          byHand: run.by_hand === 1,
          startedAt: run.started_at,
          endedAt: run.ended_at,
          note: run.note,
          dueAt: run.due_at,
          // Without a message its check is still going, or it never came to a step.
          ...(run.message_id !== null && run.path_json && run.plan_hash === plan
            ? { path: pathOf(run)! }
            : {}),
        }),
      ),
    };
  }
}
