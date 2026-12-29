// ProjectBot's place on the web, https://projectbot.me (docs/OWN-APP.md): the pages a vendor shows people about
// the app, and one address where a sign-in code becomes a sign-in, for a vendor that wants a secret for that.
// The secret is set on the host and never in the app. Nothing that passes that address is kept or written down.
// The optional account (account.mjs, docs/WEB-APP.md) is the one part that keeps something: who signed in, and
// the names of their computers.

import { account } from './account.mjs';
import { Relay, relay } from './relay.mjs';

const MOST = 8192;
const FORM = 'application/x-www-form-urlencoded';
const BACK = '/oauth/back';

/**
 * By the name in the address: where the vendor exchanges a code, what its client ID and secret are called on
 * the host, which servers a sign-in may be for, and whether it returns to the asking computer itself
 * (`here`) or only to this site's one page, which hands the answer on.
 */
const VENDORS = {
  google: {
    token: 'https://oauth2.googleapis.com/token',
    id: 'GOOGLE_CLIENT_ID',
    secret: 'GOOGLE_CLIENT_SECRET',
    resource: /^https:\/\/[a-z0-9-]+\.googleapis\.com\//,
    here: true,
  },
  asana: {
    token: 'https://app.asana.com/-/oauth_token',
    id: 'ASANA_CLIENT_ID',
    secret: 'ASANA_CLIENT_SECRET',
    resource: /^https:\/\/mcp\.asana\.com\//,
    here: false,
  },
  hubspot: {
    token: 'https://mcp.hubspot.com/oauth/v3/token',
    id: 'HUBSPOT_CLIENT_ID',
    secret: 'HUBSPOT_CLIENT_SECRET',
    resource: /^https:\/\/mcp\.hubspot\.com(\/|$)/,
    here: false,
  },
};

const answer = (status, body, more = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...more,
    },
  });
const refused = (status, error, more) => answer(status, { error }, more);

