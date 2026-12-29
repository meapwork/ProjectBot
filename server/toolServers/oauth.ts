// Signing in to an MCP server on the web: the client's side of the authorization part of the MCP
// specification (2026-07-28). What the servers say comes from strangers, so every address in it is checked.

import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import net from 'node:net';
import { isPublic } from '../browser/proxy.js';
import { TeamError } from '../team/service.js';

const MOST = 500_000;
const wrong = (why: string) => new TeamError(400, why);
type Json = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const words = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** What a server says with a 401 or 403. */
export interface Challenge {
  metadata: string | null;
  scope: string | null;
  error: string | null;
}
export function challengeIn(header: string | null): Challenge {
  const at = header?.search(/\bbearer\b/i) ?? -1;
  const found: Record<string, string> = {};
  for (const m of (at < 0 ? '' : header!.slice(at)).matchAll(
    /([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,"]+))/g,
  ))
    found[m[1]!.toLowerCase()] ??= m[2]?.replace(/\\(.)/g, '$1') ?? m[3]!;
  return {
    metadata: found.resource_metadata ?? null,
    scope: found.scope ?? null,
    error: found.error ?? null,
  };
}

const isHere = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);

/** Which addresses the sign-in of one MCP server may use: public ones over https, and its own host. */
export class Reachable {
  private readonly host: string;
  constructor(server: string) {
    this.host = new URL(server).hostname;
  }
  check(address: string): URL {
    const url = URL.canParse(address) ? new URL(address) : null;
    const plain = url?.protocol === 'http:' && isHere(url.hostname) && isHere(this.host);
    if (!url || url.username || url.password || !(url.protocol === 'https:' || plain))
      throw wrong('Its sign-in names an address that is not safe to use');
    return url;
  }
  private allows(host: string, address: string): boolean {
    return host === this.host || (isHere(host) && isHere(this.host)) || isPublic(address);
  }

  /** No redirects, and it connects to the very address that was checked. */
  ask(
    address: string,
    body?: { type: string; text: string; authorization?: string },
  ): Promise<{ status: number; json: Json | null }> {
    const url = this.check(address);
    const bare = url.hostname.replace(/^\[|\]$/g, '');
    const refused = () => wrong('Its sign-in points into this computer or its network');
    if (net.isIP(bare) && !this.allows(url.hostname, bare)) return Promise.reject(refused());
    return new Promise((resolve, reject) => {
      const req = (url.protocol === 'https:' ? https : http).request(
        url,
        {
          method: body ? 'POST' : 'GET',
          signal: AbortSignal.timeout(20_000),
          headers: {
            Accept: 'application/json',
            // Some vendors (Coda) refuse a request that does not say which program sends it.
            'User-Agent': 'ProjectBot',
            ...(body
              ? { 'Content-Type': body.type, 'Content-Length': Buffer.byteLength(body.text) }
              : {}),
            ...(body?.authorization ? { Authorization: body.authorization } : {}),
          },
          lookup: (host, options, done) =>
            dnsLookup(host, { ...options, all: true }, (error, found) => {
              if (error) return done(error, '', 4);
              if (!found.length || !found.every((a) => this.allows(url.hostname, a.address)))
                return done(refused(), '', 4);
              if (options.all) return done(null, found);
              return done(null, found[0]!.address, found[0]!.family);
            }),
        },
        (res) => {
          let said = '';
          res.setEncoding('utf8').on('data', (d: string) => {
            said += d;
            if (said.length > MOST) req.destroy(wrong('It sent far too much'));
          });
          res.on('error', reject);
          res.on('end', () => {
            let json: unknown = null;
            try {
              json = JSON.parse(said);
            } catch {
              // Not for us.
            }
            const whole = json !== null && typeof json === 'object' && !Array.isArray(json);
            resolve({ status: res.statusCode ?? 0, json: whole ? (json as Json) : null });
          });
        },
      );
      req.on('error', (e) =>
        reject(
          e instanceof TeamError
            ? e
            : new Unreachable(400, `${url.host} did not answer. Try again`),
        ),
      );
      req.end(body?.text);
    });
  }
}
export class Unreachable extends TeamError {}

export interface Authority {
  issuer: string;
  authorize: string;
  token: string;
  register: string | null;
  /** It always names itself in its answer. */
  namesItself: boolean;
  /** It takes an app that names itself by the address of a page about it, with no registration. */
  takesAddress: boolean;
  /** How a client proves who it is, of the ways this app knows. */
  auth: AuthMethod;
  /** The same for a client with a secret. */
  secretAuth: AuthMethod;
  resource: string;
  scope: string | null;
}
type AuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';
const METHODS: AuthMethod[] = ['none', 'client_secret_post', 'client_secret_basic'];

/** Finds who signs people in to this server, and what it can do. */
export async function discover(
  server: string,
  challenge: Challenge | null,
  at = new Reachable(server),
): Promise<Authority> {
  const url = new URL(server);
  const get = async (address: string) => {
    const { status, json } = await at.ask(address);
    return status === 200 ? json : null;
  };
  const known = `${url.origin}/.well-known/oauth-protected-resource`;
  const own = url.pathname.replace(/\/$/, '');
  let about: Json | null = null;
  for (const place of challenge?.metadata
    ? [challenge.metadata]
    : [...(own ? [known + own + url.search] : []), known])
    if ((about = await get(place))) break;
  const resource = about ? text(about.resource) : server;
  // RFC 9728 wants the very same address. Many servers name only their origin, which still covers it.
  if (!resource || !covers(resource, server))
    throw wrong('Its sign-in is for another address than this one');

  const issuer = about ? words(about.authorization_servers)[0] : url.origin;
  if (!issuer) throw wrong('It does not say where to sign in');
  const { origin, pathname } = at.check(issuer);
  const path = pathname.replace(/\/$/, '');
  let meta: Json | null = null;
  for (const place of [
    `${origin}/.well-known/oauth-authorization-server${path}`,
    `${origin}/.well-known/openid-configuration${path}`,
    ...(path ? [`${origin}${path}/.well-known/openid-configuration`] : []),
  ])
    if ((meta = await get(place))) break;
  if (!meta) throw wrong('It asks for a sign-in, but not for one this app knows');
  // RFC 8414 wants the very same name. Google's servers write theirs with a slash at the end and Google without.
  const named = text(meta.issuer);
  const bare = (name: string) => name.replace(/\/$/, '');
  if (!named || bare(named) !== bare(issuer)) throw wrong('Its sign-in page goes by another name');
  const authorize = text(meta.authorization_endpoint);
  const token = text(meta.token_endpoint);
  if (!authorize || !token) throw wrong('Its sign-in cannot be used by an app like this one');
  if (!words(meta.code_challenge_methods_supported).includes('S256'))
    throw wrong('Its sign-in is not safe enough: it lacks PKCE');
  at.check(authorize);
  at.check(token);
  const register = text(meta.registration_endpoint);
  if (register) at.check(register);
  const methods = words(meta.token_endpoint_auth_methods_supported);
  const wanted = challenge?.scope ?? (about ? words(about.scopes_supported).join(' ') : '');
  const offline = wanted && words(meta.scopes_supported).includes('offline_access');
  return {
    issuer: named,
    authorize,
    token,
    register,
    namesItself: meta.authorization_response_iss_parameter_supported === true,
    takesAddress: meta.client_id_metadata_document_supported === true,
    auth:
      METHODS.find((m) => methods.includes(m)) ?? (methods.length ? 'client_secret_basic' : 'none'),
    secretAuth: methods.includes('client_secret_post')
      ? 'client_secret_post'
      : 'client_secret_basic',
    resource,
    scope: both(wanted, offline ? 'offline_access' : '') || null,
  };
}
export const both = (a: string | null, b: string | null): string =>
  [...new Set(`${a ?? ''} ${b ?? ''}`.split(/\s+/).filter(Boolean))].join(' ');

function covers(resource: string, server: string): boolean {
  if (!URL.canParse(resource)) return false;
  const [r, s] = [new URL(resource), new URL(server)];
  const path = r.pathname.replace(/\/$/, '');
  return r.origin === s.origin && (s.pathname === path || s.pathname.startsWith(`${path}/`));
}

export interface Client {
  id: string;
  secret: string | null;
  auth: AuthMethod;
  /** ProjectBot's own app with a vendor that wants a secret: the code is exchanged there, where the secret is
   *  (shared/ownApp.ts). */
  exchange?: string;
}
/** Makes this app known there. It is done anew for each sign-in, because the app's port may change. */
export async function register(
  authority: Authority,
  redirect: string,
  at: Reachable,
): Promise<Client> {
  if (!authority.register) throw new NeedsClient(redirect);
  const { status, json } = await at.ask(authority.register, {
    type: 'application/json',
    text: JSON.stringify({
      client_name: 'ProjectBot',
      application_type: 'native',
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: authority.auth,
    }),
  });
  if (status >= 500) throw new Unreachable(400, 'Its sign-in did not work just now. Try again');
  const id = text(json?.client_id);
  if (status >= 300 || !id) throw new NeedsClient(redirect);
  const auth = METHODS.find((m) => m === json!.token_endpoint_auth_method) ?? authority.auth;
  return { id, secret: text(json!.client_secret), auth };
}
/** Only apps that were registered there by hand may sign people in. */
export class NeedsClient extends TeamError {
  constructor(redirect: string) {
    super(
      400,
      `This service lets in only apps it knows. Register one in its developer settings with the address ${redirect} and fill in its client ID.`,
    );
  }
}
export const secretWord = () => randomBytes(32).toString('base64url');
export function pageOf(
  authority: Authority,
  client: Client,
  { redirect, state, verifier }: { redirect: string; state: string; verifier: string },
): string {
  const url = new URL(authority.authorize);
  const add = {
    response_type: 'code',
    client_id: client.id,
    redirect_uri: redirect,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: authority.resource,
    ...(authority.scope ? { scope: authority.scope } : {}),
    // Google has a word of its own for a sign-in that lasts longer than an hour.
    ...(authority.issuer === 'https://accounts.google.com'
      ? { access_type: 'offline', prompt: 'consent' }
      : {}),
  };
  for (const [name, value] of Object.entries(add)) url.searchParams.set(name, value);
  return url.href;
}

export interface Tokens {
  access: string;
  refresh: string | null;
  /** When it must be renewed, in ms. Null: it did not say. */
  until: number | null;
  scope: string | null;
}
/** The sign-in is over and only the owner can start another. */
export class Ended extends Error {}

export async function tokens(
  where: { token: string; resource: string },
  client: Client,
  ask: { grant_type: 'authorization_code' | 'refresh_token' } & Record<string, string>,
  at: Reachable,
  now: () => number,
): Promise<Tokens> {
  const form = new URLSearchParams({ ...ask, resource: where.resource });
  let authorization: string | undefined;
  if (client.auth === 'client_secret_basic' && client.secret) {
    const pair = [client.id, client.secret].map(encodeURIComponent).join(':');
    authorization = `Basic ${Buffer.from(pair).toString('base64')}`;
  } else {
    form.set('client_id', client.id);
    if (client.secret) form.set('client_secret', client.secret);
  }
  const { status, json } = await at.ask(client.exchange ?? where.token, {
    type: 'application/x-www-form-urlencoded',
    text: form.toString(),
    ...(authorization ? { authorization } : {}),
  });
  const error = text(json?.error);
  const later =
    status >= 500 ||
    status === 429 ||
    /^(server_error|temporarily_unavailable|slow_down)$/.test(error ?? '');
  // A renewal refused for whatever other reason, such as a client it no longer knows, will not work later.
  if (error && !later && (error === 'invalid_grant' || ask.grant_type === 'refresh_token'))
    throw new Ended();
  const access = text(json?.access_token);
  if (status !== 200 || !access || !/^bearer$/i.test(text(json!.token_type) ?? ''))
    throw later || !json
      ? new Unreachable(400, 'Its sign-in did not work just now. Try again')
      : wrong(`Its sign-in was refused${/^\w{1,40}$/.test(error ?? '') ? ` (${error})` : ''}`);
  const seconds = Number(json!.expires_in);
  return {
    access,
    refresh: text(json!.refresh_token),
    until: seconds > 0 ? now() + seconds * 1000 : null,
    scope: text(json!.scope),
  };
}
