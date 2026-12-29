import { describe, expect, it } from 'vitest';
import { handle } from '../deploy/site/worker.mjs';

const env = {
  GOOGLE_CLIENT_ID: 'projectbot.apps.example',
  GOOGLE_CLIENT_SECRET: 'made-up',
  ASSETS: { fetch: async () => new Response('a page') },
};
const there = 'https://projectbot.me/oauth/google/token';
const code = {
  grant_type: 'authorization_code',
  client_id: env.GOOGLE_CLIENT_ID,
  code: 'c0de',
  code_verifier: 'v'.repeat(43),
  redirect_uri: 'http://localhost:5480/api/tool-sign-in/back',
};
/** What Google was asked, and what the app got back. */
async function ask(
  form: Record<string, string>,
  more: { headers?: Record<string, string>; env?: object; google?: () => Promise<Response> } = {},
) {
  const sent: { url: string; form: Record<string, string>; redirect?: string }[] = [];
  const res: Response = await handle(
    new Request(there, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...more.headers },
      body: new URLSearchParams(form).toString(),
    }),
    { ...env, ...more.env },
    async (url: string, init: { body: string; redirect?: string }) => {
      sent.push({
        url,
        form: Object.fromEntries(new URLSearchParams(init.body)),
        redirect: init.redirect,
      });
      return more.google
        ? more.google()
        : Response.json({ access_token: 'a', token_type: 'Bearer', expires_in: 3599 });
    },
  );
  return { status: res.status, said: (await res.json()) as Record<string, unknown>, sent, res };
}