/** A sign-in ends on the computer that began it, and nowhere else. */
function isHere(address) {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

/** What goes on to the vendor, or the reason it does not. */
function asked(form, clientId, vendor, back) {
  if (form.get('client_id') !== clientId) return 'invalid_client';
  const take = (...names) => {
    const out = new URLSearchParams();
    for (const name of names) {
      const value = form.get(name);
      if (!value) return null;
      out.set(name, value);
    }
    // Which of the vendor's servers the sign-in is for, as the app says it to the vendor without this place.
    const resource = form.get('resource') ?? '';
    if (vendor.resource.test(resource)) out.set('resource', resource);
    return out;
  };
  const grant = form.get('grant_type');
  if (grant === 'authorization_code') {
    // Without the verifier, a code somebody else got hold of could be turned in here.
    const out = take('grant_type', 'code', 'code_verifier', 'redirect_uri');
    if (!out) return 'invalid_request';
    const to = out.get('redirect_uri');
    return (vendor.here ? isHere(to) : to === back) ? out : 'invalid_request';
  }
  if (grant === 'refresh_token') return take('grant_type', 'refresh_token') ?? 'invalid_request';
  return 'unsupported_grant_type';
}

async function exchange(request, env, send, vendor) {
  const [id, secret] = [env[vendor.id], env[vendor.secret]];
  const ready = !!id && !!secret;
  // The app asks first, so that nobody signs in at the vendor for nothing.
  if (request.method === 'GET')
    return ready ? answer(200, { ready: true }) : refused(503, 'temporarily_unavailable');
  if (request.method !== 'POST') return refused(405, 'invalid_request', { Allow: 'GET, POST' });
  // The app asks from the owner's computer. A web page has no business here.
  if (request.headers.get('Origin')) return refused(403, 'invalid_request');
  if (!(request.headers.get('Content-Type') ?? '').startsWith(FORM))
    return refused(415, 'invalid_request');
  if (!ready) return refused(503, 'temporarily_unavailable');
  if (env.LIMIT) {
    const key = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    if (!(await env.LIMIT.limit({ key })).success) return refused(429, 'slow_down');
  }
  const text = await request.text();
  if (text.length > MOST) return refused(413, 'invalid_request');
  const form = asked(new URLSearchParams(text), id, vendor, new URL(BACK, request.url).href);
  if (typeof form === 'string') return refused(400, form);
  form.set('client_id', id);
  form.set('client_secret', secret);
  let said;
  try {
    said = await send(vendor.token, {
      method: 'POST',
      headers: { 'Content-Type': FORM, Accept: 'application/json' },
      body: form.toString(),
      // Workers know "follow" and "manual" only. The secret never follows the vendor anywhere else.
      redirect: 'manual',
    });
  } catch {
    return refused(502, 'temporarily_unavailable');
  }
  if (said.status >= 300 && said.status < 400) return refused(502, 'temporarily_unavailable');
  // The vendor's own words, so the app tells an ended sign-in from a bad moment as it does without this place.
  return answer(said.status, await said.text());
}

/**
 * Some vendors return to one fixed https address only. This is it: the answer goes on to the computer that
 * began the sign-in, whose port is the start of the state, and to nowhere else. The app there knows the rest
 * of the state and refuses an answer it did not ask for.
 */
function handOn(request, search) {
  const state = new URLSearchParams(search).get('state') ?? '';
  const port = Number(/^(\d{2,5})\.[\w-]{20,}$/.exec(state)?.[1]);
  const plain = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
  if (request.method !== 'GET' || !(port >= 80 && port <= 65535))
    return new Response('This sign-in did not begin in ProjectBot. Start it again there.', {
      status: 400,
      headers: plain,
    });
  return new Response(null, {
    status: 302,
    headers: {
      Location: `http://localhost:${port}/api/tool-sign-in/back${search}`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export async function handle(request, env, send = fetch, now = Date.now()) {
  const { protocol, hostname, pathname, search } = new URL(request.url);
  // Pages are read over https only. A copy on one's own computer (local.mjs) has another name.
  if (
    protocol === 'http:' &&
    env.SITE_HOST &&
    (hostname === env.SITE_HOST || hostname.endsWith(`.${env.SITE_HOST}`))
  )
    return request.method === 'GET' || request.method === 'HEAD'
      ? Response.redirect(`https://${hostname}${pathname}${search}`, 301)
      : refused(403, 'https_only');
  // A computer's own address, and the two addresses that lead to one (relay.mjs).
  const opened = await relay(request, env, now);
  if (opened) return opened;
  // Every name under the site's reaches this Worker, because the computers have theirs there. Only the site's
  // own two answer as the site.
  if (env.SITE_HOST && hostname !== env.SITE_HOST && hostname !== `www.${env.SITE_HOST}`)
    return refused(404, 'not_found');
  // One name for the site. The address for codes is not sent on: a POST would arrive as a GET.
  if (
    hostname.startsWith('www.') &&
    request.method === 'GET' &&
    !/^\/(oauth|api|auth)\//.test(pathname)
  )
    return Response.redirect(`https://${hostname.slice(4)}${pathname}${search}`, 301);
  const vendor = /^\/oauth\/([a-z]+)\/token$/.exec(pathname)?.[1];
  if (vendor && Object.hasOwn(VENDORS, vendor))
    return exchange(request, env, send, VENDORS[vendor]);
  if (pathname === BACK) return handOn(request, search);
  // The account lives under one name only: its cookie belongs to that name.
  if (hostname.startsWith('www.') && /^\/(api|auth)\//.test(pathname))
    return refused(404, 'not_found');
  const mine = await account(request, env, send, now);
  if (mine) return mine;
  // Where to write to. Set on the host, so no address is in the pages.
  if (pathname === '/contact' && /^(mailto:|https:\/\/)/.test(env.CONTACT ?? ''))
    return new Response(null, { status: 302, headers: { Location: env.CONTACT } });
  return env.ASSETS.fetch(request);
}

// The room of one computer (relay.mjs). Cloudflare wants it exported from here.
export { Relay };

export default { fetch: (request, env) => handle(request, env) };
