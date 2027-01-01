import type { OrchestratorFailoverKind } from '../../shared/orchestrator.js';
import { OWN_LOGIN, type ModelTarget } from '../../shared/team.js';
import type { ProviderLimits } from '../../shared/limits.js';
import { planCounts } from '../../shared/accounts.js';
import { RESET_GRACE_MS } from '../accounts/usage.js';
import { classifyFailoverError, OrchestratorFailoverGate } from '../orchestrator/failoverGate.js';

/*
 * Which model an agent's next message runs on. Its own model comes first, then its backups in order.
 * A model is passed over while a limit or an error holds it, and the agent goes back up the order as
 * soon as the hold is over, so there is no "return" to remember. The holds live in memory: after a
 * restart one message may meet the limit again, which sets the hold anew.
 */

export const targetKey = (t: ModelTarget): string =>
  JSON.stringify([t.providerId, t.accountId, t.model, t.reasoningEffort]);

const actualAccount = (id: number | null): number | null => (id === OWN_LOGIN ? null : id);

/** Holds are kept per login: another account of the same CLI has its own quota. */
const gateTarget = (t: ModelTarget) => {
  const accountId = actualAccount(t.accountId);
  return {
    providerId: accountId === null ? t.providerId : `${t.providerId}#${accountId}`,
    ...(t.model ? { model: t.model } : {}),
  };
};

const loginOf = (t: ModelTarget): string => `${t.providerId}#${actualAccount(t.accountId) ?? ''}`;

const UNSTATED_MS = 10 * 60_000;
const UNSTATED_MAX_MS = 4 * 60 * 60_000;
/** The reading that came with the refusal is not proof that it is over. */
const PROOF_AFTER_MS = 60_000;

/** Left early, a model is taken again only with this much more: else it goes to and fro at the mark. */
const CLEAR_OF_MARK = 10;
/** Two readings of one window may name its end a little differently. */
const SAME_WINDOW_MS = 10 * 60_000;
/** A reading without an end of the window counts for this long. */
const ENDLESS_MS = 10 * 60_000;

/** Newest usage reading of a login, or null when there is none. */
export type ReadUsage = (providerId: string, accountId: number | null) => ProviderLimits | null;

interface Held {
  reason: string;
  until: string | null;
}

export class ModelChooser {
  readonly gate = new OrchestratorFailoverGate();
  /** Limits whose end nobody stated, per login: each one in a row is waited out for longer. */
  private readonly unstated = new Map<string, { at: number; count: number }>();

  /** Limits whose end was stated, per login, and the window that showed them once a reading did. */
  private readonly stated = new Map<string, { at: number; until: number; label?: string }>();

  /** Windows that were at the owner's mark, and when each ends. */
  private readonly wasLow = new Map<string, number>();

  constructor(
    private read: ReadUsage,
    private clock: () => number = Date.now,
  ) {}

  private usage(t: ModelTarget): ProviderLimits | null {
    return planCounts(t.providerId, t.model)
      ? this.read(t.providerId, actualAccount(t.accountId))
      : null;
  }

  /** Why a target cannot run now, and until when if that is known. */
  held(target: ModelTarget): Held | null {
    const hold = this.gate.getHold(gateTarget(target), this.clock());
    if (hold && !this.over(target, hold.kind)) return { reason: hold.reason, until: hold.until };
    const full = this.windows(target).find((w) => w.usedPercent >= 100);
    return full ? { reason: `${full.label} limit reached`, until: full.resetsAt } : null;
  }

  /** A limit without a stated end is over once a later reading shows quota left. */
  private over(target: ModelTarget, kind: OrchestratorFailoverKind): boolean {
    if (kind !== 'usage_limit') return false;
    if (this.endedEarly(target)) return true;
    const since = this.unstated.get(loginOf(target));
    if (!since) return false;
    const limits = this.usage(target);
    if (!limits || Date.parse(limits.asOf) < since.at + PROOF_AFTER_MS) return false;
    if (!limits.creditsAvailable && !limits.windows.length) return false;
    if (this.windows(target).some((w) => w.usedPercent >= 100)) return false;
    this.gate.clear(gateTarget(target));
    return true;
  }

  /** The owner used a reset or has a bigger plan. Only the window that was full can tell: some limits are in no reading. */
  private endedEarly(target: ModelTarget): boolean {
    const limit = this.stated.get(loginOf(target));
    const limits = limit && this.usage(target);
    if (!limits) return false;
    const full = limits.windows.find(
      (w) =>
        !w.resetSinceReport &&
        w.usedPercent >= 100 &&
        !!w.resetsAt &&
        Math.abs(Date.parse(w.resetsAt) - limit.until) <= SAME_WINDOW_MS,
    );
    if (full) limit.label = full.label;
    if (Date.parse(limits.asOf) < limit.at + PROOF_AFTER_MS) return false;
    if (limits.creditsAvailable) {
      this.clear(target);
      return true;
    }
    if (this.windows(target).some((w) => w.usedPercent >= 100)) return false;
    if (!limits.windows.some((w) => w.label === limit.label)) return false;
    this.clear(target);
    return true;
  }

  /** At or under the percentage the owner wants to leave unused. */
  low(target: ModelTarget, percentLeft: number | null): boolean {
    if (percentLeft === null) return false;
    let low = false;
    for (const w of this.windows(target)) {
      const key = `${loginOf(target)} ${w.label}`;
      const ends = w.resetsAt ? Date.parse(w.resetsAt) : 0;
      const before = this.wasLow.get(key);
      const same = before !== undefined && Math.abs(before - ends) <= SAME_WINDOW_MS;
      if (100 - w.usedPercent <= percentLeft + (same ? CLEAR_OF_MARK : 0)) {
        this.wasLow.set(key, ends);
        low = true;
      } else this.wasLow.delete(key);
    }
    return low;
  }