describe('the place where a Google code becomes a sign-in', () => {
  it('adds the secret, passes on only what Google needs and gives back Google’s own answer', async () => {
    const resource = 'https://gmailmcp.googleapis.com/mcp/v1self';
    const { status, said, sent, res } = await ask({
      ...code,
      resource,
      client_secret: 'theirs',
      x: '1',
    });
    expect([status, said.access_token]).toEqual([200, 'a']);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(sent).toEqual([
      {
        url: 'https://oauth2.googleapis.com/token',
        form: { ...code, resource, client_secret: 'made-up' },
        redirect: 'manual',
      },
    ]);
    const renewed = await ask({
      grant_type: 'refresh_token',
      client_id: env.GOOGLE_CLIENT_ID,
      refresh_token: 'r',
      resource: 'https://elsewhere.example/',
    });
    expect(renewed.sent[0]!.form).toEqual({
      grant_type: 'refresh_token',
      client_id: env.GOOGLE_CLIENT_ID,
      refresh_token: 'r',
      client_secret: 'made-up',
    });
    // An ended sign-in must look ended to the app, and a bad moment like a bad moment.
    const ended = await ask(code, {
      google: async () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
    });
    expect([ended.status, ended.said.error]).toEqual([400, 'invalid_grant']);
    const down = await ask(code, { google: () => Promise.reject(new Error('no route')) });
    expect([down.status, down.said.error]).toEqual([502, 'temporarily_unavailable']);
    // Sent somewhere else, the secret does not follow. A Worker has no "error" for that, so it is asked by hand.
    const moved = await ask(code, {
      google: async () =>
        new Response(null, { status: 307, headers: { Location: 'https://elsewhere.example/' } }),
    });
    expect([moved.status, moved.said.error]).toEqual([502, 'temporarily_unavailable']);
    expect(moved.sent[0]!.redirect).toBe('manual');
  });

  it.each([
    ['another app', { client_id: 'theirs' }, 400, 'invalid_client'],
    ['no proof of who began it', { code_verifier: '' }, 400, 'invalid_request'],
    [
      'an answer that goes to a website',
      { redirect_uri: 'https://evil.example/back' },
      400,
      'invalid_request',
    ],
    [
      'an answer that goes to another computer',
      { redirect_uri: 'http://192.168.1.7/back' },
      400,
      'invalid_request',
    ],
    [
      'another kind of request',
      { grant_type: 'client_credentials' },
      400,
      'unsupported_grant_type',
    ],
  ])('refuses %s, and Google is never asked', async (_what, change, status, error) => {
    const got = await ask({ ...code, ...change });
    expect([got.status, got.said.error, got.sent]).toEqual([status, error, []]);
  });

  it('answers only the app: no web page, no other method, nothing too long, and not too often', async () => {
    expect((await ask(code, { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await ask(code, { headers: { 'Content-Type': 'application/json' } })).status).toBe(415);
    expect((await ask({ ...code, code: 'x'.repeat(9000) })).status).toBe(413);
    const put: Response = await handle(new Request(there, { method: 'PUT' }), env);
    expect([put.status, put.headers.get('Allow')]).toEqual([405, 'GET, POST']);
    // The app asks whether it is ready before it sends anybody to Google.
    const ready = (more: object) =>
      handle(new Request(there), { ...env, ...more }) as Promise<Response>;
    expect((await ready({})).status).toBe(200);
    expect((await ready({ GOOGLE_CLIENT_SECRET: undefined })).status).toBe(503);
    const unset = await ask(code, { env: { GOOGLE_CLIENT_SECRET: '' } });
    expect([unset.status, unset.said.error, unset.sent]).toEqual([
      503,
      'temporarily_unavailable',
      [],
    ]);
    const seen: string[] = [];
    const LIMIT = {
      limit: async ({ key }: { key: string }) => (seen.push(key), { success: false }),
    };
    const often = await ask(code, {
      env: { LIMIT },
      headers: { 'CF-Connecting-IP': '203.0.113.9' },
    });
    expect([often.status, often.said.error, often.sent, seen]).toEqual([
      429,
      'slow_down',
      [],
      ['203.0.113.9'],
    ]);
  });

  it('serves the pages, and sends who wants to write to the address set on the host', async () => {
    const page: Response = await handle(new Request('https://projectbot.me/privacy'), env);
    expect(await page.text()).toBe('a page');
    const at = (CONTACT: string) =>
      handle(new Request('https://projectbot.me/contact'), {
        ...env,
        CONTACT,
      }) as Promise<Response>;
    expect((await at('https://example.com/write')).headers.get('Location')).toBe(
      'https://example.com/write',
    );
    expect(await (await at('javascript:alert(1)')).text()).toBe('a page');
    const www: Response = await handle(new Request('https://www.projectbot.me/privacy?x=1'), env);
    expect([www.status, www.headers.get('Location')]).toEqual([
      301,
      'https://projectbot.me/privacy?x=1',
    ]);
  });

  it('is read over https only', async () => {
    const at = (url: string, method = 'GET') =>
      handle(new Request(url, { method }), {
        ...env,
        SITE_HOST: 'projectbot.me',
      }) as Promise<Response>;
    const page = await at('http://projectbot.me/privacy?x=1');
    expect([page.status, page.headers.get('Location')]).toEqual([
      301,
      'https://projectbot.me/privacy?x=1',
    ]);
    expect((await at('http://projectbot.me/oauth/google/token', 'POST')).status).toBe(403);
    expect(await (await at('https://projectbot.me/privacy')).text()).toBe('a page');
  });
});

describe('a vendor that returns to one fixed address', () => {
  const asana = { ASANA_CLIENT_ID: 'projectbot-at-asana', ASANA_CLIENT_SECRET: 'made-up-too' };
  const back = 'https://projectbot.me/oauth/back';
  const word = 'w'.repeat(43);
  const post = async (form: Record<string, string>, more: object = asana) => {
    const sent: { url: string; form: Record<string, string> }[] = [];
    const res: Response = await handle(
      new Request('https://projectbot.me/oauth/asana/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
      }),
      { ...env, ...more },
      async (url: string, init: { body: string }) => {
        sent.push({ url, form: Object.fromEntries(new URLSearchParams(init.body)) });
        return Response.json({ access_token: 'a' });
      },
    );
    return { status: res.status, said: (await res.json()) as Record<string, unknown>, sent };
  };

  it('hands the answer on to the computer that began the sign-in, and to nowhere else', async () => {
    const at = (search: string, method = 'GET') =>
      handle(new Request(`${back}${search}`, { method }), env) as Promise<Response>;
    const on = await at(`?code=c0de&state=5480.${word}&iss=https%3A%2F%2Fapp.asana.com`);
    expect([on.status, on.headers.get('Location')]).toEqual([
      302,
      `http://localhost:5480/api/tool-sign-in/back?code=c0de&state=5480.${word}&iss=https%3A%2F%2Fapp.asana.com`,
    ]);
    // A state that names no port of a computer, or another place, goes nowhere.
    for (const state of [
      word,
      `70000.${word}`,
      `evil.example.${word}`,
      `5480@evil.example.${word}`,
      '5480.short',
    ])
      expect((await at(`?code=c0de&state=${state}`)).status).toBe(400);
    expect((await at(`?code=c0de&state=5480.${word}`, 'POST')).status).toBe(400);
  });

  it('exchanges its code with its own secret, only for the answer that came over that page', async () => {
    const form = { ...code, client_id: asana.ASANA_CLIENT_ID, redirect_uri: back };
    const { status, sent } = await post({ ...form, resource: 'https://mcp.asana.com/v2/mcp' });
    expect(status).toBe(200);
    expect(sent).toEqual([
      {
        url: 'https://app.asana.com/-/oauth_token',
        form: { ...form, resource: 'https://mcp.asana.com/v2/mcp', client_secret: 'made-up-too' },
      },
    ]);
    // Not an answer that went straight to a computer, not Google's client, and not before it is registered.
    const direct = await post({ ...form, redirect_uri: code.redirect_uri });
    expect([direct.status, direct.said.error, direct.sent]).toEqual([400, 'invalid_request', []]);
    const other = await post({ ...form, client_id: env.GOOGLE_CLIENT_ID });
    expect([other.status, other.said.error, other.sent]).toEqual([400, 'invalid_client', []]);
    expect((await post(form, {})).status).toBe(503);
    // A name that is no vendor is a page like any other.
    const none: Response = await handle(
      new Request('https://projectbot.me/oauth/nobody/token'),
      env,
    );
    expect(await none.text()).toBe('a page');
  });
});
