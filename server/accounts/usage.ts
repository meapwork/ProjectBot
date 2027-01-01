import type { ProviderLimits } from '../../shared/limits.js';
import type { Answer } from './probe.js';

export const GOOGLE_VERIFICATION = 'Google wants to verify this account first';

/** A window of this login is used up and has not reset. */
export function usedUp(limits: ProviderLimits | null, now = Date.now()): boolean {
  if (limits?.creditsAvailable) return false;
  return (limits?.windows ?? []).some(
    (w) =>
      w.usedPercent >= 100 && !w.resetSinceReport && !!w.resetsAt && Date.parse(w.resetsAt) > now,
  );
}

export const FRESH_MS = 4 * 60_000;
const RETRY_MS = 5 * 60_000;
const RETRY_MAX_MS = 60 * 60_000;
/** A tool that sometimes gives nothing is asked again soon. */
const SOON_MS = 60_000;
/** The owner's own Refresh works at most this often per login. */
export const REFRESH_MS = 60_000;
/** A provider may need a moment to start the next window. */
export const RESET_GRACE_MS = 30_000;

export interface UsageNote {
  limits: ProviderLimits | null;
  /** A network error cannot clear an eligibility refusal. */
  verificationRequired?: boolean;
  /** Why the last reading failed. */
  error: string | null;
  failures: number;
  /** When a reading was last tried, and when the next may be. */
  triedAt: number;
  nextAt: number;
}

type Ask = (providerId: string, accountId: number | null) => Promise<Answer>;

const NOTHING: UsageNote = { limits: null, error: null, failures: 0, triedAt: 0, nextAt: 0 };

/**
 * How much of each login's plan is used. A bot that works reports it by itself; otherwise the
 * provider is asked through its CLI, one login at a time, and only for logins someone wants to know
 * about. After a failure it waits longer each time, so a provider in trouble is left alone.
 */
export class UsageBook {
  private readonly notes: Map<string, UsageNote>;
  private readonly waiting = new Map<string, Promise<UsageNote>>();
  private readonly generations = new Map<string, number>();
  private line: Promise<unknown> = Promise.resolve();
  private started = false;

  constructor(
    private readonly ask: Ask,
    /** Kept between runs, so a restart does not ask about every login again. */
    private readonly saved: {
      load(): Record<string, UsageNote>;
      save(notes: Record<string, UsageNote>): void;
    },
    private readonly clock: () => number = Date.now,
    private readonly onChange?: (providerId: string, accountId: number | null) => void,
  ) {
    this.notes = new Map(Object.entries(saved.load()).filter(([k]) => !k.endsWith('#0')));
  }

  /** From here it asks by itself when a reading is old. */
  start(): void {
    this.started = true;
  }

  stop(): void {
    this.started = false;
  }

  /** The newest reading there is. The files that CLIs leave behind are not looked at: what the provider says
   *  is the only source, as every screen and the choice of a model must agree. */
  get(providerId: string, accountId: number | null): ProviderLimits | null {
    const note = this.note(providerId, accountId);
    if (this.started && this.due(note)) void this.read(providerId, accountId);
    return note.limits;
  }

  /** Its time has come, or a window has started anew since the reading. */
  private due(note: UsageNote): boolean {
    const now = this.clock();
    if (now >= note.nextAt) return true;
    if (note.failures || !note.limits) return false;
    const asOf = Date.parse(note.limits.asOf);
    return note.limits.windows.some((w) => {
      const over = w.resetsAt ? Date.parse(w.resetsAt) + RESET_GRACE_MS : NaN;
      return over <= now && over > asOf;
    });
  }

  note(providerId: string, accountId: number | null): UsageNote {
    return this.notes.get(keyOf(providerId, accountId)) ?? NOTHING;
  }

  pending(providerId: string, accountId: number | null): boolean {
    return this.waiting.has(keyOf(providerId, accountId));
  }

