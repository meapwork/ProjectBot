// Several logins per CLI, each in its own home folder. The CLI's own commands sign in, renew and sign
// out; ProjectBot never renews or prints a token. The only login it writes into a home is a copy of
// one that ProjectManager saved (kept.ts).

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { ProviderLimits } from '../../shared/limits.js';
import {
  isFallbackTeam,
  isSharedPlan,
  MAX_PROVIDER_ACCOUNTS,
  needsCodexWorkspace,
  planCounts,
  signInTarget,
  type SignInTarget,
} from '../../shared/accounts.js';
import type {
  AccountStatus,
  CliAccount,
  FoundLogins,
  PoolMode,
  ProviderAccounts,
  SignInMethod,
  SignInState,
} from '../../shared/accounts.js';
import { grokHome } from '../agents/grokAccounts.js';
import { processEnv } from '../agents/proc.js';
import type { Db } from '../db.js';
import { askModels, ModelBook } from '../agents/models.js';
import { agyUsageHome } from './antigravityHome.js';
import { deleteSetting, getSetting, setSetting } from '../store.js';
import type { VaultKey } from '../vault/key.js';
import { aboutLogin, defaultFoundFolder, findLogins, isComputersOwn } from './found.js';
import { ResolveError } from '../agents/resolve.js';
import { type Answer, lines, PROBES } from './probe.js';
import { dropCopy, follow, isKept, type KeptLogin, keptLogins, seed } from './kept.js';
import { debugLog } from './whyNot.js';
import { UsageBook, type UsageNote } from './usage.js';
import { poolMember, poolOrder, type PoolTurn } from './pool.js';
import { readCodexWorkspaceName } from '../agents/accountUsage.js';
import {
  codexDefaultHome,
  codexIdentity,
  codexWorkspaceCreds,
  DRIVERS,
  planWords,
  type AccountDriver,
  type LoginReading,
} from './drivers.js';
import { run, type Running } from './process.js';
import { readMuse } from './muse.js';
import { API_KEYS, askApiKey, type KeyAnswer, withApiKey } from './apiKeys.js';
import { askGo, type GoAnswer, withOpenCodeKey } from './openCodeKey.js';

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const COMMAND_TIMEOUT_MS = 30_000;
/** Starting a CLI and asking the provider; Claude Code took 21 seconds once. */
const USAGE_TIMEOUT_MS = 60_000;
const CHECKS_AT_ONCE = 3;
const USAGE_SETTING = 'account-usage';
const REFUSED =
  /\b401\b|unauthorized|token.{0,40}(expired|invalid|revoked)|log ?in again|sign(ed)? in again|not logged in|(incorrect|invalid).{0,12}api.?key|api.?key not valid/i;
/** As Grok and Antigravity say that nobody is signed in. */
const NOBODY =
  /unauth|not (signed|logged) in|please sign in|authentication required|auth_?required|cached_token/i;
const NOT_INSTALLED = 'is not installed';
/** How long the computer's own login is remembered before the CLI is asked again. */
const COMPUTER_TTL_MS = 60_000;
/** Set once the logins this app had copied before have homes (kept.ts). */
const HOMES_MADE = 'accounts-homes-made';
const OLD_COPY =
  "ProjectManager's copy of this login has run out. It works again once ProjectManager has renewed it, or sign in to it here.";
const OUTPUT_LIMIT = 16 * 1024;
const COMPUTER_LABEL = 'Account 1';
/** Some imported Antigravity logins carried the refusal in the account row. */
const googleRefused = (reason: string | null) =>
  /Google requires account verification/i.test(reason ?? '');
const COMPUTERS_NOW =
  "shares this computer's CLI login. Sign in here to give ProjectBot its own folder.";

