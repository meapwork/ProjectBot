import { createHash } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { ProviderAccounts } from '../../shared/accounts.js';
import { FAST_CONTROL, type TrainingLogin } from '../../shared/aiTraining.js';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { TeamError } from '../team/service.js';

export interface Login {
  providerId: string;
  accountId: number | null;
}

const COMPUTER = 0;
const FRESH = 30_000;
const hash = (email: string | null) =>
  email ? createHash('sha256').update(email.toLowerCase()).digest('hex') : null;

/** What the owner said about each AI login: that it does not train on what bots send it. */
export class TrainingChecks {
  private read: { at: number; list: Promise<ProviderAccounts[]> } | null = null;

  constructor(
    private readonly db: Db,
    private readonly accounts: () => Promise<ProviderAccounts[]>,
    /** Fast control, while it is on: a bot may write what it read into a goal, and that goes to its provider. */
    private readonly fast: () => { name: string; key: string | null } | null = () => null,
  ) {}

  async list(): Promise<TrainingLogin[]> {
    const all = await this.accounts();
    const fast = this.fast();
    const extra: TrainingLogin[] = fast
      ? [
          {
            providerId: FAST_CONTROL,
            accountId: null,
            tool: 'Fast control',
            label: `${fast.name} key`,
            email: null,
            off: this.said(FAST_CONTROL, null, fast.key),
          },
        ]
      : [];
    const logins = all.flatMap((p) =>
      p.accounts
        .filter((a) => a.status === 'ready')
        .map((a) => ({
          providerId: p.providerId,
          accountId: a.id,
          tool: p.name,
          label: a.label,
          email: a.email,
          off: this.said(p.providerId, a.id, a.email),
        })),
    );
    return [...logins, ...extra];
  }

  async set({ providerId, accountId }: Login, off: boolean): Promise<TrainingLogin[]> {
    const one = (await this.list()).find(
      (l) => l.providerId === providerId && l.accountId === accountId,
    );
    if (!one) throw new TeamError(404, 'This login is not signed in');
    if (off)
      this.db
        .prepare(
          `INSERT INTO ai_training_off VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE
           SET identity_hash = excluded.identity_hash, said_at = excluded.said_at`,
        )
        .run(
          providerId,
          accountId ?? COMPUTER,
          hash(providerId === FAST_CONTROL ? (this.fast()?.key ?? null) : one.email),
          new Date().toISOString(),
        );
    else
      this.db
        .prepare('DELETE FROM ai_training_off WHERE provider_id = ? AND account_id = ?')
        .run(providerId, accountId ?? COMPUTER);
    this.read = null;
    return this.list();
  }

  /** Whether every one of these may be sent what Google keeps for the owner. None at all: no. */
  async allow(logins: Login[]): Promise<boolean> {
    if (!logins.length) return false;
    const fast = this.fast();
    if (fast && !this.said(FAST_CONTROL, null, fast.key)) return false;
    if (!this.read || Date.now() - this.read.at > FRESH) {
      const list = this.accounts();
      this.read = { at: Date.now(), list };
      list.catch(() => (this.read = null));
    }
    const all = await this.read.list;
    return logins.every(({ providerId, accountId }) => {
      const login = all
        .find((p) => p.providerId === providerId)
        ?.accounts.find((a) => a.id === accountId);
      return this.said(providerId, accountId, login?.email ?? null);
    });
  }

  /** A subagent may run on any login, so for one all of them have to be said. */
  async allowAny(): Promise<boolean> {
    const all = await this.list();
    return all.length > 0 && all.every((l) => l.off);
  }

  private said(providerId: string, accountId: number | null, email: string | null): boolean {
    const row = this.db
      .prepare('SELECT identity_hash FROM ai_training_off WHERE provider_id = ? AND account_id = ?')
      .get(providerId, accountId ?? COMPUTER) as { identity_hash: string | null } | undefined;
    if (!row) return false;
    // Somebody else signed in there since: the setting is another account's.
    const now = hash(email);
    return !row.identity_hash || !now || row.identity_hash === now;
  }
}

/** The start of a connection and the list of tools carry nothing of the owner's. All else may. */
const PLAIN = /^(initialize|ping|tools\/list|notifications\/[a-z_/]+)$/;
export function carriesData(body: string): boolean {
  try {
    const said = JSON.parse(body) as { method?: unknown } | { method?: unknown }[];
    return (Array.isArray(said) ? said : [said]).some(
      (m) => typeof m?.method !== 'string' || !PLAIN.test(m.method),
    );
  } catch {
    return true;
  }
}

export const TRAINING_REFUSED =
  'Google data is off until the owner confirms that AI training is switched off for every login you might run on. Tell them to tick those logins under Tools and other apps, Google apps and AI training. It works right after that.';

const body = z
  .object({
    providerId: z.string().max(40),
    accountId: z.number().int().positive().nullable(),
    off: z.boolean(),
  })
  .strict();

export function registerTrainingRoutes(app: Hono, checks: TrainingChecks): void {
  const away = (c: Context) =>
    c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER)
      ? c.json(
          { error: 'You can only see and change this on the computer running ProjectBot' },
          403,
        )
      : null;
  app.get('/ai-training', async (c) => away(c) ?? c.json(await checks.list()));
  app.put('/ai-training', async (c) => {
    const no = away(c);
    if (no) return no;
    const { off, ...login } = body.parse(await c.req.json());
    return c.json(await checks.set(login, off));
  });
}