  needsVerification(providerId: string, accountId: number | null): boolean {
    if (providerId !== 'antigravity') return false;
    const note = this.note(providerId, accountId);
    return !!note.verificationRequired || note.error === GOOGLE_VERIFICATION;
  }

  /** A CLI at work said it. */
  report(accountId: number | null, limits: ProviderLimits): void {
    const now = this.clock();
    this.set(keyOf(limits.providerId, accountId), {
      limits,
      error: null,
      failures: 0,
      triedAt: this.note(limits.providerId, accountId).triedAt,
      nextAt: now + FRESH_MS,
    });
    this.onChange?.(limits.providerId, accountId);
  }

  /** The owner may have just verified with Google. Keep the one-minute limit on that check. */
  refresh(providerId: string, accountId: number | null): Promise<UsageNote> {
    const note = this.note(providerId, accountId);
    const now = this.clock();
    if (note.failures > 0 && now < note.nextAt && note.error !== GOOGLE_VERIFICATION)
      return Promise.resolve(note);
    if (now - note.triedAt < REFRESH_MS) return Promise.resolve(note);
    return this.read(providerId, accountId);
  }

  /** Clears kept usage and ignores any in-flight read started before the login changed. */
  reset(providerId: string, accountId: number | null, verificationRequired = false): void {
    const key = keyOf(providerId, accountId);
    this.generations.set(key, (this.generations.get(key) ?? 0) + 1);
    if (verificationRequired) this.notes.set(key, { ...NOTHING, verificationRequired });
    else this.notes.delete(key);
    this.waiting.delete(key);
    this.saved.save(Object.fromEntries(this.notes));
  }

  forget(providerId: string, accountId: number): void {
    this.reset(providerId, accountId);
  }

  private read(providerId: string, accountId: number | null): Promise<UsageNote> {
    const key = keyOf(providerId, accountId);
    const waiting = this.waiting.get(key);
    if (waiting) return waiting;
    const gen = this.generations.get(key) ?? 0;
    const reading = this.line.then(async () => {
      const answer = await this.ask(providerId, accountId).catch((e: Error) => ({
        error: e.message,
        soon: false,
        waitMs: 0,
      }));
      if ((this.generations.get(key) ?? 0) !== gen) return this.note(providerId, accountId);
      const now = this.clock();
      const before = this.note(providerId, accountId);
      const failures = 'error' in answer ? before.failures + 1 : 0;
      const note: UsageNote =
        'error' in answer
          ? {
              ...before,
              ...((answer.error === GOOGLE_VERIFICATION ||
                this.needsVerification(providerId, accountId)) && {
                verificationRequired: true,
                limits: null,
              }),
              error: answer.error,
              failures,
              triedAt: now,
              nextAt:
                now +
                (answer.soon
                  ? Math.min(FRESH_MS, SOON_MS * 2 ** (failures - 1))
                  : Math.min(
                      RETRY_MAX_MS,
                      Math.max(answer.waitMs ?? 0, RETRY_MS * 2 ** (failures - 1)),
                    )),
            }
          : {
              limits: {
                providerId,
                windows: answer.windows,
                ...(answer.accountPlan && { accountPlan: answer.accountPlan }),
                ...(answer.creditsAvailable !== undefined
                  ? { creditsAvailable: answer.creditsAvailable }
                  : {}),
                asOf: new Date(now).toISOString(),
                source: 'Asked the provider',
              },
              error: null,
              failures: 0,
              triedAt: now,
              nextAt: now + FRESH_MS,
            };
      this.waiting.delete(key);
      this.set(key, note);
      if (!('error' in answer)) this.onChange?.(providerId, accountId);
      return note;
    });
    this.waiting.set(key, reading);
    this.line = reading.catch(() => undefined);
    return reading;
  }

  private set(key: string, note: UsageNote): void {
    this.notes.set(key, note);
    this.saved.save(Object.fromEntries(this.notes));
  }
}

const keyOf = (providerId: string, accountId: number | null) => `${providerId}#${accountId ?? ''}`;