  /** Why a target is left before its limit: the least that is left of it, and until when. */
  spared(target: ModelTarget, percentLeft: number | null): Held | null {
    if (!this.low(target, percentLeft)) return null;
    const most = this.windows(target).sort((a, b) => b.usedPercent - a.usedPercent)[0]!;
    const left = Math.max(0, Math.round(100 - most.usedPercent));
    return { reason: `only ${left}% left (${most.label})`, until: most.resetsAt };
  }

  /** Only windows still running: one that has reset says nothing about now. */
  private windows(target: ModelTarget) {
    const limits = this.usage(target);
    if (limits?.creditsAvailable) return [];
    const now = this.clock();
    return (limits?.windows ?? []).filter(
      (w) =>
        !w.resetSinceReport &&
        (w.resetsAt
          ? Date.parse(w.resetsAt) + RESET_GRACE_MS > now
          : Date.parse(limits!.asOf) + ENDLESS_MS > now),
    );
  }

  /**
   * The first target of the order that can run and has not failed this message. One with
   * little left is passed over while another is ready.
   */
  choose(
    order: ModelTarget[],
    switchAtPercent: number | null,
    failed: readonly string[] = [],
  ): ModelTarget | null {
    const ready = order.filter((t) => !failed.includes(targetKey(t)) && !this.held(t));
    return ready.find((t) => !this.low(t, switchAtPercent)) ?? ready[0] ?? null;
  }

  /** What to tell the owner when nothing can run, with the earliest time something may. */
  blocked(order: ModelTarget[]): { reason: string; until: string | null } {
    if (!order.length)
      return { reason: 'No account in the pool is ready. Check Settings, AI tools.', until: null };
    const holds = order.map((t) => this.held(t)).filter((h) => h !== null);
    // One that is not held only failed this message, and can be tried again soon.
    const until = (holds.length < order.length ? [] : holds)
      .map((h) => h.until)
      .filter((u): u is string => u !== null)
      .sort()[0];
    return {
      reason:
        order.length === 1
          ? (holds[0]?.reason ?? 'Its model failed')
          : 'Its model and all backups are held',
      until: until ?? null,
    };
  }

  hold(
    target: ModelTarget,
    kind: OrchestratorFailoverKind,
    resetsAt: string | null,
    reason?: string,
  ): void {
    const login = loginOf(target);
    let until = resetsAt;
    if (kind === 'usage_limit' && !until) {
      const count = (this.unstated.get(login)?.count ?? 0) + 1;
      this.unstated.set(login, { at: this.clock(), count });
      until = new Date(
        this.clock() + Math.min(UNSTATED_MAX_MS, UNSTATED_MS * 2 ** (count - 1)),
      ).toISOString();
      this.stated.delete(login);
    } else if (kind === 'usage_limit') {
      const untilMs = Date.parse(until!);
      const full = this.usage(target)?.windows.find(
        (w) =>
          !w.resetSinceReport &&
          w.usedPercent >= 100 &&
          !!w.resetsAt &&
          Math.abs(Date.parse(w.resetsAt) - untilMs) <= SAME_WINDOW_MS,
      );
      this.unstated.delete(login);
      this.stated.set(login, {
        at: this.clock(),
        until: untilMs,
        ...(full ? { label: full.label } : {}),
      });
    }
    this.gate.hold(gateTarget(target), kind, {
      resetsAt: until,
      now: this.clock(),
      ...(reason ? { reason } : {}),
    });
  }

  /** A login was renewed, or without one named every login of a tool: nothing said about the old one counts. */
  renewed(providerId: string, accountId?: number | null): void {
    const one = accountId === null ? providerId : `${providerId}#${accountId}`;
    const mine = (key: string) =>
      accountId === undefined
        ? key === providerId || key.startsWith(`${providerId}#`)
        : key === one || (accountId === null && key === `${providerId}#`);
    for (const held of this.gate.snapshot(this.clock()))
      if (mine(held.providerId)) this.gate.clearProvider(held.providerId);
    for (const limits of [this.unstated, this.stated])
      for (const login of limits.keys()) if (mine(login)) limits.delete(login);
    for (const window of this.wasLow.keys())
      if (mine(window.slice(0, window.indexOf(' ')))) this.wasLow.delete(window);
  }

  /** The owner chose it, or a turn on it worked. */
  clear(target: ModelTarget): void {
    this.gate.clear(gateTarget(target));
    this.unstated.delete(loginOf(target));
    this.stated.delete(loginOf(target));
  }
}

/** Claude names the kind of an API error itself; other CLIs only give text. */
const CLAUDE_KINDS: Record<string, OrchestratorFailoverKind> = {
  rate_limit: 'usage_limit',
  billing_error: 'usage_limit',
  authentication_failed: 'auth_refused',
  oauth_org_not_allowed: 'auth_refused',
  model_not_found: 'model_unavailable',
  server_error: 'overloaded',
  overloaded: 'overloaded',
};

/** Only ever called with an error the CLI marked as one, never with an answer. */
export function errorKind(error: string, text: string): OrchestratorFailoverKind | null {
  return CLAUDE_KINDS[error] ?? classifyFailoverError(text);
}
