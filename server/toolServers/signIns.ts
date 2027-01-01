import type {
  ToolSetups,
  ToolSignIn,
  ToolSignInInput,
  ToolSignInState,
} from '../../shared/toolServers.js';
import { asKept, KNOWN_SERVICES, type KnownService } from '../../shared/toolCatalog.js';
import { BACK_PAGE, CLIENT_PAGE, OWN_APPS, type OwnApp } from '../../shared/ownApp.js';
import type { Db } from '../db.js';
import { TeamError } from '../team/service.js';
import type { VaultKey } from '../vault/key.js';
import { toolsOf, WantsSignIn } from './check.js';
import {
  type Authority,
  both,
  type Challenge,
  type Client,
  discover,
  Ended,
  NeedsClient,
  pageOf,
  Reachable,
  register,
  secretWord,
  type Tokens,
  tokens,
} from './oauth.js';
import type { ToolServers } from './service.js';

interface Kept {
  issuer: string;
  token: string;
  resource: string;
  client: Client;
  /** The owner registered it there, so the next sign-in uses it again. */
  byHand: boolean;
  tokens: Tokens;
}
interface Row {
  server_id: number;
  sealed: Uint8Array;
  ended: number;
  lacks: string | null;
  serial: number;
}
/** Where a vendor sends the owner back to on this computer. */
const BACK = '/api/tool-sign-in/back';
/** The same place under the name many vendors insist on (Gamma takes `/callback` and `/oauth/callback` only). */
export const SHORT_BACK = '/oauth/callback';
/** The path of a request, with the short name of the return page put back to the one the app answers. */
export function backPath(url: string | undefined): string | undefined {
  return url === SHORT_BACK || url?.startsWith(`${SHORT_BACK}?`)
    ? BACK + url.slice(SHORT_BACK.length)
    : url;
}
/** Renewed this long before it runs out. */
const EARLY_MS = 60_000;
/** After a renewal that got no answer: each try can take 20 seconds, and every call would wait for one. */
const AGAIN_MS = 30_000;
/** Locked to the address, so that it opens for no other one. */
const about = (server: string) => `tool-sign-in|${server}`;

/** The owner's sign-ins to servers on the web. A bot never gets one: proxy.ts adds it on the way. */
export class SignInStore {
  private readonly renewing = new Map<string, Promise<string>>();
  private readonly failed = new Map<number, { serial: number; at: number; error: Error }>();
  constructor(
    private readonly db: Db,
    private readonly key: Pick<VaultKey, 'seal' | 'open'>,
    private readonly now: () => number = Date.now,
  ) {}

  private row(serverId: number): Row | null {
    const row = this.db.prepare('SELECT * FROM tool_sign_ins WHERE server_id = ?').get(serverId);
    return (row as unknown as Row) ?? null;
  }
  state(serverId: number): 'ok' | 'ended' | 'lacks' | null {
    const row = this.row(serverId);
    return row && (row.ended ? 'ended' : row.lacks ? 'lacks' : 'ok');
  }
  /** What the next sign-in must ask for beside the usual. */
  lacks(serverId: number): string | null {
    return this.row(serverId)?.lacks ?? null;
  }
  forget(serverId: number): void {
    this.db.prepare('DELETE FROM tool_sign_ins WHERE server_id = ?').run(serverId);
  }
  seal(kept: Kept, server: string): Promise<Uint8Array> {
    return this.key.seal(JSON.stringify(kept), about(server));
  }
  /** The serial never comes back, also after `forget`: a late renewal must not hit a newer sign-in. */
  keep(serverId: number, sealed: Uint8Array): void {
    this.db
      .prepare(
        `INSERT INTO tool_sign_ins (server_id, sealed, serial) VALUES (?, ?, ?)
         ON CONFLICT (server_id) DO UPDATE
           SET sealed = excluded.sealed, ended = 0, lacks = NULL, serial = max(serial + 1, excluded.serial)`,
      )
      .run(serverId, sealed, Date.now());
  }
  end(serverId: number, serial?: number): void {
    this.db
      .prepare('UPDATE tool_sign_ins SET ended = 1 WHERE server_id = ? AND serial = ?')
      .run(serverId, serial ?? this.row(serverId)?.serial ?? 0);
  }
  /** A tool wanted a right the sign-in does not have. */
  async want(serverId: number, server: string, scope: string | null): Promise<void> {
    const row = this.row(serverId);
    if (!row) return;
    const kept = await this.read(row, server);
    this.db
      .prepare('UPDATE tool_sign_ins SET lacks = ? WHERE server_id = ? AND serial = ?')
      .run(both(both(kept.tokens.scope, row.lacks), scope) || 'more', serverId, row.serial);
  }

