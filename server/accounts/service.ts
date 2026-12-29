// Several logins per CLI, each in its own home folder. The CLI's own commands sign in, renew and sign
// out; ProjectBot never renews or prints a token. The only login it writes into a home is a copy of
// one that ProjectManager saved (kept.ts).

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { ProviderLimits } from '../../shared/limits.js';
import type {
  AccountStatus,
  CliAccount,
  FoundLogins,
  PoolMode,
  ProviderAccounts,
  SignInMethod,
  SignInState,
} from '../../shared/accounts.js';
import { processEnv } from '../agents/proc.js';
import type { Db } from '../db.js';
import { forgetModels } from '../agents/models.js';
import { getSetting, setSetting } from '../store.js';
import type { VaultKey } from '../vault/key.js';
import { aboutLogin, defaultFoundFolder, findLogins, isComputersOwn } from './found.js';
import { ResolveError } from '../agents/resolve.js';
import { type Answer, lines, PROBES } from './probe.js';
import { dropCopy, follow, isKept, type KeptLogin, keptLogins, seed } from './kept.js';
import { debugLog } from './whyNot.js';
import { RESET_GRACE_MS, UsageBook, type UsageNote } from './usage.js';
import { DRIVERS, type AccountDriver, type LoginReading } from './drivers.js';
import { run, type Running } from './process.js';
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
const COMPUTER_LABEL = 'This computer';
const COMPUTERS_NOW = 'is the login this computer uses now. Choose "This computer".';

