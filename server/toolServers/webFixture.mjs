// A small MCP server on the web with a sign-in of its own, for tests and for trying it by hand:
// `node webFixture.mjs [port]`. Its access tokens last as long as `rules.seconds` says, and a renewal works once.
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import process from 'node:process';
import { setTimeout } from 'node:timers';
import { pathToFileURL, URL, URLSearchParams } from 'node:url';

export async function start(port = 0) {
  /** What a test can change. */
  const rules = { seconds: 3600, methods: ['S256'], iss: undefined, issuer: undefined };
  Object.assign(rules, {
    refuse: undefined,
    resource: undefined,
    authority: undefined,
    register: true,
    /** The paths it registers a return address with. Undefined: any. */
    paths: undefined,
    /** The status it says no with. Vendors differ. */
    refusal: undefined,
    /** It takes an app that names itself by an address. */
    named: false,
    scope: 'mugs',
  });
  /** What it saw. */
  const seen = { renewals: 0, headers: [], registered: [], agents: [], forms: [], ended: 0 };
  const codes = new Map();
  const access = new Map();
  const refresh = new Set();
  const word = () => randomBytes(12).toString('hex');
  const give = (scope) => {
    const [a, r] = [`access-${word()}`, `refresh-${word()}`];
    access.set(a, { until: Date.now() + rules.seconds * 1000, scope });
    refresh.add(r);
    return { access_token: a, refresh_token: r, token_type: 'Bearer', expires_in: rules.seconds };
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req
      .on('data', (d) => (body += d))
      .on('end', () => {
        const at = `http://127.0.0.1:${server.address().port}`;
        const url = new URL(req.url, at);
        const json = (status, value, headers = {}) =>
          res
            .writeHead(status, { 'content-type': 'application/json', ...headers })
            .end(JSON.stringify(value));
        if (url.pathname === '/.well-known/oauth-protected-resource/mcp')
          return json(200, {
            resource: rules.resource ?? `${at}/mcp`,
            authorization_servers: [rules.authority ?? at],
            scopes_supported: ['everything'],
          });
        if (url.pathname === '/.well-known/oauth-authorization-server')
          return json(200, {
            issuer: rules.issuer ?? at,
            authorization_endpoint: `${at}/authorize`,
            token_endpoint: `${at}/token`,
            ...(rules.register ? { registration_endpoint: `${at}/register` } : {}),
            ...(rules.methods ? { code_challenge_methods_supported: rules.methods } : {}),
            token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
            authorization_response_iss_parameter_supported: true,
            ...(rules.named ? { client_id_metadata_document_supported: true } : {}),
          });
        if (url.pathname === '/register') {
          const asked = JSON.parse(body);
          seen.agents.push(req.headers['user-agent']);
          if (rules.paths && !rules.paths.includes(new URL(asked.redirect_uris[0]).pathname))
            return json(rules.refusal ?? 400, { error: 'invalid_redirect_uri' });
          seen.registered.push(asked);
          return json(201, { ...asked, client_id: `client-${seen.registered.length}` });
        }
        if (url.pathname === '/authorize') {
          const q = url.searchParams;
          if (!q.has('yes'))
            return res
              .writeHead(200, { 'content-type': 'text/html' })
              .end(
                `<!doctype html><title>Mug Shelf</title><h1>Mug Shelf</h1><p>Let ProjectBot look at your mugs?</p><a href="${`${url.pathname}${url.search}&yes=1`.replace(/&/g, '&amp;')}">Allow</a>`,
              );
          const code = word();
          codes.set(code, Object.fromEntries(q));
          const back = new URL(q.get('redirect_uri'));
          back.searchParams.set('code', code);
          back.searchParams.set('state', q.get('state'));
          if (rules.iss !== null) back.searchParams.set('iss', rules.iss ?? at);
          return res.writeHead(302, { location: back.href }).end();
        }
        // Asked like this, it stands in for the place that keeps ProjectBot's own secret (shared/ownApp.ts).
        if (url.pathname === '/token' && req.method === 'GET')
          return json(rules.ready === false ? 503 : 200, { ready: rules.ready !== false });
        if (url.pathname === '/token') {
          const f = Object.fromEntries(new URLSearchParams(body));
          seen.forms.push(f);
          if (f.grant_type === 'refresh_token') {
            seen.renewals++;
            if (rules.refuse) return json(rules.refuse.status, { error: rules.refuse.error });
            if (!refresh.delete(f.refresh_token)) return json(400, { error: 'invalid_grant' });
            return setTimeout(() => json(200, give(rules.scope)), 50);
          }
          const c = codes.get(f.code);
          codes.delete(f.code);
          const proof = createHash('sha256')
            .update(f.code_verifier ?? '')
            .digest('base64url');
          const right =
            c?.code_challenge === proof &&
            c.client_id === f.client_id &&
            c.redirect_uri === f.redirect_uri &&
            c.resource === f.resource;
          return right ? json(200, give(c.scope)) : json(400, { error: 'invalid_grant' });
        }
        if (url.pathname !== '/mcp') return json(404, {});
        seen.headers.push(req.headers);
        const own = access.get(req.headers.authorization?.replace('Bearer ', ''));
        if (!own || own.until <= Date.now())
          return json(
            401,
            {},
            {
              'www-authenticate': `Bearer resource_metadata="${at}/.well-known/oauth-protected-resource/mcp", scope="${rules.scope}"`,
            },
          );
        if (req.method !== 'POST') return json(405, {});
        const { id, method, params } = JSON.parse(body);
        if (id === undefined) return res.writeHead(202).end();
        const reply = (result) => json(200, { jsonrpc: '2.0', id, result });
        if (method === 'initialize')
          return reply({
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'mugs', version: '1' },
          });
        const inputSchema = { type: 'object', properties: {} };
        if (method === 'tools/list')
          return reply({
            tools: [
              { name: 'count_mugs', description: 'Counts the mugs on the shelf', inputSchema },
              { name: 'break_mug', description: 'Breaks a mug', inputSchema },
              { name: 'watch', description: 'Tells of new mugs until it is stopped', inputSchema },
            ],
          });
        if (method !== 'tools/call') return reply({});
        if (params.name === 'break_mug')
          return json(
            403,
            {},
            { 'www-authenticate': 'Bearer error="insufficient_scope", scope="hammer"' },
          );
        if (params.name === 'watch') {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write(
            'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n',
          );
          res.on('close', () => seen.ended++);
          return undefined;
        }
        return reply({ content: [{ type: 'text', text: 'There are 7319 mugs on the shelf.' }] });
      });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    rules,
    seen,
    /** The service ends every sign-in, as when the owner removes the app there. */
    endAll: () => (access.clear(), refresh.clear()),
    expireAll: () => access.clear(),
    close: () => (server.closeAllConnections(), new Promise((r) => server.close(r))),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { url, rules } = await start(Number(process.argv[2] ?? 0));
  if (process.argv[3]) rules.seconds = Number(process.argv[3]);
  process.stdout.write(`${url}\n`);
}