  /** `refused`: the server did not take this one, so a new one is needed whatever its time says. */
  async access(serverId: number, server: string, refused?: string): Promise<string> {
    const row = this.row(serverId);
    if (!row || row.ended) throw new Ended();
    const kept = await this.read(row, server);
    const { access, until } = kept.tokens;
    if (access !== refused && (until === null || until - this.now() > EARLY_MS)) return access;
    try {
      const last = this.failed.get(serverId);
      if (last?.serial === row.serial && this.now() - last.at < AGAIN_MS) throw last.error;
      // Many services take a renewal only once, so all calls wait for the same one.
      const id = `${serverId}.${row.serial}`;
      let renewal = this.renewing.get(id);
      if (!renewal) {
        renewal = this.renew(row, kept, server).finally(() => this.renewing.delete(id));
        this.renewing.set(id, renewal);
      }
      return await renewal;
    } catch (e) {
      // Renewed early, so the old one may still be good for a moment.
      if (e instanceof Ended || access === refused || until === null || until <= this.now())
        throw e;
      return access;
    }
  }
  /** The client the owner registered by hand with this service. */
  async clientFor(serverId: number, server: string, issuer: string): Promise<Client | null> {
    const row = this.row(serverId);
    if (!row) return null;
    const kept = await this.read(row, server).catch(() => null);
    return kept?.byHand && kept.issuer === issuer ? kept.client : null;
  }
  /** The same, made for another server among these addresses, in any project. The newest first. */
  async clientAmong(urls: string[], issuer?: string): Promise<Client | null> {
    const rows = this.db
      .prepare(
        `SELECT i.*, s.url FROM tool_sign_ins i JOIN tool_servers s ON s.id = i.server_id
         WHERE s.url IN (SELECT value FROM json_each(?)) ORDER BY i.serial DESC`,
      )
      .all(JSON.stringify(urls)) as unknown as (Row & { url: string })[];
    for (const row of rows) {
      const kept = await this.read(row, row.url).catch(() => null);
      if (kept?.byHand && (!issuer || kept.issuer === issuer)) return kept.client;
    }
    return null;
  }
  private async read(row: Row, server: string): Promise<Kept> {
    return JSON.parse(await this.key.open(row.sealed, about(server))) as Kept;
  }
  private async renew(row: Row, kept: Kept, server: string): Promise<string> {
    const { refresh, scope } = kept.tokens;
    try {
      if (!refresh) throw new Ended();
      const got = await tokens(
        kept,
        kept.client,
        { grant_type: 'refresh_token', refresh_token: refresh },
        new Reachable(server),
        this.now,
      );
      const next = { ...got, refresh: got.refresh ?? refresh, scope: got.scope ?? scope };
      const sealed = await this.key.seal(JSON.stringify({ ...kept, tokens: next }), about(server));
      // Kept before it is used: the old one may be worth nothing any more.
      this.db
        .prepare('UPDATE tool_sign_ins SET sealed = ? WHERE server_id = ? AND serial = ?')
        .run(sealed, row.server_id, row.serial);
      this.failed.delete(row.server_id);
      return next.access;
    } catch (e) {
      if (e instanceof Ended) this.end(row.server_id, row.serial);
      else
        this.failed.set(row.server_id, {
          serial: row.serial,
          at: this.now(),
          error: e as Error,
        });
      throw e;
    }
  }
}