export class AccountError extends Error {
  constructor(
    public status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

/** Percent left at which new work goes to the next login of a pool. */
const NEAR_LEFT = 5;
/** The computer's own login in a setting, where null is no choice. */
const COMPUTER = 0;

export interface AccountOptions {
  /** True while a session runs on the account. */
  inUse?: (id: number) => boolean;
  /** How many bots have the tool as a model or a backup. */
  bots?: (providerId: string) => number;
  /** The bots that a login is chosen for or that run on it. Null: the computer's own login. */
  uses?: () => { providerId: string; id: number | null; bot: string }[];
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

/** Addresses were saved as "a***@example.com" once (until PM-1749). */
const SHORTENED = /^.\*{3}@/;

/** Nothing to compare without an email, and hashing a blank would make unknown logins "equal". */
function identityOf(reading: LoginReading): string | null {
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
  private readonly flows = new Map<number, Flow>();
  private readonly removing = new Set<number>();
  private readonly computers = new Map<string, Computer>();
  private readonly reading = new Map<string, Promise<Computer>>();
  private readonly children = new Set<Running>();
  private stopped = false;
  readonly usage: UsageBook;

  private addresses: Promise<void> | null = null;
  private homes: Promise<void> | null = null;

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly options: AccountOptions = {},
  ) {
    this.root = path.resolve(dataDir, 'accounts');
    this.usage = new UsageBook((providerId, accountId) => this.askUsage(providerId, accountId), {
      load: () => getSetting<Record<string, UsageNote>>(db, USAGE_SETTING) ?? {},
      save: (notes) => {
        if (!this.stopped) setSetting(db, USAGE_SETTING, notes);
      },
    });
    // Their processes ended with the server that started them.
    db.prepare(
      "UPDATE cli_accounts SET status = 'signed-out', reason = 'The sign-in was interrupted.' WHERE status = 'signing-in'",
    ).run();
  }

  /** Reads what rows of before lack (whole addresses, plan and team), without holding anything up. */
  private async wholeAddresses(): Promise<void> {
    for (const row of DRIVERS.flatMap((d) => this.rows(d.id))) {
      if (this.stopped) return;
      // A key has no login address. A status command could recreate its home after removal.
      if (row.secret) continue;
      const short = SHORTENED.test(row.email_hint ?? '');
      const driver = this.driver(row.provider_id);
      if (!short && (driver.look || row.plan || row.team || row.status !== 'ready')) continue;
      let email = (row.linked_home && aboutLogin(driver.id, row.linked_home)?.email) || undefined;
      const now: Partial<Row> = {};
      if (row.status === 'ready') {
        const reading = await this.read(driver, this.home(driver.id, row.id));
        // Only of the login that was saved: another one is for `verify` to judge.
        if (!('failed' in reading) && identityOf(reading) === row.identity_hash) {
          email ??= reading.email;
          now.plan = reading.plan ?? null;
          now.team = reading.team ?? null;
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
      drivers.map(async (driver) => ({
        providerId: driver.id,
        name: driver.name,
        pool: this.pool(driver.id),
        poolMode: this.poolMode(driver.id),
        bots: this.options.bots?.(driver.id) ?? 0,
        noPool: driver.noPool ?? null,
        pasteCode: driver.pasteCode,
        ...(driver.byKey ? { byKey: true } : {}),
        ...(API_KEYS[driver.id] ? { takesKey: true } : {}),
        methods: Object.keys(driver.signIn) as SignInMethod[],
        accounts: this.withUses(driver.id, [
          this.own((await this.computer(driver)).account),
          ...this.rows(driver.id).map((row) => this.account(row)),
        ]),
      })),
    );
  }

  /** Which one new work goes to, and whose they are. */
  private withUses(providerId: string, accounts: CliAccount[]): CliAccount[] {
    const [first] = this.inTurn(providerId);
    const uses = this.options.uses?.() ?? [];
    return accounts.map((a) => ({
      ...a,
      inUse: a.id === first && a.status === 'ready',
      usedBy: uses.filter((u) => u.providerId === providerId && u.id === a.id).map((u) => u.bot),
    }));
  }

  /** "Account 2" for the first added one: the computer's own login is the first. */
  private nextLabel(providerId: string): string {
    const taken = new Set(this.rows(providerId).map((row) => row.label));
    for (let n = 2; ; n++) if (!taken.has(`Account ${n}`)) return `Account ${n}`;
  }

  add(providerId: string, label?: string): CliAccount {
    const driver = this.driver(providerId);
    const name = label?.trim() || this.nextLabel(driver.id);
    if (driver.byKey) throw new AccountError(400, `${driver.name} takes a key.`);
    return this.account(this.row(this.make(driver, name)));
  }

  /**
   * Keeps a key, once its provider has accepted it: as a new login, or in place of the one that `at`
   * had. Nothing is saved of a key that was refused or could not be checked.
   */
  async saveKey(at: { providerId: string; label?: string | undefined } | number, key: string) {
    const old = typeof at === 'number' ? this.row(at) : null;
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
    if (old && (this.removing.has(old.id) || !this.has(old.id)))
      throw new AccountError(404, 'Account not found.');
    const id = old?.id ?? this.make(driver, label, { apiKey: true });
    this.update(id, {
      status: 'ready',
      identity_hash: hash,
      secret,
      plan: driver.byKey ? 'Go' : null,
      reason: null,
      checked_at: now(),
    });
    if ('windows' in answer)
      this.usage.report(id, {
        providerId: driver.id,
        windows: answer.windows,
        asOf: now(),
        source: 'Asked the provider',
      });
    // It opens models that were not in the list.
    forgetModels(this.db, driver.id);
    if (old) this.wasRenewed(driver.id, id);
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

  /** For a tool's list of models, which depends on a login: that of the first key which works. */
  async forModels(providerId: string, env: Record<string, string>) {
    const row = DRIVERS.some((d) => d.id === providerId && d.byKey)
      ? this.rows(providerId).find((r) => this.usable(r))
      : undefined;
    return row ? this.withKey(row.id, env) : env;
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
      if (!row.source || this.removing.has(row.id) || this.flows.get(row.id)?.ended === false)
        continue;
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
        .run(driver.id, label, now(), home, email, plan);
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
    if (error && (REFUSED.test(error) || NOBODY.test(error))) return 'signed-out';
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
          .filter((r) => r.status === 'ready' && !this.isComputers(r) && !this.isApiKey(r))
          .map((r) => of(d.id, r.id)),
      ];
    });
  }

  /** The owner wants to know now. An answer proves the login works; a refusal that it does not. */
  async refreshUsage(providerId: string, accountId: number | null): Promise<CliAccount> {
    const driver = this.driver(providerId);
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
    if (accountId !== null) this.env(accountId); // Refuses a login that must not run now.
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

  async startSignIn(id: number, method: SignInMethod): Promise<SignInState> {
    const row = this.row(id);
    const driver = this.driver(row.provider_id);
    if (row.secret) throw new AccountError(400, 'This account is a key. Give it a new one.');
    const args = driver.signIn[method];
    if (!args) throw new AccountError(400, `${driver.name} does not sign in that way.`);
    if (this.removing.has(id)) throw new AccountError(409, 'This account is being removed.');
    if (this.flows.get(id)?.ended === false)
      throw new AccountError(409, 'A sign-in for this account is already running.');
    let home: string;
    try {
      // A login used from ProjectManager's folder is never signed in to there: it gets a home here.
      home = row.linked_home ? this.makeFolder(driver, id) : this.ownHome(driver.id, id);
    } catch (error) {
      console.error('[accounts] could not create a home folder:', (error as Error).message);
      throw new AccountError(409, 'Could not create the account folder. Try again.');
    }
    // A login that has ended may still pass for one there, and no page would open.
    if (!driver.logout && row.status !== 'ready') driver.forget?.(home);
    let settle = () => {};
    const flow: Flow = {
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
    this.update(id, { status: 'signing-in', reason: null });
    let output = '';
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
    } catch (error) {
      flow.ended = true;
      flow.error = (error as Error).message;
      this.update(id, { status: row.status, reason: flow.error });
      if (row.linked_home) await this.deleteHome(driver, id).catch(() => undefined);
      flow.settle();
      return this.signInState(id);
    }
    if (flow.cancelled || this.stopped) flow.running.kill();
    void flow.running.done
      .then((result) => this.finish(row, flow, result))
      .catch((error: unknown) => {
        console.error('[accounts] sign-in check failed:', (error as Error).message);
        flow.error = 'Could not check the sign-in.';
      })
      .finally(() => {
        output = '';
        flow.ended = true;
        flow.settle();
      });
    return this.signInState(id);
  }

  signInState(id: number): SignInState {
    this.row(id);
    const flow = this.flows.get(id);
    if (!flow) throw new AccountError(404, 'No sign-in was started for this account.');
    const { method, url, code, ended, error } = flow;
    return { accountId: id, method, url, code, ended, error };
  }

  /** The pasted code is a credential: it goes to the CLI's stdin and nowhere else. */
  submitCode(id: number, code: string): void {
    const driver = this.driver(this.row(id).provider_id);
    if (!driver.pasteCode) throw new AccountError(400, `${driver.name} does not take a code here.`);
    const flow = this.flows.get(id);
    if (!flow?.running || flow.ended || flow.cancelled)
      throw new AccountError(409, 'No sign-in is waiting for a code.');
    flow.running.write(code.trim());
  }

  async cancelSignIn(id: number): Promise<void> {
    const flow = this.flows.get(id);
    if (!flow || flow.ended) return;
    flow.cancelled = true;
    flow.running?.kill();
    await flow.settled;
  }

  async check(id: number): Promise<CliAccount> {
    const row = this.row(id);
    if (this.flows.get(id)?.ended === false || this.removing.has(id)) return this.account(row);
    await this.verify(row);
    return this.account(this.row(id));
  }

  async checkComputer(providerId: string): Promise<CliAccount> {
    return (await this.computer(this.driver(providerId), true)).account;
  }

  async remove(id: number): Promise<void> {
    const row = this.row(id);
    const driver = this.driver(row.provider_id);
    const refuseInUse = () => {
      if (this.options.inUse?.(id))
        throw new AccountError(409, 'A session is running on this account. Stop it first.');
    };
    refuseInUse();
    if (this.removing.has(id)) throw new AccountError(409, 'This account is being removed.');
    this.removing.add(id);
    try {
      await this.cancelSignIn(id);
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
      this.db.prepare('DELETE FROM cli_accounts WHERE id = ?').run(id);
      if (driver.byKey) forgetModels(this.db, driver.id);
      this.flows.delete(id);
      this.usage.forget(driver.id, id);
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
  use(providerId: string, id: number | null): void {
    const driver = this.driver(providerId);
    if (!this.pool(driver.id) || this.poolMode(driver.id) !== 'order')
      throw new AccountError(409, 'Turn on Pool accounts with Fill first to choose one.');
    if (!this.signedIn(driver.id).includes(id))
      throw new AccountError(409, 'This account is not signed in.');
    if (this.roomLeft(driver.id, id) <= NEAR_LEFT)
      throw new AccountError(409, 'This account is nearly at its limit.');
    setSetting(this.db, `accounts-filling-${driver.id}`, id ?? COMPUTER);
  }

  setPool(providerId: string, on: boolean): void {
    const driver = this.driver(providerId);
    if (on && driver.noPool) throw new AccountError(409, driver.noPool);
    setSetting(this.db, `accounts-pool-${driver.id}`, on);
  }

  setPoolMode(providerId: string, mode: PoolMode): void {
    const driver = this.driver(providerId);
    if (mode === 'spread' && driver.noPool) throw new AccountError(400, driver.noPool);
    setSetting(this.db, `accounts-pool-mode-${driver.id}`, mode);
  }

  /** What a session needs in its environment to run on an account. */
  env(accountId: number | null): Record<string, string> {
    if (accountId === null) return {};
    this.followAll(this.row(accountId).provider_id);
    const row = this.row(accountId);
    const driver = this.driver(row.provider_id);
    if (row.status !== 'ready' || this.removing.has(accountId))
      throw new AccountError(409, `The account "${row.label}" is not signed in.`);
    if (this.isComputers(row)) throw new AccountError(409, `"${row.label}" ${COMPUTERS_NOW}`);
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

  private usable(row: Row): boolean {
    return row.status === 'ready' && !this.removing.has(row.id) && !this.isComputers(row);
  }

  private roomLeft(providerId: string, accountId: number | null): number {
    const limits = this.usage.get(providerId, accountId);
    if (!limits?.windows.length) return 100;
    const at = Date.now();
    const active = limits.windows.filter((w) =>
      w.resetsAt
        ? Date.parse(w.resetsAt) + RESET_GRACE_MS > at
        : Date.parse(limits.asOf) + 10 * 60_000 > at,
    );
    if (!active.length) return 100;
    return Math.min(...active.map((w) => Math.max(0, 100 - w.usedPercent)));
  }

  /** When its longest limit starts anew. Unknown is last. */
  private resets(providerId: string, accountId: number | null): number {
    const at = Date.now();
    const [longest] = (this.usage.get(providerId, accountId)?.windows ?? [])
      .filter((w) => w.resetsAt && Date.parse(w.resetsAt) > at)
      .sort((a, b) => b.windowMinutes - a.windowMinutes);
    return longest ? Date.parse(longest.resetsAt!) : Number.MAX_SAFE_INTEGER;
  }

  private signedIn(providerId: string): (number | null)[] {
    this.followAll(providerId);
    const added = this.rows(providerId)
      .filter((row) => this.usable(row) && !this.isApiKey(row))
      .map((row) => row.id);
    const computer = this.computers.get(providerId)?.account.status;
    return computer === 'signed-out' && added.length > 0 ? added : [null, ...added];
  }

  /**
   * The logins of a pool, the one for new work first. Spread: by the room each has left. Fill first: one is used
   * until it is nearly at its limit, then the one whose limit starts anew first, as what is left of that is lost
   * soonest. It is kept, or new work would go from one to the other whenever a limit starts anew.
   */
  inTurn(providerId: string): (number | null)[] {
    if (!DRIVERS.some((d) => d.id === providerId) || !this.pool(providerId)) return [null];
    const all = this.signedIn(providerId);
    if (all.length < 2) return all;
    const room = new Map(all.map((id) => [id, this.roomLeft(providerId, id)]));
    const byRoom = (a: number | null, b: number | null) => room.get(b)! - room.get(a)!;
    if (this.poolMode(providerId) === 'spread') return all.sort(byRoom);

    const near = all.filter((id) => room.get(id)! <= NEAR_LEFT).sort(byRoom);
    const ready = all.filter((id) => !near.includes(id));
    const setting = `accounts-filling-${providerId}`;
    const kept = getSetting<number>(this.db, setting);
    const filling = kept === COMPUTER ? null : kept;
    const first = kept === null ? ready[0] : ready.find((id) => id === filling);
    const next = ready
      .filter((id) => id !== first)
      .sort((a, b) => this.resets(providerId, a) - this.resets(providerId, b));
    const order = [...(first === undefined ? [] : [first]), ...next];
    // With all of them nearly at their limits none is chosen for later.
    if (order.length && (kept === null || order[0] !== filling))
      setSetting(this.db, setting, order[0] ?? COMPUTER);
    return [...order, ...near];
  }

  /**
   * The account a new session should use. null is the computer's own login, and is also the
   * answer when every account is avoided, so the caller still checks its own hold on null.
   */
  pick(
    providerId: string,
    choice: {
      pinned?: number | 'computer' | null;
      avoid?: (id: number | null) => boolean;
    } = {},
  ): number | null {
    const driver = this.driver(providerId);
    const { pinned, avoid = () => false } = choice;
    if (pinned === 'computer') return null;
    if (pinned !== undefined && pinned !== null) return pinned;
    if (!this.pool(driver.id)) return null;
    const next = this.inTurn(driver.id).find((id) => !avoid(id));
    return next ?? null;
  }

  stop(): void {
    this.stopped = true;
    this.usage.stop();
    for (const child of this.children) child.kill();
  }

  /** Called when an added login has a new sign-in or key. */
  renewed?: (providerId: string, id: number) => void;
  /** When each was, since this start of the app. */
  private readonly renewals = new Map<number, number>();
  private wasRenewed(providerId: string, id: number): void {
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
  ): Promise<void> {
    // The database may already be closed.
    if (this.stopped) return;
    const { id, status: before, linked_home } = old;
    const driver = this.driver(old.provider_id);
    const failure = flow.cancelled
      ? 'The sign-in was cancelled.'
      : result.timedOut
        ? 'The sign-in took too long. Start it again.'
        : result.code !== 0
          ? `The sign-in failed (exit code ${result.code ?? 'unknown'}).`
          : null;
    if (failure) {
      flow.error = failure;
      this.update(id, { status: before, reason: failure });
      if (linked_home) return this.deleteHome(driver, id).catch(() => undefined);
      // Signing in again may have ended the old login, so ask rather than assume.
      if (before === 'ready') await this.verify(this.row(id));
      return;
    }
    // From here it is a login of its own, whatever folder or copy it came from.
    this.update(id, { linked_home: null, source: null });
    await this.verify({ ...this.row(id), status: before === 'new' ? 'new' : 'signed-out' });
    const row = this.row(id);
    if (row.status === 'ready') return this.wasRenewed(driver.id, id);
    flow.error = row.reason ?? 'The CLI did not report a signed-in account.';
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
  private async verify(row: Row): Promise<void> {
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
    if (row.linked_home)
      reading.email ??= aboutLogin(driver.id, row.linked_home)?.email ?? undefined;
    const identity = identityOf(reading);
    if (!identity) {
      this.update(row.id, {
        status: 'signed-out',
        reason: 'The CLI did not say which account signed in, so it cannot be used.',
        checked_at: now(),
      });
      return;
    }
    // An account that already held this login may renew it, even if the computer now uses it too.
    const computer =
      identity === row.identity_hash || this.isComputers(row)
        ? null
        : (await this.computer(driver, true)).identity;
    if (this.stopped) return;
    // No await from here to the update, so two sign-ins finishing together cannot both pass.
    const holder =
      computer === identity
        ? COMPUTER_LABEL
        : this.rows(driver.id).find(
            (other) =>
              other.id !== row.id && other.status === 'ready' && other.identity_hash === identity,
          )?.label;
    if (holder) {
      this.update(row.id, {
        status: 'signed-out',
        identity_hash: null,
        email_hint: reading.email ?? null,
        reason: `This login is already connected as "${holder}". Sign in with a different one.`,
        checked_at: now(),
      });
      if (row.linked_home) return;
      if (driver.logout) await this.command(driver, driver.logout, home);
      else driver.forget?.(home);
      return;
    }
    this.update(row.id, {
      status: 'ready',
      identity_hash: identity,
      email_hint: reading.email ?? null,
      plan: reading.plan ?? null,
      team: reading.team ?? null,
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
          // A read that failed says nothing about the login, so the last answer stands. With
          // none yet, "new" means not known.
          const computer: Computer = {
            at: Date.now(),
            identity: ok ? (ok.signedIn ? identityOf(ok) : null) : (last?.identity ?? null),
            account: {
              id: null,
              providerId: driver.id,
              label: COMPUTER_LABEL,
              email: ok ? (ok.email ?? null) : (last?.account.email ?? null),
              plan: ok ? (ok.signedIn && ok.plan) || null : (last?.account.plan ?? null),
              team: ok ? (ok.team ?? null) : (last?.account.team ?? null),
              status: ok ? (ok.signedIn ? 'ready' : 'signed-out') : (last?.account.status ?? 'new'),
              reason: failed ?? (ok && !ok.signedIn ? (driver.without ?? null) : null),
              checkedAt: now(),
              linked: false,
              copied: false,
              usage: null,
              usageError: null,
            },
          };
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
      ...(home ? driver.args(home, args) : args),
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
    if (this.driver(providerId).noPool) return 'order';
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
    return {
      ...account,
      usage: this.usage.get(account.providerId, account.id),
      usageError: this.usage.note(account.providerId, account.id).error,
    };
  }

  private account(row: Row): CliAccount {
    const account: CliAccount = {
      id: row.id,
      providerId: row.provider_id,
      label: row.label,
      email: row.email_hint,
      plan: row.plan,
      team: row.team,
      status: row.status,
      reason: this.isComputers(row) ? `It ${COMPUTERS_NOW}` : row.reason,
      checkedAt: row.checked_at,
      linked: !!row.linked_home,
      copied: !!row.source && row.provider_id === 'grok',
      usage: null,
      usageError: null,
    };
    // It has no plan to use up, so there is nothing to ask for.
    return this.isApiKey(row) ? { ...account, apiKey: true } : this.withUsage(account);
  }
}