export class AccountError extends Error {
  constructor(
    public status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

/** The default login in a setting, where null is no choice. */
const COMPUTER = 0;
const firstLogin = (providerId: string) => `accounts-use-first-${providerId}`;
const leftOutKey = (providerId: string) => `accounts-left-out-${providerId}`;

export interface AccountOptions {
  /** True while a session runs on the account (null is the default CLI login). */
  inUse?: (id: number | null, provider: string) => boolean;
  /** Close idle bot sessions on this login without disturbing active work. */
  releaseIdle?: (id: number) => Promise<void>;
  /** Clear saved choices for a login in the same transaction that deletes it. */
  releasePins?: (id: number, provider: string) => void;
  /** How many bots have the tool as a model or a backup. */
  bots?: (providerId: string) => number;
  /** The bots that a login is chosen for or that run on it. Null: the computer's own login. */
  uses?: () => { providerId: string; id: number | null; bot: string; botId?: number }[];
  /** Replaces a CLI's command name, per provider id. */
  commands?: Record<string, string[]>;
  signInTimeoutMs?: number;
  /** Another program's folder of saved logins. */
  foundFolder?: string;
  /** Seals the logins that are keys. Without it none can be added. */
  key?: Pick<VaultKey, 'seal' | 'open'>;
  /** Replaces the question to OpenCode about a key. */
  askGo?: (key: string) => Promise<GoAnswer>;
  /** Replaces the question to another provider. */
  askApiKey?: (providerId: string, name: string, key: string) => Promise<KeyAnswer>;
  /** Replaces how the computer's own login of a tool without a status command is read. */
  look?: Record<string, () => LoginReading>;
  /** Replaces the lookup of a Codex team or business workspace name. */
  readCodexWorkspace?: (token: string, workspace: string) => Promise<string | null>;
}

interface Row {
  id: number;
  provider_id: string;
  label: string;
  identity_hash: string | null;
  email_hint: string | null;
  status: AccountStatus;
  reason: string | null;
  checked_at: string | null;
  linked_home: string | null;
  source: string | null;
  plan: string | null;
  team: string | null;
  secret: Uint8Array | null;
}

interface Computer {
  at: number;
  account: CliAccount;
  identity: string | null;
}

interface Flow {
  adding: boolean;
  attempt: string;
  driver: AccountDriver;
  submitted: boolean;
  method: SignInMethod;
  url: string | null;
  code: string | null;
  ended: boolean;
  error: string | null;
  cancelled: boolean;
  running?: Running;
  settled: Promise<void>;
  settle: () => void;
}

type Reading = LoginReading | { failed: string };

const now = () => new Date().toISOString();

function signInFailure(
  flow: Flow,
  result: { code: number | null; timedOut: boolean },
  output = '',
) {
  if (flow.cancelled) return 'The sign-in was cancelled.';
  if (result.timedOut) return 'The sign-in took too long. Start it again.';
  if (result.code === 0) return null;
  if (/invalid_grant|malformed auth code/i.test(output))
    return 'The authorization code was invalid or expired. Start sign-in again.';
  if (/PERMISSION_DENIED|not eligible|not allowed/i.test(output))
    return `${flow.driver.name} did not allow this account to sign in.`;
  if (
    /could not resolve|no such host|dial tcp|network is unreachable|connection refused|ECONNREFUSED|ENOTFOUND/i.test(
      output,
    )
  )
    return `Could not reach ${flow.driver.name} to finish sign-in. Check your connection and try again.`;
  return `The sign-in failed (exit code ${result.code ?? 'unknown'}).`;
}

/** Addresses were saved as "a***@example.com" once (until PM-1749). */
const SHORTENED = /^.\*{3}@/;

/** Never hash a blank identity. Two unknown logins need not be the same person. */
function identityOf(reading: LoginReading): string | null {
  if (reading.museLabel)
    return createHash('sha256').update(`muse\n${reading.museLabel.toLowerCase()}`).digest('hex');
  if (!reading.email) return null;
  return createHash('sha256')
    .update(`${reading.email.toLowerCase()}\n${reading.org ?? ''}`)
    .digest('hex');
}

const keyHash = (key: string) => createHash('sha256').update(`key\n${key}`).digest('hex');
/** Moved to another row, or put in place of another key, a sealed key does not open. */
const aboutKey = (hash: string) => `account-key|${hash}`;

/** Picks the sign-in link and one-time code out of what the CLI has printed so far. */
function scan(flow: Flow, output: string, driver: AccountDriver): void {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '');
  // Followed by whitespace, so a link split across two chunks is not taken half.
  flow.url ??= /https:\/\/[^\s"'<>]+(?=\s)/.exec(plain)?.[0] ?? null;
  if (driver.deviceCode)
    flow.code ??= driver.deviceCode.exec(plain.replace(/https?:\/\/\S+/g, ''))?.[0] ?? null;
}

export class AccountService {
  private readonly root: string;
  private readonly flows = new Map<SignInTarget, Flow>();
  private readonly removing = new Set<number>();
  private readonly pendingRemoval = new Map<number, { provider: string }>();
  private readonly removalErrors = new Map<number, string>();
  private removalTimer: NodeJS.Timeout | undefined;
  private readonly computers = new Map<string, Computer>();
  private readonly reading = new Map<string, Promise<Computer>>();
  private readonly children = new Set<Running>();
  private stopped = false;
  readonly usage: UsageBook;
  readonly models: ModelBook;

  private addresses: Promise<void> | null = null;
  private readonly nextWorkspaceCheck = new Map<number | null, number>();
  private readonly workspaceQueue: (() => void)[] = [];
  private workspaceReaders = 0;
  private readonly workspaceChecks = new Map<number | null, Promise<void>>();
  private homes: Promise<void> | null = null;

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly options: AccountOptions = {},
  ) {
    this.root = path.resolve(dataDir, 'accounts');
    this.models = new ModelBook(db, (provider, id) => this.readModels(provider, id));
    this.usage = new UsageBook(
      (providerId, accountId) => this.askUsage(providerId, accountId),
      {
        load: () => getSetting<Record<string, UsageNote>>(db, USAGE_SETTING) ?? {},
        save: (notes) => {
          if (!this.stopped) setSetting(db, USAGE_SETTING, notes);
        },
      },
      Date.now,
      (providerId, accountId) => this.usageChanged?.(providerId, accountId),
    );
    // Their processes ended with the server that started them.
    db.prepare(
      "UPDATE cli_accounts SET status = 'signed-out', reason = 'The sign-in was interrupted.' WHERE status = 'signing-in'",
    ).run();
  }

  private async resolveCodexTeam(
    home: string,
    plan: string | null | undefined,
    fallback?: string | null,
    previous?: string | null,
    expectedOrg?: string,
  ): Promise<string | null> {
    if (plan && !isSharedPlan(plan)) return null;
    const creds = codexWorkspaceCreds(home);
    // Only the exact workspace can supply its name. A plan can be absent on older logins.
    if (creds && creds.org === expectedOrg) {
      const read = this.options.readCodexWorkspace ?? readCodexWorkspaceName;
      const found = (await read(creds.token, creds.org).catch(() => null))?.trim();
      if (found) return found.slice(0, 80);
    }
    if (previous && !isFallbackTeam(previous)) return previous;
    return (
      fallback ??
      (expectedOrg && isSharedPlan(plan) ? `Workspace ${expectedOrg.slice(0, 4)}` : null)
    );
  }

  /** Only the same login waits after a failed check. A newly added one can start right away. */
  private checkWorkspaces(accounts: CliAccount[]) {
    if (this.stopped) return;
    for (const account of accounts) {
      if (!needsCodexWorkspace(account)) continue;
      if (Date.now() >= (this.nextWorkspaceCheck.get(account.id) ?? 0))
        void this.refreshCodexMeta(account.id);
    }
  }

  private refreshCodexMeta(accountId: number | null, reportedPlan?: string): Promise<void> {
    const running = this.workspaceChecks.get(accountId);
    if (running) return running;
    this.nextWorkspaceCheck.set(accountId, Infinity);
    // Listing logins and refreshing usage share the queue, including requests still waiting.
    const start = async () => {
      if (this.workspaceReaders < CHECKS_AT_ONCE) this.workspaceReaders++;
      else await new Promise<void>((resolve) => this.workspaceQueue.push(resolve));
      try {
        await this.readCodexMeta(accountId, reportedPlan);
      } finally {
        const next = this.workspaceQueue.shift();
        if (next) next();
        else this.workspaceReaders--;
      }
    };
    const check = start()
      .catch(() => console.error('[accounts] Could not check a Codex workspace.'))
      .finally(() => {
        this.workspaceChecks.delete(accountId);
        if (this.nextWorkspaceCheck.has(accountId))
          this.nextWorkspaceCheck.set(accountId, Date.now() + 60_000);
      });
    this.workspaceChecks.set(accountId, check);
    return check;
  }

  private async readCodexMeta(accountId: number | null, reportedPlan?: string): Promise<void> {
    if (this.stopped || (accountId !== null && !this.has(accountId))) return;
    const row = accountId === null ? undefined : this.row(accountId);
    const computer = accountId === null ? this.computers.get('codex') : undefined;
    const saved = row ?? computer?.account;
    const identity = row?.identity_hash ?? computer?.identity;
    if (
      !saved ||
      !identity ||
      saved.status !== 'ready' ||
      row?.secret ||
      (row && row.provider_id !== 'codex')
    )
      return;
    const reported = planWords(
      reportedPlan ?? this.usage.note('codex', accountId).limits?.accountPlan,
    );
    const knownPlan = reported ?? saved.plan;
    if ((knownPlan && !isSharedPlan(knownPlan)) || (saved.team && !isFallbackTeam(saved.team)))
      return;
    const home = row ? this.home('codex', row.id) : codexDefaultHome();
    const id = codexIdentity(home);
    const linked =
      row?.linked_home && (!id.email || !id.plan)
        ? aboutLogin('codex', row.linked_home)
        : undefined;
    const email = id.email ?? linked?.email ?? undefined;
    if (identityOf({ signedIn: true, email, org: id.org }) !== identity) return;
    const plan = reported ?? id.plan ?? planWords(linked?.plan) ?? planWords(saved.plan) ?? null;
    const team = await this.resolveCodexTeam(home, plan, id.team, saved.team, id.org);
    if (this.stopped) return;
    if (!row) {
      if (computer && this.computers.get('codex') === computer) {
        computer.account.plan = plan;
        computer.account.team = team;
      }
      return;
    }
    if (!this.has(row.id)) return;
    const current = this.row(row.id);
    if (
      current.status !== 'ready' ||
      current.identity_hash !== identity ||
      current.team !== row.team ||
      current.plan !== row.plan ||
      current.linked_home !== row.linked_home
    )
      return;
    const next: Partial<Row> = {};
    if (plan !== row.plan) next.plan = plan;
    if (team !== row.team) next.team = team;
    if (Object.keys(next).length) this.update(row.id, next);
  }

  /** Reads what rows of before lack (whole addresses, plan and team), without holding anything up. */
  private async wholeAddresses(): Promise<void> {
    for (const row of DRIVERS.flatMap((d) => this.rows(d.id))) {
      if (this.stopped) return;
      // A key has no login address. A status command could recreate its home after removal.
      if (row.secret) continue;
      const short = SHORTENED.test(row.email_hint ?? '');
      const driver = this.driver(row.provider_id);
      if (driver.id === 'codex' && !short) continue;
      if (!short && (driver.look || row.plan || row.team || row.status !== 'ready')) continue;
      let email = (row.linked_home && aboutLogin(driver.id, row.linked_home)?.email) || undefined;
      const now: Partial<Row> = {};
      if (row.status === 'ready') {
        const home = this.home(driver.id, row.id);
        const reading = await this.read(driver, home);
        // Only of the login that was saved: another one is for `verify` to judge.
        if (!('failed' in reading)) {
          reading.email ??= email;
          if (identityOf(reading) === row.identity_hash) {
            email ??= reading.email;
            const plan =
              reading.plan ??
              (row.linked_home && planWords(aboutLogin(driver.id, row.linked_home)?.plan)) ??
              planWords(row.plan) ??
              null;
            now.plan = plan;
            now.team =
              driver.id === 'codex'
                ? await this.resolveCodexTeam(home, plan, reading.team, row.team, reading.org)
                : (reading.team ?? null);
          }
        }
      }
      if (short && email) now.email_hint = email;
      if (Object.keys(now).length && !this.stopped) this.update(row.id, now);
    }
  }

  /** Logins this app had copied from ProjectManager get homes, once. */
  private async makeHomes(): Promise<void> {
    if (getSetting<boolean>(this.db, HOMES_MADE)) return;
    const mine = new Set(keptLogins([this.dataDir]).map((l) => l.id));
    if (mine.size) await this.bring((await this.unused()).filter((l) => mine.has(l.id)));
    if (!this.stopped) setSetting(this.db, HOMES_MADE, true);
  }

  async list(providerId?: string): Promise<ProviderAccounts[]> {
    this.homes ??= this.makeHomes().catch((e: Error) => console.error(`[accounts] ${e.message}`));
    await this.homes;
    this.followAll();
    this.addresses ??= this.wholeAddresses().catch((e: Error) =>
      console.error(`[accounts] ${e.message}`),
    );
    const drivers = providerId ? [this.driver(providerId)] : DRIVERS;
    return Promise.all(
      drivers.map(async (driver) => {
        // Read the settings after the CLI returns. A pool write can finish during a slow check.
        const computer = await this.computer(driver);
        const accounts = this.withUses(driver.id, [
          this.own(computer.account),
          ...this.rows(driver.id).map((row) => this.account(row)),
        ]);
        if (driver.id === 'codex') this.checkWorkspaces(accounts);
        return {
          providerId: driver.id,
          name: driver.name,
          pool: this.pool(driver.id),
          poolMode: this.poolMode(driver.id),
          bots: this.options.bots?.(driver.id) ?? 0,
          noPool: driver.noPool ?? null,
          pasteCode: driver.pasteCode,
          ...(driver.byKey ? { byKey: true } : {}),
          ...(API_KEYS[driver.id] ? { takesKey: true } : {}),
          ...(API_KEYS[driver.id]?.localOnly ? { keyLocalOnly: true } : {}),
          methods: Object.keys(driver.signIn) as SignInMethod[],
          accounts,
          ...(driver.id === 'codex' && this.workspaceChecks.size
            ? { refreshingWorkspaces: true }
            : {}),
        };
      }),
    );
  }

  /** Which login takes new work and which bots use each login. */
  private withUses(providerId: string, accounts: CliAccount[]): CliAccount[] {
    const [first] = this.inTurn(providerId);
    const leftOut = this.leftOut(providerId);
    const preferred = getSetting<number>(this.db, firstLogin(providerId));
    const uses = this.options.uses?.() ?? [];
    return accounts.map((a) => ({
      ...a,
      ...(this.flows.get(signInTarget(providerId, a.id))?.ended === false
        ? { status: 'signing-in' as const }
        : {}),
      inUse: a.id === first && a.status === 'ready',
      ...(leftOut.has(a.id) && { leftOut: true }),
      ...(preferred === (a.id ?? COMPUTER) && { preferred: true }),
      usedBy: uses.filter((u) => u.providerId === providerId && u.id === a.id).map((u) => u.bot),
    }));
  }

  /** Reserve "Account 1" for a terminal login without a name. */
  private nextLabel(providerId: string): string {
    const taken = new Set(this.rows(providerId).map((row) => row.label));
    for (let n = 2; ; n++) if (!taken.has(`Account ${n}`)) return `Account ${n}`;
  }

  add(providerId: string, label?: string): CliAccount {
    const driver = this.driver(providerId);
    if (driver.byKey) throw new AccountError(400, `${driver.name} takes a key.`);
    if (1 + this.rows(driver.id).length >= MAX_PROVIDER_ACCOUNTS)
      throw new AccountError(409, `You can keep up to ${MAX_PROVIDER_ACCOUNTS} accounts per tool.`);
    const name = label?.trim() || this.nextLabel(driver.id);
    return this.account(this.row(this.make(driver, name)));
  }

  /**
   * Keeps a key, once its provider has accepted it: as a new login, or in place of the one that `at`
   * had. Nothing is saved of a key that was refused or could not be checked.
   */
  async saveKey(at: { providerId: string; label?: string | undefined } | number, key: string) {
    const old = typeof at === 'number' ? this.row(at) : null;
    if (old && this.leaving(old.id)) throw new AccountError(409, 'This account is being removed.');
    const driver = this.driver(old?.provider_id ?? (at as { providerId: string }).providerId);
    const label =
      old?.label ?? ((at as { label?: string }).label?.trim() || this.nextLabel(driver.id));
    if (!driver.byKey && (!API_KEYS[driver.id] || (old && !old.secret)))
      throw new AccountError(400, `${driver.name} does not take a key here.`);
    const { key: vault } = this.options;
    if (!vault) throw new AccountError(409, 'There is no place to keep a key.');
    const answer = await this.askKey(driver, key);
    if ('error' in answer) throw new AccountError(400, `${answer.error}. It was not saved.`);
    const hash = keyHash(key);
    const secret = await vault.seal(key, aboutKey(hash));
    if (this.stopped) throw new AccountError(409, 'ProjectBot is shutting down.');
    // No await from here to the end, so the same key cannot be saved twice at once.
    const holder = this.rows(driver.id).find((r) => r.id !== old?.id && r.identity_hash === hash);
    if (holder) throw new AccountError(409, `This key is already saved as "${holder.label}".`);
    if (old && (this.leaving(old.id) || !this.has(old.id)))
      throw new AccountError(404, 'Account not found.');
    if (!old && this.rows(driver.id).length + 1 >= MAX_PROVIDER_ACCOUNTS)
      throw new AccountError(409, `You can keep up to ${MAX_PROVIDER_ACCOUNTS} accounts per tool.`);
    const id = old?.id ?? this.make(driver, label, { apiKey: true });
    this.update(id, {
      status: 'ready',
      identity_hash: hash,
      secret,
      plan: driver.byKey ? 'Go' : null,
      reason: null,
      checked_at: now(),
    });
    this.usage.reset(driver.id, id);
    if ('windows' in answer)
      this.usage.report(id, {
        providerId: driver.id,
        windows: answer.windows,
        asOf: now(),
        source: 'Asked the provider',
      });
    if (old) this.wasRenewed(driver.id, id);
    else if (driver.byKey) this.poolChanged?.(driver.id);
    return this.account(this.row(id));
  }

  private askKey(driver: AccountDriver, key: string): Promise<GoAnswer | KeyAnswer> {
    return driver.byKey
      ? (this.options.askGo ?? askGo)(key)
      : (this.options.askApiKey ?? askApiKey)(driver.id, driver.name, key);
  }

  /** It bills for each use. OpenCode's keys are of a plan, like a login. */
  private isApiKey(row: Row): boolean {
    return !!row.secret && !this.driver(row.provider_id).byKey;
  }
  usesApiKey(accountId: number): boolean {
    return this.isApiKey(this.row(accountId));
  }

  private async openKey(row: Row): Promise<string> {
    if (!row.secret || !row.identity_hash || !this.options.key)
      throw new AccountError(409, `The key of "${row.label}" is gone. Paste it again.`);
    return this.options.key.open(row.secret, aboutKey(row.identity_hash));
  }

  /**
   * The environment of a process on this login, with its key when it is one. The very last thing before
   * a start: the result must not be saved, shown or logged.
   */
  async withKey(accountId: number, env: Record<string, string>): Promise<Record<string, string>> {
    const row = this.row(accountId);
    if (this.driver(row.provider_id).byKey) return withOpenCodeKey(env, await this.openKey(row));
    return row.secret ? withApiKey(row.provider_id, env, await this.openKey(row)) : env;
  }

  toolChanged(provider: string) {
    this.models.expire(provider, [null, ...this.rows(provider).map((row) => row.id)]);
  }

  /** A scheduled turn may use a named model without the owner having opened a model menu. */
  prepareModels(
    targets: readonly {
      providerId: string;
      model?: string | null | undefined;
      accountId?: number | string | null | undefined;
    }[],
  ) {
    const providers = new Set(
      targets.filter((t) => t.accountId == null && t.model).map((t) => t.providerId),
    );
    const pending: Promise<void>[] = [];
    for (const provider of providers) {
      if (!DRIVERS.some((d) => d.id === provider) || !this.pool(provider)) continue;
      const ids = this.members(provider).map((m) => m.id);
      const work = this.models.prepare(provider, ids);
      if (work) pending.push(work);
    }
    if (pending.length) return Promise.all(pending).then(() => undefined);
  }

  /** Null leaves the choice to the pool. Zero pins the computer even with a pool. */
  async modelsFor(provider: string, pin: number | null, refresh = false) {
    const driver = this.driver(provider);
    if (pin === null && this.pool(provider))
      return this.models.pool(provider, () => this.members(provider).map((m) => m.id), refresh);
    const id = pin === null && driver.byKey ? this.savedGoLogin(provider) : pin;
    if (id) {
      const row = this.row(id);
      if (row.provider_id !== provider)
        throw new AccountError(400, 'That account belongs to another CLI.');
      if (!this.usable(row)) throw new AccountError(409, 'This account is not signed in.');
    }
    return this.models.get(provider, refresh, id || null);
  }

  /** Use the same home, CLI arguments and credential overrides as this login's status check. */
  private async readModels(provider: string, id: number | null) {
    const driver = this.driver(provider);
    const row = id === null ? null : this.row(id);
    if (row && (row.provider_id !== provider || !this.usable(row)))
      throw new AccountError(409, 'This account is not signed in.');
    const home = row && !driver.byKey ? this.home(provider, row.id) : undefined;
    let prepared: ReturnType<typeof agyUsageHome> | undefined;
    try {
      const key = row?.secret ? await this.withKey(row.id, {}) : {};
      if (row && (!this.usable(this.row(row.id)) || this.stopped)) throw new Error();
      if (home && provider === 'antigravity') prepared = agyUsageHome(home);
      return await askModels(provider, ([, ...args], timeout, read) =>
        this.spawn(driver, args, home, timeout, read, { ...key, ...prepared?.env }),
      );
    } catch {
      // A CLI or a key parser may quote a credential in its error.
      throw new Error(
        `Could not read ${driver.name} models. Check the login in Settings, AI tools.`,
      );
    } finally {
      prepared?.end();
    }
  }

  /** A row with an empty home of its own. */
  private make(
    driver: AccountDriver,
    label: string,
    { kept, apiKey }: { kept?: KeptLogin; apiKey?: boolean } = {},
  ): number {
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO cli_accounts (provider_id, label, position, created_at, source)
         VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM cli_accounts), ?, ?)`,
      )
      .run(driver.id, label, now(), kept?.id ?? null);
    const id = Number(lastInsertRowid);
    try {
      if (!driver.byKey) this.makeFolder(driver, id, apiKey);
      if (kept) seed(kept, this.ownHome(driver.id, id));
    } catch (error) {
      this.db.prepare('DELETE FROM cli_accounts WHERE id = ?').run(id);
      console.error('[accounts] could not create a home folder:', (error as Error).message);
      throw new AccountError(409, 'Could not create the account folder. Try again.');
    }
    return id;
  }

  private makeFolder(driver: AccountDriver, id: number, apiKey?: boolean): string {
    const home = this.ownHome(driver.id, id);
    mkdirSync(path.dirname(home), { recursive: true, mode: 0o700 });
    // Not recursive: a folder left behind by an older database may hold someone's login.
    mkdirSync(home, { mode: 0o700 });
    driver.prepareHome?.(home, apiKey);
    return home;
  }

  /** ProjectManager's saved logins that are not used here yet. */
  async found(): Promise<FoundLogins> {
    const all = [
      ...this.unlinked().map((l) => l.driver.name),
      ...(await this.unused()).map((l) => this.driver(l.providerId).name),
    ];
    return { count: all.length, names: [...new Set(all)] };
  }

  private get foundFolder(): string {
    return this.options.foundFolder ?? defaultFoundFolder();
  }

  /** Saved Grok and Antigravity logins nobody uses here: not as a home, nor as this computer's own. */
  private async unused(): Promise<KeptLogin[]> {
    const rows = DRIVERS.flatMap((d) => this.rows(d.id));
    const sources = new Set(rows.map((row) => row.source));
    const known = new Set(rows.filter((r) => r.status === 'ready').map((r) => r.identity_hash));
    const fresh = keptLogins([this.foundFolder, this.dataDir]).filter(
      (l) => !sources.has(l.id) && !known.has(identityOf(l.reading)),
    );
    const out: KeptLogin[] = [];
    for (const login of fresh) {
      const computer = await this.computer(this.driver(login.providerId));
      if (!computer.identity || computer.identity !== identityOf(login.reading)) out.push(login);
    }
    return out;
  }

  /** Gives each a home of its own and checks it. */
  private async bring(logins: KeptLogin[]): Promise<void> {
    for (const login of logins) {
      const driver = this.driver(login.providerId);
      if (!this.rows(driver.id).length && !driver.noPool) this.setPool(driver.id, true);
      await this.check(this.make(driver, this.freeLabel(driver.id, login.label), { kept: login }));
    }
  }

  private freeLabel(providerId: string, name: string): string {
    const taken = new Set(this.rows(providerId).map((row) => row.label));
    let label = name;
    for (let n = 2; taken.has(label); n++) label = `${name} (${n})`;
    return label;
  }

  /** Grok homes made from ProjectManager's copy take its newer one, and say when it has run out. */
  private followAll(providerId = 'grok'): void {
    if (providerId !== 'grok') return;
    for (const row of this.rows('grok')) {
      if (!row.source || this.leaving(row.id) || this.flows.get(row.id)?.ended === false) continue;
      const state = follow(this.foundFolder, row.source, this.ownHome('grok', row.id));
      // A row that was never checked has nobody's name yet, so it is left to `verify`.
      if (state === 'newer' && row.status === 'signed-out' && row.identity_hash)
        this.update(row.id, { status: 'ready', reason: null });
      else if (state === 'over' && row.status === 'ready')
        this.update(row.id, { status: 'signed-out', reason: OLD_COPY });
    }
  }

  /** Uses all of them, and asks each CLI whether they are signed in. */
  async linkFound(): Promise<ProviderAccounts[]> {
    await this.bring(await this.unused());
    const ids = this.unlinked().map(({ driver, home, email, plan }) => {
      // Several logins are there to take turns; the switch in Settings turns that off.
      if (!this.rows(driver.id).length) this.setPool(driver.id, true);
      const label = this.freeLabel(driver.id, email?.split('@')[0] ?? driver.name);
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO cli_accounts (provider_id, label, position, created_at, linked_home, email_hint, plan)
           VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM cli_accounts), ?, ?, ?, ?)`,
        )
        .run(driver.id, label, now(), home, email, planWords(plan) ?? null);
      return Number(lastInsertRowid);
    });
    const next = async () => {
      for (let id = ids.shift(); id !== undefined; id = ids.shift()) await this.check(id);
    };
    await Promise.all(Array.from({ length: CHECKS_AT_ONCE }, next));
    return this.list();
  }

  private unlinked() {
    const used = new Set(DRIVERS.flatMap((d) => this.rows(d.id)).map((row) => row.linked_home));
    return findLogins(this.foundFolder)
      .filter((l) => !used.has(l.home))
      .map((l) => ({ ...l, driver: this.driver(l.providerId) }));
  }

  /**
   * What asking for the usage told about this computer's login of a tool without a status command.
   * `new` when nobody has asked yet, or when the tool is not installed.
   */
  private asked(providerId: string): AccountStatus {
    const { error, triedAt, limits } = this.usage.note(providerId, null);
    if (
      this.usage.needsVerification(providerId, null) ||
      (error && (REFUSED.test(error) || NOBODY.test(error)))
    )
      return 'signed-out';
    return limits || (triedAt && !error?.endsWith(NOT_INSTALLED)) ? 'ready' : 'new';
  }

  /** This computer's login. A login file can be there and the provider refuse it all the same. */
  private own(account: CliAccount): CliAccount {
    const out = this.driver(account.providerId).look && this.asked(account.providerId);
    const own = this.withUsage(out === 'signed-out' ? { ...account, status: out } : account);
    // Without a key there is no usage to miss.
    return this.driver(own.providerId).byKey && own.status !== 'ready'
      ? { ...own, usageError: null }
      : own;
  }

  /** Every login that work can start on, with what its provider last said. */
  plans(): { providerId: string; accountId: number | null; limits: ProviderLimits | null }[] {
    this.followAll();
    const of = (providerId: string, accountId: number | null) => ({
      providerId,
      accountId,
      limits: this.usage.get(providerId, accountId),
    });
    return DRIVERS.flatMap((d) => {
      const own = of(d.id, null); // Asked for in any case: that is how a sign-in is noticed.
      return [
        ...(d.byKey || (d.look && this.asked(d.id) !== 'ready') ? [] : [own]),
        ...this.rows(d.id)
          .filter((r) => this.usable(r) && !this.isApiKey(r))
          .map((r) => of(d.id, r.id)),
      ];
    });
  }

  /** The owner wants to know now. An answer proves the login works; a refusal that it does not. */
  async refreshUsage(providerId: string, accountId: number | null): Promise<CliAccount> {
    const driver = this.driver(providerId);
    if (accountId !== null && this.row(accountId).provider_id !== providerId)
      throw new AccountError(400, 'That account belongs to another CLI.');
    if (accountId !== null && this.usesApiKey(accountId)) return this.check(accountId);
    await this.usage.refresh(driver.id, accountId);
    return accountId === null
      ? this.own((await this.computer(driver)).account)
      : this.account(this.row(accountId));
  }

  private async askUsage(providerId: string, accountId: number | null): Promise<Answer> {
    if (this.driver(providerId).byKey) return this.askKeyUsage(accountId);
    if (accountId !== null && this.usesApiKey(accountId)) return { error: 'It has no plan' };
    const probe = PROBES[providerId];
    if (!probe) return { error: 'This tool does not tell its plan usage' };
    const driver = this.driver(providerId);
    if (accountId !== null) {
      if (this.row(accountId).provider_id !== providerId)
        throw new AccountError(400, 'That account belongs to another CLI.');
      this.accountEnv(accountId, true); // A usage check can confirm that Google now accepts it.
    }
    const home = accountId === null ? undefined : this.homeOf(accountId).home;
    const prepared = home ? probe.inHome?.(home) : undefined;
    const log = probe.why && debugLog();
    let settle: (answer: Answer) => void = () => undefined;
    const answered = new Promise<Answer>((resolve) => (settle = resolve));
    let running: Running | null = null;
    const early: string[] = [];
    const write = (message: object) => {
      const line = JSON.stringify(message);
      if (running) running.write(line);
      else early.push(line);
    };
    const read = lines((message) => {
      const answer = probe.read(message, write);
      if (answer) settle(answer);
    });
    let seen = '';
    const receive = (chunk: string) => {
      read(chunk);
      if (!probe.stop) return;
      seen = (seen + chunk).slice(-4000);
      const error = probe.stop(seen);
      if (error) settle({ error });
    };
    try {
      running = await this.spawn(
        driver,
        [...probe.args, ...(log?.args ?? [])],
        home,
        probe.timeoutMs ?? USAGE_TIMEOUT_MS,
        receive,
        { ...probe.env, ...prepared?.env },
      );
    } catch (error) {
      prepared?.end();
      log?.end();
      if (error instanceof ResolveError) return { error: `${driver.name} ${NOT_INSTALLED}` };
      throw error;
    }
    for (const line of early) running.write(line);
    for (const message of probe.hello) write(message);
    if (probe.whole) running.end();
    void running.done.then(({ code, stdout, timedOut }) => {
      const failed = timedOut
        ? 'did not answer in time'
        : code === null
          ? NOT_INSTALLED
          : probe.whole
            ? null
            : 'closed early';
      const answer = failed
        ? { error: `${driver.name} ${failed}`, soon: timedOut && !!probe.whole }
        : probe.whole!(stdout);
      // Not the output: it may hold a sign-in link.
      if (probe.whole && 'error' in answer && !this.stopped)
        console.warn(`[usage] ${answer.error} (exit ${code}, ${stdout.length} characters)`);
      settle(answer);
    });
    let answer = await answered;
    running.kill();
    await running.done;
    prepared?.end();
    const why = log?.end();
    if (why && 'error' in answer) answer = probe.why!(why) ?? answer;
    if (accountId !== null && !this.stopped && 'error' in answer && REFUSED.test(answer.error))
      this.refused(accountId);
    if (providerId === 'codex' && 'windows' in answer && !this.stopped)
      void this.refreshCodexMeta(accountId, answer.accountPlan);
    return answer;
  }

  private async askKeyUsage(accountId: number | null): Promise<Answer> {
    if (accountId === null)
      return { error: 'OpenCode does not tell. Add its key here to see how much is used' };
    this.env(accountId);
    const answer = await (this.options.askGo ?? askGo)(await this.openKey(this.row(accountId)));
    this.noteKey(accountId, answer);
    return answer;
  }

  /** Only the provider's own no ends a key. One it could not be asked about stays as it was. */
  private noteKey(id: number, answer: GoAnswer | KeyAnswer): void {
    if (this.stopped || !this.has(id)) return;
    if (!('error' in answer)) this.update(id, { status: 'ready', reason: null, checked_at: now() });
    else if (answer.refused)
      this.update(id, { status: 'signed-out', reason: `${answer.error}.`, checked_at: now() });
    else this.update(id, { reason: `${answer.error}.`, checked_at: now() });
  }

  /** The provider turned the login down. The CLI's own status command does not notice. */
  refused(id: number): void {
    const { linked_home, secret } = this.row(id);
    // Whether it was the key is asked: OpenCode runs models of many providers.
    if (secret) {
      void this.check(id).catch((e: Error) => console.error(`[accounts] ${e.message}`));
      return;
    }
    this.update(id, {
      status: 'signed-out',
      reason: `The provider no longer accepts this login. Sign in to it again${linked_home ? ', here or in ProjectManager' : ''}.`,
      checked_at: now(),
    });
  }

  /** Reserve the row and start its CLI in one request. No unused row on an unsupported method. */
  async addAndSignIn(providerId: string, method: SignInMethod, label?: string) {
    const driver = this.driver(providerId);
    if (!driver.signIn[method])
      throw new AccountError(400, `${driver.name} does not sign in that way.`);
    const id = this.add(providerId, label).id!;
    try {
      return await this.startSignIn(id, method);
    } catch (error) {
      if (!this.stopped && this.has(id) && this.row(id).status === 'new')
        await this.dropUnfinished(driver, id);
      throw error;
    }
  }

  private async dropUnfinished(driver: AccountDriver, id: number) {
    if (existsSync(this.ownHome(driver.id, id))) await this.deleteHome(driver, id);
    if (this.stopped) return;
    this.db.prepare('DELETE FROM cli_accounts WHERE id = ?').run(id);
    this.usage.forget(driver.id, id);
    this.models.forget(driver.id, id);
  }

  async startSignIn(id: SignInTarget, method: SignInMethod): Promise<SignInState> {
    const row = typeof id === 'number' ? this.row(id) : null;
    const driver = this.driver(row?.provider_id ?? String(id).slice('computer-'.length));
    if (row?.secret) throw new AccountError(400, 'This account is a key. Give it a new one.');
    const args = driver.signIn[method];
    if (!args) throw new AccountError(400, `${driver.name} does not sign in that way.`);
    if (!row) {
      // Default login belongs to the terminal too. Never replace an existing sign-in.
      const previous = await this.computer(driver, true);
      if (previous.account.status !== 'signed-out' || previous.account.reason)
        throw new AccountError(
          409,
          "Check this computer's login first. Only a signed-out login can be connected here.",
        );
    }
    if (this.stopped) throw new AccountError(409, 'ProjectBot is shutting down.');
    if (row && this.leaving(row.id)) throw new AccountError(409, 'This account is being removed.');
    if (this.flows.get(id)?.ended === false)
      throw new AccountError(409, 'A sign-in for this account is already running.');
    if (row?.status !== 'new' && this.options.inUse?.(row?.id ?? null, driver.id))
      throw new AccountError(
        409,
        'A session is running on this account. Stop it before signing in.',
      );
    let home: string | undefined;
    if (row) {
      try {
        // A linked login is never signed in to in another program's folder.
        home = row.linked_home ? this.makeFolder(driver, row.id) : this.ownHome(driver.id, row.id);
        this.requireOwnFolder(driver.id, row.id);
        if (driver.id === 'antigravity') driver.prepareHome?.(home);
        if (!driver.logout && row.status !== 'ready') driver.forget?.(home);
      } catch {
        throw new AccountError(409, 'Could not open the account folder. Try again.');
      }
    }
    let settle = () => {};
    const flow: Flow = {
      driver,
      attempt: randomUUID(),
      submitted: false,
      adding: row?.status === 'new',
      method,
      url: null,
      code: null,
      ended: false,
      error: null,
      cancelled: false,
      settled: new Promise<void>((resolve) => (settle = resolve)),
      settle: () => settle(),
    };
    this.flows.set(id, flow);
    this.models.forget(driver.id, row?.id ?? null);
    if (row) this.update(row.id, { status: 'signing-in', reason: null });
    let output = '';
    const complete = () => {
      output = '';
      flow.ended = true;
      flow.url = null;
      flow.code = null;
      delete flow.running;
      flow.settle();
      // Keep only the result long enough for the dialog to collect it.
      setTimeout(() => {
        if (this.flows.get(id) === flow) this.flows.delete(id);
      }, SIGN_IN_TIMEOUT_MS).unref();
    };
    const failed = async (message: string) => {
      flow.error = message;
      if (this.stopped || !row || !this.has(row.id)) return;
      if (row.status === 'new' && !row.linked_home) {
        try {
          await this.dropUnfinished(driver, row.id);
          return;
        } catch {
          flow.error = 'The account folder is still in use. Remove it and try again.';
        }
      }
      this.update(row.id, {
        status: row.linked_home ? row.status : 'signed-out',
        reason: flow.error,
        linked_home: row.linked_home,
        source: row.source,
      });
      if (row.linked_home) await this.deleteHome(driver, row.id).catch(() => undefined);
    };
    try {
      flow.running = await this.spawn(
        driver,
        args,
        home,
        this.options.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS,
        (chunk) => {
          output = (output + chunk).slice(-OUTPUT_LIMIT);
          scan(flow, output, driver);
        },
      );
    } catch {
      try {
        if (row && row.status !== 'new' && !this.stopped) {
          flow.error = `Could not start ${driver.name}. Check its installation and try again.`;
          this.update(row.id, { status: row.status, reason: flow.error });
          if (row.linked_home) await this.deleteHome(driver, row.id).catch(() => undefined);
        } else
          await failed(`Could not start ${driver.name}. Check its installation and try again.`);
      } finally {
        complete();
      }
      return this.signInState(id);
    }
    if (flow.cancelled || this.stopped) flow.running.kill();
    void flow.running.done
      .then(async (result) => {
        if (this.stopped) return;
        const lastOutput = output;
        if (row) return this.finish(row, flow, result, lastOutput);
        flow.error = signInFailure(flow, result, lastOutput);
        if (flow.error) return;
        // A concurrent status read may have begun before the login completed.
        await this.reading.get(driver.id);
        if (this.stopped) return;
        this.computers.delete(driver.id);
        const { account } = await this.computer(driver, true);
        if (this.stopped) return;
        if (account.status !== 'ready') {
          flow.error = 'The CLI did not report a signed-in account. Check the login and try again.';
          return;
        }
        this.usage.reset(driver.id, null);
        this.models.forget(driver.id, null);
        this.renewed?.(driver.id, null);
      })
      .catch(() => failed('Could not check the sign-in.'))
      .finally(complete);
    return this.signInState(id);
  }

  private currentFlow(id: SignInTarget, attempt?: string) {
    const flow = this.flows.get(id);
    if (!flow)
      throw new AccountError(404, 'This sign-in has ended. Check the account and try again.');
    if (attempt !== undefined && attempt !== flow.attempt)
      throw new AccountError(409, 'A newer sign-in has started. Reopen the account to continue.');
    return flow;
  }

  signInState(id: SignInTarget, attempt?: string): SignInState {
    const {
      method,
      url,
      code,
      ended,
      error,
      attempt: token,
      adding,
      submitted,
    } = this.currentFlow(id, attempt);
    return {
      accountId: typeof id === 'number' ? id : null,
      method,
      url,
      code,
      ended,
      error,
      attempt: token,
      adding,
      submitted,
    };
  }

  /** The pasted code is a credential. It goes to the CLI's stdin only. */
  submitCode(id: SignInTarget, code: string, attempt?: string): void {
    const flow = this.currentFlow(id, attempt);
    if (!flow.driver.pasteCode)
      throw new AccountError(400, `${flow.driver.name} does not take a code here.`);
    if (!flow.running || flow.ended || flow.cancelled || flow.submitted)
      throw new AccountError(409, 'No sign-in is waiting for a code.');
    flow.submitted = true;
    flow.running.write(code.trim().replace(/[\r\n]+/g, ''));
  }

  async cancelSignIn(id: SignInTarget, attempt?: string): Promise<void> {
    const flow = this.flows.get(id);
    if (!flow || flow.ended) return;
    if (attempt !== undefined && flow.attempt !== attempt) return;
    flow.cancelled = true;
    flow.running?.kill();
    await flow.settled;
  }
  async check(id: number): Promise<CliAccount> {
    const row = this.row(id);
    if (this.flows.get(id)?.ended === false || this.leaving(id)) return this.account(row);
    await this.verify(row);
    if (
      row.provider_id === 'antigravity' &&
      !row.secret &&
      !this.stopped &&
      this.row(id).status === 'ready'
    ) {
      // A signed-out row can have a cached failure from before its login was checked.
      if (row.status !== 'ready') this.usage.reset(row.provider_id, id, googleRefused(row.reason));
      if (this.usage.needsVerification(row.provider_id, id))
        return this.refreshUsage(row.provider_id, id);
    }
    return this.account(this.row(id));
  }

  async checkComputer(providerId: string): Promise<CliAccount> {
    const { account } = await this.computer(this.driver(providerId), true);
    if (needsCodexWorkspace(account)) await this.refreshCodexMeta(null);
    return account;
  }

  /** Signs out the default CLI login (shared with a terminal CLI using the same home folder). */
  async disconnectComputer(providerId: string): Promise<CliAccount> {
    const driver = this.driver(providerId);
    if (
      this.options.inUse?.(null, providerId) ||
      this.flows.get(`computer-${providerId}`)?.ended === false
    )
      throw new AccountError(409, "A session is running on this computer's login. Stop it first.");
    if (driver.logout) {
      const result = await this.command(driver, driver.logout);
      if ('failed' in result) throw new AccountError(409, result.failed);
      if (result.code !== 0)
        throw new AccountError(409, `Could not disconnect ${driver.name} (exit ${result.code}).`);
    } else if (driver.id === 'grok') {
      driver.forget?.(grokHome());
    } else if (driver.id === 'antigravity') {
      rmSync(path.join(os.homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), {
        force: true,
      });
    } else {
      throw new AccountError(400, `${driver.name} cannot be disconnected here.`);
    }
    this.usage.reset(driver.id, null);
    this.models.forget(driver.id, null);
    this.computers.delete(driver.id);
    return (await this.computer(driver, true)).account;
  }

  leaving(id: number): boolean {
    return this.pendingRemoval.has(id) || this.removing.has(id);
  }

  /** The owner can opt into waiting. A plain delete still refuses a login that is in use. */
  async removeWhenIdle(id: number): Promise<boolean> {
    if (this.pendingRemoval.has(id)) return true;
    if (this.removing.has(id)) throw new AccountError(409, 'This account is being removed.');
    const provider = this.row(id).provider_id;
    if (!this.options.inUse?.(id, provider)) {
      await this.remove(id);
      return false;
    }
    this.removalErrors.delete(id);
    this.pendingRemoval.set(id, { provider });
    this.scheduleRemovals();
    return true;
  }

  cancelRemoval(id: number): void {
    const entry = this.pendingRemoval.get(id);
    if (!entry) throw new AccountError(409, 'This removal is no longer waiting.');
    this.pendingRemoval.delete(id);
    this.poolChanged?.(entry.provider, id);
  }

  cancelPendingRemovals(): void {
    clearTimeout(this.removalTimer);
    this.removalTimer = undefined;
    this.pendingRemoval.clear();
  }

  private scheduleRemovals() {
    if (this.stopped || !this.pendingRemoval.size || this.removalTimer) return;
    this.removalTimer = setTimeout(() => {
      void this.finishRemovals().finally(() => {
        this.removalTimer = undefined;
        this.scheduleRemovals();
      });
    }, 1000);
    this.removalTimer.unref();
  }

  private async finishRemovals(): Promise<void> {
    for (const [id, entry] of [...this.pendingRemoval]) {
      if (this.stopped || this.pendingRemoval.get(id) !== entry) continue;
      try {
        await this.options.releaseIdle?.(id);
        // A cancellation, a restart or another request can arrive while an idle CLI closes.
        if (this.stopped || this.pendingRemoval.get(id) !== entry) continue;
        if (this.options.inUse?.(id, entry.provider)) continue;
        this.pendingRemoval.delete(id);
        await this.remove(id);
      } catch (error) {
        if (this.stopped || (this.pendingRemoval.has(id) && this.pendingRemoval.get(id) !== entry))
          continue;
        this.pendingRemoval.delete(id);
        if (!(error instanceof AccountError)) console.error('[accounts] Pending removal failed.');
        this.removalErrors.set(
          id,
          error instanceof AccountError
            ? error.message
            : 'Could not remove this account. Try again.',
        );
      }
    }
  }

  async remove(id: number): Promise<void> {
    const row = this.row(id);
    const driver = this.driver(row.provider_id);
    const refuseInUse = () => {
      if (this.options.inUse?.(id, driver.id))
        throw new AccountError(409, 'A session is running on this account. Stop it first.');
    };
    refuseInUse();
    if (this.leaving(id)) throw new AccountError(409, 'This account is being removed.');
    this.removing.add(id);
    this.removalErrors.delete(id);
    try {
      await this.cancelSignIn(id);
      if (!this.has(id)) return;
      const home = this.ownHome(driver.id, id);
      // A linked login is only let go of: its folder is another program's.
      if (!row.linked_home && existsSync(home)) {
        // Before the logout too: a link here could sign out whatever it points at.
        this.requireOwnFolder(driver.id, id);
        // A missing or failing CLI must not keep the account: deleting the folder follows.
        if (driver.logout && !row.secret) await this.command(driver, driver.logout, home);
        // From here the login may be gone, so a removal that stops short must not leave it ready.
        this.update(id, { status: 'signed-out', reason: 'Removal did not finish.' });
        refuseInUse();
        await this.deleteHome(driver, id);
      }
      if (row.source && isKept(driver.id)) dropCopy(this.dataDir, driver.id, row.source);
      this.db.exec('SAVEPOINT remove_login');
      try {
        this.options.releasePins?.(id, driver.id);
        this.saveMembership(driver.id, id, true);
        if (getSetting<number>(this.db, firstLogin(driver.id)) === id)
          deleteSetting(this.db, firstLogin(driver.id));
        this.db.prepare('DELETE FROM cli_accounts WHERE id = ?').run(id);
        this.db.exec('RELEASE remove_login');
      } catch (error) {
        this.db.exec('ROLLBACK TO remove_login; RELEASE remove_login');
        throw error;
      }
      this.models.forget(driver.id, id);
      this.flows.delete(id);
      this.nextWorkspaceCheck.delete(id);
      this.usage.forget(driver.id, id);
      this.poolChanged?.(driver.id);
    } finally {
      this.removing.delete(id);
    }
  }

  private async deleteHome(driver: AccountDriver, id: number): Promise<void> {
    this.requireOwnFolder(driver.id, id);
    try {
      await rm(this.ownHome(driver.id, id), {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
    } catch (error) {
      console.error('[accounts] could not delete a home folder:', (error as Error).message);
      throw new AccountError(409, 'The account folder is still in use. Try again.');
    }
  }

  /** From now on this one is filled first. */
  use(providerId: string, id: number | null | 'auto'): void {
    const driver = this.driver(providerId);
    if (!this.pool(driver.id) || this.poolMode(driver.id) !== 'order')
      throw new AccountError(409, 'Turn on Pool accounts with Fill first to choose one.');
    if (id === 'auto') return deleteSetting(this.db, firstLogin(driver.id));
    const member = this.members(driver.id).find((m) => m.id === id);
    if (!member) throw new AccountError(409, 'This account is not in the pool.');
    if (member.room !== null && member.room <= 0)
      throw new AccountError(409, 'This account is nearly at its limit.');
    setSetting(this.db, firstLogin(driver.id), id ?? COMPUTER);
  }

  setPool(providerId: string, on: boolean): void {
    const driver = this.driver(providerId);
    if (on && driver.noPool) throw new AccountError(409, driver.noPool);
    if (!on || !this.pool(driver.id)) {
      deleteSetting(this.db, `accounts-pool-mode-${driver.id}`);
      deleteSetting(this.db, leftOutKey(driver.id));
      deleteSetting(this.db, firstLogin(driver.id));
      deleteSetting(this.db, `accounts-filling-${driver.id}`);
    }
    setSetting(this.db, `accounts-pool-${driver.id}`, on);
    this.poolChanged?.(driver.id);
  }

  setPoolMode(providerId: string, mode: PoolMode): void {
    const driver = this.driver(providerId);
    if (mode === 'spread' && driver.noPool) throw new AccountError(400, driver.noPool);
    if (!this.pool(driver.id)) throw new AccountError(409, 'Turn on Pool accounts first.');
    if (mode === 'spread') deleteSetting(this.db, firstLogin(driver.id));
    setSetting(this.db, `accounts-pool-mode-${driver.id}`, mode);
  }

  /** Change only this login. Two Settings tabs must not overwrite one another's choices. */
  setPoolMember(providerId: string, id: number | null, included: boolean): void {
    const driver = this.driver(providerId);
    if (!this.pool(driver.id)) throw new AccountError(409, 'Turn on Pool accounts first.');
    if (id !== null) {
      if (this.leaving(id)) throw new AccountError(409, 'This account is being removed.');
      const row = this.row(id);
      if (row.provider_id !== providerId || this.isApiKey(row))
        throw new AccountError(400, 'This account cannot join this pool.');
    }
    this.saveMembership(driver.id, id, included);
    if (!included && getSetting<number>(this.db, firstLogin(driver.id)) === (id ?? COMPUTER))
      deleteSetting(this.db, firstLogin(driver.id));
    if (included) this.poolChanged?.(driver.id);
  }

  private leftOut(providerId: string) {
    return new Set(getSetting<(number | null)[]>(this.db, leftOutKey(providerId)) ?? []);
  }

  private saveMembership(providerId: string, id: number | null, included: boolean): void {
    const leftOut = this.leftOut(providerId);
    if (included && !leftOut.has(id)) return;
    if (!included && leftOut.has(id)) return;
    if (included) leftOut.delete(id);
    else leftOut.add(id);
    if (leftOut.size) setSetting(this.db, leftOutKey(providerId), [...leftOut]);
    else deleteSetting(this.db, leftOutKey(providerId));
  }

  /** What a session needs in its environment to run on an account. */
  env(accountId: number | null): Record<string, string> {
    if (accountId === null) return {};
    return this.accountEnv(accountId, false);
  }

  private accountEnv(accountId: number, checking: boolean): Record<string, string> {
    this.followAll(this.row(accountId).provider_id);
    const row = this.row(accountId);
    const driver = this.driver(row.provider_id);
    if (this.leaving(accountId)) throw new AccountError(409, 'This account is being removed.');
    if (!checking && this.usage.needsVerification(row.provider_id, accountId))
      throw new AccountError(409, 'Verify this account with Google first.');
    if (row.status !== 'ready')
      throw new AccountError(409, `The account "${row.label}" is not signed in.`);
    if (this.isComputers(row)) throw new AccountError(409, `"${row.label}" ${COMPUTERS_NOW}`);
    if (this.missingLinked(row))
      throw new AccountError(409, `The account "${row.label}" is missing its linked folder.`);
    return driver.env(this.home(driver.id, row.id));
  }

  /** The same for a session that goes on: where its login is now, whatever its state. */
  homeEnv(accountId: number): Record<string, string> {
    const { providerId, home } = this.homeOf(accountId);
    return this.driver(providerId).env(home);
  }

  /** Where an account's conversations are, whether or not it is signed in just now. */
  homeOf(accountId: number): { providerId: string; name: string; home: string } {
    const row = this.row(accountId);
    return {
      providerId: row.provider_id,
      name: row.label,
      home: this.home(row.provider_id, row.id),
    };
  }

  /** Variables a session on this account must not inherit: they would win over its login. */
  overrides(accountId: number): string[] {
    return this.driver(this.row(accountId).provider_id).overrides;
  }

  private isComputers(row: Row): boolean {
    return !!row.linked_home && isComputersOwn(row.provider_id, row.linked_home);
  }

  private missingLinked(row: Row): boolean {
    return !!row.linked_home && !existsSync(row.linked_home);
  }

  private usable(row: Row): boolean {
    return (
      row.status === 'ready' &&
      !this.usage.needsVerification(row.provider_id, row.id) &&
      !this.leaving(row.id) &&
      !this.isComputers(row) &&
      !this.missingLinked(row)
    );
  }

  private members(providerId: string) {
    this.followAll(providerId);
    const leftOut = this.leftOut(providerId);
    const now = Date.now();
    const member = (id: number | null, plan?: string | null) =>
      poolMember(id, providerId, plan, this.usage.get(providerId, id), now);
    const added = this.rows(providerId)
      .filter((row) => !leftOut.has(row.id) && this.usable(row) && !this.isApiKey(row))
      .map((row) => member(row.id, row.plan));
    const computer = this.computers.get(providerId)?.account;
    if (
      !leftOut.has(null) &&
      computer?.status !== 'signed-out' &&
      (!this.driver(providerId).look || this.asked(providerId) !== 'signed-out') &&
      !computer?.apiKey &&
      this.flows.get(`computer-${providerId}`)?.ended !== false
    )
      added.unshift(member(null, computer?.plan));
    return added;
  }

  /** The catalog and unpinned Go turns must use the same login outside a pool. */
  private savedGoLogin(provider: string) {
    return this.rows(provider).find((row) => this.usable(row))?.id;
  }

  /** Rank new work and continuing turns together. The owner's Use first choice is the only override. */
  inTurn(
    providerId: string,
    turn: PoolTurn & { avoid?: (id: number | null) => boolean } = {},
  ): (number | null)[] {
    const driver = DRIVERS.find((d) => d.id === providerId);
    if (!driver) return [null];
    if (!this.pool(providerId)) {
      // Use the same saved Go login as modelsFor. An explicit computer pin
      // bypasses this path, as do OpenCode models from other providers.
      if (driver.byKey && (!turn.model || planCounts(providerId, turn.model))) {
        const saved = this.savedGoLogin(providerId);
        if (saved !== undefined) return turn.avoid?.(saved) ? [] : [saved];
      }
      return [null];
    }
    const members = this.members(providerId);
    const matching = turn.model
      ? this.models.matching(
          providerId,
          [
            null,
            ...this.rows(providerId)
              .filter((row) => !this.isApiKey(row))
              .map((row) => row.id),
          ],
          turn.model,
          turn.reasoningEffort,
        )
      : null;
    const mode = this.poolMode(providerId);
    const assigned = new Map<number | null, number>();
    let preferred: number | null | undefined;
    if (mode === 'spread') {
      for (const { providerId: provider, id, botId } of this.options.uses?.() ?? []) {
        if (provider !== providerId || (turn.movingBot !== undefined && turn.movingBot === botId))
          continue;
        assigned.set(id, (assigned.get(id) ?? 0) + 1);
      }
    } else {
      const saved = getSetting<number>(this.db, firstLogin(providerId));
      if (saved !== null) {
        const chosen = members.find((m) => m.id === (saved === COMPUTER ? null : saved));
        if (chosen && (chosen.room === null || chosen.room > 0)) preferred = chosen.id;
        // Waiting for a removal temporarily hides a member. The owner can still cancel.
        else if (!this.leaving(saved)) deleteSetting(this.db, firstLogin(providerId));
      }
    }
    return poolOrder(
      members.filter((m) => (!matching || matching.has(m.id)) && !turn.avoid?.(m.id)),
      mode,
      turn,
      assigned,
      preferred,
    );
  }

  /** Null is the computer login. An empty pool has no login, even when the computer is signed in. */
  pick(
    providerId: string,
    choice: PoolTurn & {
      pinned?: number | 'computer' | null;
      avoid?: (id: number | null) => boolean;
    } = {},
  ): number | null | undefined {
    const driver = this.driver(providerId);
    const { pinned } = choice;
    if (pinned === 'computer') return null;
    if (pinned !== undefined && pinned !== null) return this.leaving(pinned) ? undefined : pinned;
    return this.inTurn(driver.id, choice)[0];
  }

  stop(): void {
    this.stopped = true;
    this.cancelPendingRemovals();
    this.models.stop();
    this.usage.stop();
    for (const child of this.children) child.kill();
  }

  /** Called after verification. Null means only the default login was renewed. */
  renewed?: (providerId: string, id: number | null) => void;
  /** Reconsider waiting turns without wiping any provider refusals. */
  poolChanged?: (providerId: string, restored?: number) => void;
  /** Reconsider waiting turns when a login reports fresh quota. */
  usageChanged?: (providerId: string, id: number | null) => void;
  /** When each was, since this start of the app. */
  private readonly renewals = new Map<number, number>();
  private wasRenewed(providerId: string, id: number): void {
    this.models.forget(providerId, id);
    this.renewals.set(id, Date.now());
    this.renewed?.(providerId, id);
  }
  /** Another one after every renewal: a CLI that runs still has the old one. */
  mark(id: number | null): string {
    const at = id === null ? undefined : this.renewals.get(id);
    return at === undefined ? '' : `login:${at}`;
  }

  private async finish(
    old: Row,
    flow: Flow,
    result: { code: number | null; timedOut: boolean },
    output = '',
  ): Promise<void> {
    // The database may already be closed.
    if (this.stopped) return;
    const { id, status: before, linked_home } = old;
    const wasNew = before === 'new';
    const allowDefault = !wasNew && this.isComputers(old);
    const driver = this.driver(old.provider_id);
    const failure = signInFailure(flow, result, output);
    if (failure) {
      flow.error = failure;
      if (wasNew && !linked_home) return this.dropUnfinished(driver, id);
      this.update(id, { status: before, reason: failure });
      if (linked_home) return this.deleteHome(driver, id).catch(() => undefined);
      // Signing in again may have ended the old login, so ask rather than assume.
      if (before === 'ready') await this.verify(this.row(id));
      return;
    }
    // From here it is a login of its own, whatever folder or copy it came from.
    this.update(id, { linked_home: null, source: null });
    await this.verify({ ...this.row(id), status: wasNew ? 'new' : 'signed-out' }, { allowDefault });
    if (this.stopped) return;
    if (flow.cancelled && wasNew && !linked_home) {
      flow.error = 'The sign-in was cancelled.';
      return this.dropUnfinished(driver, id);
    }
    const row = this.row(id);
    if (row.status === 'ready') {
      const verifyAgain =
        driver.id === 'antigravity' &&
        old.identity_hash === row.identity_hash &&
        (googleRefused(old.reason) || this.usage.needsVerification(driver.id, id));
      this.usage.reset(driver.id, id, verifyAgain);
      return this.wasRenewed(driver.id, id);
    }
    flow.error = row.reason ?? 'The CLI did not report a signed-in account.';
    if (wasNew && !linked_home) return this.dropUnfinished(driver, id);
    if (!linked_home || this.stopped) return;
    // It did not take: back to the login in ProjectManager's folder.
    this.update(id, {
      linked_home,
      status: before,
      reason: flow.error,
      identity_hash: old.identity_hash,
      email_hint: old.email_hint,
    });
    await this.deleteHome(driver, id).catch(() => undefined);
  }

  /** Asks the CLI who is signed in to an added home and records the answer. */
  private async verify(row: Row, options: { allowDefault?: boolean } = {}): Promise<void> {
    const driver = this.driver(row.provider_id);
    if (row.secret) return this.noteKey(row.id, await this.askKey(driver, await this.openKey(row)));
    const home = this.home(driver.id, row.id);
    const reading = await this.read(driver, home);
    if (this.stopped) return;
    if ('failed' in reading) {
      this.update(row.id, { status: row.status, reason: reading.failed, checked_at: now() });
      return;
    }
    if (!reading.signedIn) {
      const copy = row.source && driver.id === 'grok';
      this.update(row.id, {
        status: row.status === 'new' && !copy ? 'new' : 'signed-out',
        ...(copy
          ? {
              reason: OLD_COPY,
              email_hint: reading.email ?? row.email_hint,
              identity_hash: identityOf(reading) ?? row.identity_hash,
            }
          : {}),
        checked_at: now(),
      });
      return;
    }
    // A CLI that never ran in a linked folder may not know the name the other program saved.
    if (row.linked_home) {
      const linked = aboutLogin(driver.id, row.linked_home);
      reading.email ??= linked?.email ?? undefined;
      if (driver.id === 'codex') reading.plan ??= planWords(linked?.plan) ?? undefined;
    }
    const identity = identityOf(reading);
    if (row.identity_hash !== identity || row.plan !== (reading.plan ?? null))
      this.models.forget(driver.id, row.id);
    if (!identity) {
      this.update(row.id, {
        status: 'signed-out',
        reason: 'The CLI did not say which account signed in, so it cannot be used.',
        checked_at: now(),
      });
      return;
    }
    const team =
      driver.id === 'codex'
        ? await this.resolveCodexTeam(
            home,
            reading.plan,
            reading.team,
            identity === row.identity_hash ? row.team : null,
            reading.org,
          )
        : (reading.team ?? null);
    if (this.stopped) return;
    // An account that already held this login (or converted from a shared default login) may renew it.
    const computer =
      identity === row.identity_hash || this.isComputers(row) || options.allowDefault
        ? null
        : (await this.computer(driver, true)).identity;
    if (this.stopped) return;
    // No await from here to the update, so two sign-ins finishing together cannot both pass.
    const others = this.rows(driver.id).filter(
      (other) => other.id !== row.id && other.identity_hash === identity,
    );
    const connected = others.find((other) => other.status === 'ready')?.label;
    // A new login must not take over an expired one. Pinned bots keep the original id.
    // If two old rows already shared a login, either can renew it until one is ready.
    const previous = identity !== row.identity_hash ? others[0] : undefined;
    if (computer === identity || connected || previous) {
      const name =
        previous &&
        (previous.label.includes('@') ? `account #${previous.id}` : `"${previous.label}"`);
      this.update(row.id, {
        status: 'signed-out',
        reason:
          computer === identity
            ? 'This login is already connected on this computer. Sign in with a different one.'
            : connected
              ? `This login is already connected as "${connected}". Sign in with a different one.`
              : `This login belongs to ${name}. Sign in again on that account to keep its bots and chats.`,
        checked_at: now(),
      });
      if (row.linked_home) return;
      this.requireOwnFolder(driver.id, row.id);
      if (driver.logout) await this.command(driver, driver.logout, home);
      else driver.forget?.(home);
      return;
    }
    this.update(row.id, {
      status: 'ready',
      identity_hash: identity,
      email_hint: reading.email ?? null,
      plan: reading.plan ?? null,
      team,
      reason: null,
      checked_at: now(),
    });
  }

  private computer(driver: AccountDriver, fresh = false): Promise<Computer> {
    const known = this.computers.get(driver.id);
    if (!fresh && known && Date.now() - known.at < COMPUTER_TTL_MS) return Promise.resolve(known);
    let pending = this.reading.get(driver.id);
    if (!pending) {
      pending = this.read(driver)
        .then((reading) => {
          const last = this.computers.get(driver.id);
          const failed = 'failed' in reading ? reading.failed : null;
          const ok = 'failed' in reading ? null : reading;
          const sameWorkspace =
            driver.id === 'codex' &&
            ok?.signedIn &&
            last?.identity &&
            identityOf(ok) === last.identity &&
            (!ok.plan || isSharedPlan(ok.plan));
          const team =
            sameWorkspace && last?.account.team && !isFallbackTeam(last.account.team)
              ? last.account.team
              : ok
                ? (ok.team ?? null)
                : (last?.account.team ?? null);
          // A read that failed says nothing about the login, so the last answer stands. With
          // none yet, "new" means not known.
          const computer: Computer = {
            at: Date.now(),
            identity: ok ? (ok.signedIn ? identityOf(ok) : null) : (last?.identity ?? null),
            account: {
              id: null,
              providerId: driver.id,
              label: ok
                ? (ok.signedIn && ok.email) || COMPUTER_LABEL
                : (last?.account.label ?? COMPUTER_LABEL),
              email: ok ? (ok.email ?? null) : (last?.account.email ?? null),
              plan: ok ? (ok.signedIn && ok.plan) || null : (last?.account.plan ?? null),
              team,
              status: ok ? (ok.signedIn ? 'ready' : 'signed-out') : (last?.account.status ?? 'new'),
              reason: failed ?? (ok && !ok.signedIn ? (driver.without ?? null) : null),
              checkedAt: now(),
              linked: false,
              copied: false,
              usage: null,
              usageError: null,
            },
          };
          if (
            !this.stopped &&
            last &&
            (last.identity !== computer.identity || last.account.plan !== computer.account.plan)
          )
            this.models.forget(driver.id, null);
          if (driver.id === 'codex' && last?.identity !== computer.identity)
            this.nextWorkspaceCheck.delete(null);
          this.computers.set(driver.id, computer);
          return computer;
        })
        .finally(() => this.reading.delete(driver.id));
      this.reading.set(driver.id, pending);
    }
    return pending;
  }

  private async read(driver: AccountDriver, home?: string): Promise<Reading> {
    if (!driver.status) {
      const look = home ? undefined : this.options.look?.[driver.id];
      return look ? look() : driver.look!(home);
    }
    if (driver.id === 'muse') {
      // Usage has no identity and can be offline. The usage book checks the plan separately.
      const account = await readMuse('account/read', ([, ...args], timeout, read) =>
        this.spawn(driver, args, home, timeout, read),
      ).catch(() => null);
      if (
        account?.state === 'loggedOut' ||
        account?.state === 'envKey' ||
        account?.state === 'apiKey'
      )
        return { signedIn: false };
      if (account?.state === 'accountLogin') {
        const label = typeof account.label === 'string' ? account.label.trim() : '';
        if (label || !home) return { signedIn: true, museLabel: label };
      }
      // Older hosts can still show the computer's login. A saved login needs an identity.
      if (home)
        return {
          failed:
            'Muse could not identify the signed-in account. Check your Muse version and sign in again.',
        };
    }
    const result = await this.command(driver, driver.status, home);
    if ('failed' in result) return result;
    return driver.read(result, home) ?? { failed: `Could not check the ${driver.name} login.` };
  }

  private async command(
    driver: AccountDriver,
    args: string[],
    home?: string,
  ): Promise<{ code: number; stdout: string } | { failed: string }> {
    try {
      const running = await this.spawn(driver, args, home, COMMAND_TIMEOUT_MS);
      const { code, stdout, timedOut } = await running.done;
      if (timedOut) return { failed: `${driver.name} did not answer in time.` };
      if (code === null) return { failed: `Could not run ${driver.command}.` };
      return { code, stdout };
    } catch (error) {
      // Resolving the command failed; the message names the command only.
      return { failed: (error as Error).message };
    }
  }

  private async spawn(
    driver: AccountDriver,
    args: string[],
    home: string | undefined,
    timeoutMs: number,
    onOutput?: (chunk: string) => void,
    more: Record<string, string> = {},
  ): Promise<Running> {
    if (this.stopped) throw new Error('ProjectBot is shutting down.');
    const env = processEnv();
    const dropped = ['PM_BOARD_TOKEN', ...(home ? driver.overrides : [])];
    // Windows variable names ignore case.
    for (const name of Object.keys(env)) if (dropped.includes(name.toUpperCase())) delete env[name];
    Object.assign(env, home ? driver.env(home) : {}, more);
    const command = [
      ...(this.options.commands?.[driver.id] ?? [driver.command]),
      ...(home && !(driver.id === 'codex' && more.CODEX_API_KEY) ? driver.args(home, args) : args),
    ];
    const running = await run(command, env, timeoutMs, onOutput);
    this.children.add(running);
    void running.done.then(() => this.children.delete(running));
    if (this.stopped) running.kill();
    return running;
  }

  /** Refuses to act on anything that is not this account's real folder inside the accounts root. */
  private requireOwnFolder(providerId: string, id: number): void {
    const home = this.ownHome(providerId, id);
    const expected = path.join(realpathSync.native(this.root), providerId, String(id));
    if (lstatSync(home).isSymbolicLink() || realpathSync.native(home) !== expected)
      throw new AccountError(409, 'The account folder is a link, so it was left alone.');
  }

  private home(providerId: string, id: number): string {
    const linked = (
      this.db.prepare('SELECT linked_home FROM cli_accounts WHERE id = ?').get(id) as
        Pick<Row, 'linked_home'> | undefined
    )?.linked_home;
    return linked ?? this.ownHome(providerId, id);
  }

  private ownHome(providerId: string, id: number): string {
    return path.join(this.root, providerId, String(id));
  }

  private driver(providerId: string): AccountDriver {
    const driver = DRIVERS.find((d) => d.id === providerId);
    if (!driver) throw new AccountError(400, 'Accounts are not available for this CLI.');
    return driver;
  }

  private pool(providerId: string): boolean {
    if (this.driver(providerId).noPool) return false;
    return getSetting<boolean>(this.db, `accounts-pool-${providerId}`) === true;
  }

  private poolMode(providerId: string): PoolMode {
    if (!this.pool(providerId)) return 'order';
    return getSetting<string>(this.db, `accounts-pool-mode-${providerId}`) === 'spread'
      ? 'spread'
      : 'order';
  }

  private has(id: number): boolean {
    return !!this.db.prepare('SELECT 1 FROM cli_accounts WHERE id = ?').get(id);
  }

  private row(id: number): Row {
    const row = this.db.prepare('SELECT * FROM cli_accounts WHERE id = ?').get(id) as
      Row | undefined;
    if (!row) throw new AccountError(404, 'Account not found.');
    return row;
  }

  private rows(providerId: string): Row[] {
    return this.db
      .prepare('SELECT * FROM cli_accounts WHERE provider_id = ? ORDER BY position, id')
      .all(providerId) as unknown as Row[];
  }

  private update(id: number, fields: Partial<Omit<Row, 'id' | 'provider_id' | 'label'>>): void {
    const names = Object.keys(fields) as (keyof typeof fields)[];
    this.db
      .prepare(`UPDATE cli_accounts SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`)
      .run(...names.map((n) => fields[n] ?? null), id);
  }

  private withUsage(account: CliAccount): CliAccount {
    const { providerId, id } = account;
    // A signed-out added account cannot answer. Asking would cache a failure across Check it now.
    const usage =
      id === null || account.status === 'ready'
        ? this.usage.get(providerId, id)
        : this.usage.note(providerId, id).limits;
    const verificationRequired =
      providerId === 'antigravity' &&
      ((account.status === 'signed-out' && googleRefused(account.reason)) ||
        ((account.status === 'ready' || id === null) &&
          this.usage.needsVerification(providerId, id)));
    const plan = usage?.accountPlan ?? account.plan;
    return {
      ...account,
      plan,
      team: account.providerId === 'codex' && plan && !isSharedPlan(plan) ? null : account.team,
      usage: verificationRequired ? null : usage,
      usageError: this.usage.note(providerId, id).error,
      ...(this.usage.pending(providerId, id) && { usagePending: true }),
      ...(verificationRequired && {
        status: 'signed-out',
        verificationRequired: true,
        reason: 'Verify this account with Google, then check it again.',
      }),
    };
  }

  private account(row: Row): CliAccount {
    const removal = this.pendingRemoval.has(row.id)
      ? 'waiting'
      : this.removing.has(row.id)
        ? 'removing'
        : undefined;
    const missing = this.missingLinked(row) && !this.isApiKey(row);
    const account: CliAccount = {
      id: row.id,
      providerId: row.provider_id,
      label: row.label,
      email: row.email_hint,
      plan: row.plan,
      team: row.team,
      status: missing ? 'signed-out' : row.status,
      ...(removal && { removal }),
      reason:
        this.removalErrors.get(row.id) ??
        (this.isComputers(row)
          ? `It ${COMPUTERS_NOW}`
          : missing
            ? 'Its linked folder is no longer on this computer. Remove it or sign in here.'
            : row.reason),
      checkedAt: row.checked_at,
      linked: !!row.linked_home,
      copied: !!row.source && row.provider_id === 'grok',
      usage: null,
      usageError: null,
    };
    // It has no plan to use up, or its linked folder is gone so old readings are stale.
    if (this.isApiKey(row)) return { ...account, apiKey: true };
    if (missing || removal) return account;
    return this.withUsage(account);
  }
}