/**
 * ProjectBot's own app for a setup. A client can be tried before it is in the list: PROJECTBOT_GOOGLE_CLIENT_ID,
 * and PROJECTBOT_GOOGLE_EXCHANGE with an address, or "none" for a client that needs no secret.
 */
export function ownAppHere(key: string, env: NodeJS.ProcessEnv = process.env): OwnApp | null {
  const name = `PROJECTBOT_${key.toUpperCase().replace(/\W/g, '_')}`;
  const [id, exchange] = [env[`${name}_CLIENT_ID`]?.trim(), env[`${name}_EXCHANGE`]?.trim()];
  const listed = OWN_APPS[key];
  if (!listed || !(id || listed.clientId)) return null;
  return {
    ...listed,
    clientId: id || listed.clientId,
    exchange: exchange ? (exchange === 'none' ? null : exchange) : listed.exchange,
  };
}

const OPEN_MS = 10 * 60_000;
const MOST_OPEN = 10;

interface Open {
  id: string;
  projectId: number;
  alsoProjects: number[];
  serverId: number | null;
  input: ToolSignInInput;
  authority: Authority;
  client: Client;
  byHand: boolean;
  redirect: string;
  verifier: string;
  until: number;
}

/** The vendor checked ProjectBot's own app for some rights only, and refuses a page that asks for another. */
function within(app: OwnApp, scope: string | null, lacks: string | null): string | null {
  const may = (s: string) => app.scopes.includes(s);
  const missing = lacks && lacks !== 'more' ? lacks.split(' ').filter((s) => !may(s)) : [];
  if (missing.length)
    throw new TeamError(
      400,
      'A tool wants a right that ProjectBot’s own app may not ask for. Fill in a client ID of your own for it',
    );
  return (scope ?? '').split(' ').filter(may).join(' ') || null;
}

/** A sign-in under way: from the form, over the service's page, and back to this app. */
export class SignInFlow {
  /** By the secret word that comes back with the answer. */
  private readonly open = new Map<string, Open>();
  private readonly outcomes = new Map<string, { until: number; said: ToolSignInState }>();
  constructor(
    private readonly servers: ToolServers,
    private readonly store: SignInStore,
    private readonly app: () => URL | null,
    private readonly now: () => number = Date.now,
    private readonly services: KnownService[] = KNOWN_SERVICES,
    private readonly own: (key: string) => OwnApp | null = ownAppHere,
  ) {}

  private redirect(path = BACK): string {
    const app = this.app();
    if (!app) throw new TeamError(409, 'The app is still starting. Try again');
    return `http://localhost:${app.port || 80}${path}`;
  }
  /** Services that share what the owner registered by hand. */
  private sharing(key: string): string[] {
    return this.services.filter((s) => s.setup?.key === key).map((s) => asKept(s.url));
  }
  /** For the form: this app's own address, and which setups the owner has made before. */
  async setups(): Promise<ToolSetups> {
    const ready: string[] = [];
    for (const key of new Set(this.services.flatMap((s) => s.setup?.key ?? [])))
      if (await this.store.clientAmong(this.sharing(key))) ready.push(key);
    const ours = [...new Set(this.services.flatMap((s) => s.setup?.key ?? []))].filter((key) =>
      this.own(key),
    );
    return { address: this.redirect(), ready, ours };
  }

  async start(
    projectId: number,
    serverId: number | null,
    input: ToolSignInInput,
  ): Promise<ToolSignIn> {
    const alsoProjects =
      serverId === null
        ? [...new Set((input.alsoProjects ?? []).filter((pid) => pid !== projectId))]
        : [];
    const { url } = this.servers.vet(projectId, serverId, input);
    if (!url || input.keys.length)
      throw new TeamError(400, 'Only a server on the web without a key has a sign-in');
    const here = this.redirect();
    const challenge = await this.challenge(url);
    const at = new Reachable(url);
    const authority = await discover(url, challenge, at);
    // By its address and not by what the form says, so that signing in again asks for no more.
    const listed = this.services.find((s) => asKept(s.url) === url);
    if (listed?.scopes) authority.scope = listed.scopes.join(' ');
    const lacks = serverId === null ? null : this.store.lacks(serverId);
    if (lacks && lacks !== 'more') authority.scope = both(authority.scope, lacks);
    const known =
      (serverId === null ? null : await this.store.clientFor(serverId, url, authority.issuer)) ??
      (listed?.setup &&
        (await this.store.clientAmong(this.sharing(listed.setup.key), authority.issuer))) ??
      null;
    // What the owner registered there goes first: it can ask for more than ProjectBot's own app.
    const ours = input.client || known || !listed?.setup ? null : this.own(listed.setup.key);
    const withOurs = ours?.issuer === authority.issuer ? ours : null;
    if (withOurs) {
      authority.scope = within(withOurs, authority.scope, lacks);
      // Asked before the owner signs in there for nothing.
      const there = withOurs.exchange;
      if (
        there &&
        !(await at.ask(there).then(
          (r) => r.status === 200,
          () => false,
        ))
      )
        throw new TeamError(
          400,
          `ProjectBot’s own sign-in for ${listed!.setup!.whose} cannot be reached just now. Try again later, or fill in a client ID of your own`,
        );
    }
    // Many vendors register an app only with a return address of a shape they know (Gamma, Dropbox, IFTTT, Lark),
    // and each says no in its own words. So any refusal is tried once more with the short address.
    let short: string | undefined;
    // A vendor that registers nobody may still take ProjectBot by the address of the page about it.
    const named: Client | null = authority.takesAddress
      ? { id: CLIENT_PAGE, secret: null, auth: 'none' }
      : null;
    const client: Client = input.client
      ? { ...input.client, auth: input.client.secret ? authority.secretAuth : 'none' }
      : (known ??
        (withOurs && {
          id: withOurs.clientId,
          secret: null,
          auth: 'none',
          ...(withOurs.exchange ? { exchange: withOurs.exchange } : {}),
        }) ??
        (await register(authority, here, at).catch(async (refused: unknown) => {
          if (!(refused instanceof NeedsClient)) throw refused;
          if (!authority.register) {
            if (named) return named;
            throw refused;
          }
          const tried = this.redirect(SHORT_BACK);
          const client = await register(authority, tried, at).catch(() => null);
          if (client) short = tried;
          else if (!named) throw refused;
          return client ?? named!;
        })));
    // A vendor that returns to one fixed address gets ProjectBot's page, which hands the answer on to this
    // computer. The port is in the state, because that page knows nothing else about who asked.
    const back =
      client.id === withOurs?.clientId ? withOurs.back : client === named ? BACK_PAGE : undefined;
    const redirect = back ?? short ?? here;
    const [word, verifier, id] = [secretWord(), secretWord(), secretWord()];
    const state = back ? `${new URL(here).port || 80}.${word}` : word;
    this.tidy();
    if (this.open.size >= MOST_OPEN) this.open.delete(this.open.keys().next().value!);
    const until = this.now() + OPEN_MS;
    this.open.set(state, {
      ...{
        id,
        projectId,
        alsoProjects,
        serverId,
        input,
        authority,
        client,
        redirect,
        verifier,
        until,
      },
      byHand: !!known,
    });
    this.outcomes.set(id, { until, said: { state: 'waiting' } });
    return {
      id,
      page: pageOf(authority, client, { redirect, state, verifier }),
      host: new URL(authority.authorize).host,
    };
  }
  /** Some servers show their tools to anybody and ask only when one is used. */
  private async challenge(url: string): Promise<Challenge | null> {
    try {
      await toolsOf({ url, key: null }, 20_000);
    } catch (e) {
      if (e instanceof WantsSignIn) return e.challenge;
      if (/^(Nothing answers|It sends on)/.test((e as Error).message)) throw e;
    }
    return null;
  }
  private tidy(): void {
    for (const [state, o] of this.open) if (o.until < this.now()) this.open.delete(state);
    for (const [id, o] of this.outcomes)
      if (o.until + OPEN_MS < this.now()) this.outcomes.delete(id);
  }

  state(id: string): ToolSignInState {
    const known = this.outcomes.get(id);
    if (!known || (known.said.state === 'waiting' && known.until < this.now()))
      return { state: 'failed', why: 'The sign-in took too long. Start it again' };
    return known.said;
  }
  cancel(id: string): void {
    for (const [state, o] of this.open) if (o.id === id) this.open.delete(state);
    this.outcomes.delete(id);
  }

  /** The service sent the owner back. Returns whether it worked; the form says why it did not. */
  async back(query: Record<string, string | undefined>): Promise<boolean> {
    this.tidy();
    const o = query.state ? this.open.get(query.state) : undefined;
    if (!o) return false;
    this.open.delete(query.state!);
    const say = (said: ToolSignInState) => {
      // Not when the owner has closed the form meanwhile.
      if (this.outcomes.has(o.id)) this.outcomes.set(o.id, { until: this.now() + OPEN_MS, said });
    };
    try {
      await this.finish(o, query);
      say({ state: 'done' });
      return true;
    } catch (e) {
      if (!(e instanceof TeamError)) console.error('[tools] sign-in:', (e as Error).message);
      say({
        state: 'failed',
        why: e instanceof TeamError ? e.message : 'The sign-in did not work. Try again',
      });
      return false;
    }
  }
  private async finish(o: Open, query: Record<string, string | undefined>): Promise<void> {
    const { authority } = o;
    // Before anything else in the answer is believed: it could be from another service.
    if (query.iss === undefined ? authority.namesItself : query.iss !== authority.issuer)
      throw new TeamError(400, 'The answer did not come from the service you signed in to');
    if (query.error === 'access_denied') throw new TeamError(400, 'You did not allow it there');
    if (query.error || !query.code)
      throw new TeamError(
        400,
        `The service refused the sign-in${/^\w{1,40}$/.test(query.error ?? '') ? ` (${query.error})` : ''}`,
      );
    const url = this.servers.vet(o.projectId, o.serverId, o.input).url!;
    let got: Tokens;
    try {
      got = await tokens(
        authority,
        o.client,
        {
          grant_type: 'authorization_code',
          code: query.code,
          redirect_uri: o.redirect,
          code_verifier: o.verifier,
        },
        new Reachable(url),
        this.now,
      );
    } catch (e) {
      throw e instanceof Ended
        ? new TeamError(400, 'The service took too long. Start the sign-in again')
        : e;
    }
    const { client, ...rest } = o.input;
    const input = { ...rest };
    delete input.alsoProjects;
    const sealed = await this.store.seal(
      {
        issuer: authority.issuer,
        token: authority.token,
        resource: authority.resource,
        client: o.client,
        byHand: !!client || o.byHand,
        tokens: { ...got, scope: got.scope ?? authority.scope },
      },
      url,
    );
    await this.servers.save(o.projectId, o.serverId, input, { access: got.access, sealed });
    // All projects was reconciled with the current list in the same transaction as the sign-in.
    if (input.allProjects) return;
    for (const pid of o.alsoProjects) {
      const existing = this.servers.list(pid);
      if (
        existing.some(
          (s) => s.name === input.name || (s.url !== null && asKept(s.url) === asKept(url)),
        )
      )
        continue;
      await this.servers.save(
        pid,
        null,
        { ...input, keys: [], usedBy: 'all' },
        { access: got.access, sealed },
      );
    }
  }
}
