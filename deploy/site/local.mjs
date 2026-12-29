// The site on this computer, to try the account without touching projectbot.me (docs/WEB-APP.md):
//   node deploy/site/local.mjs [port] [database file]
// Codes are shown on the page instead of being sent. Point a ProjectBot at it with PROJECTBOT_ACCOUNT_URL.
// A computer's own address is <16 letters>.localhost here, which a browser finds on this computer by itself.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { LocalD1 } from './localD1.mjs';
import { LocalRelay } from './localRelay.mjs';
import { accept } from './localSocket.mjs';
import { handle } from './worker.mjs';

const port = Number(process.argv[2]) || 8788;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const pages = new URL('./public/', import.meta.url);

/** The files of public/, as Cloudflare serves them: /app is app.html. */
async function asset(request) {
  const { pathname } = new URL(request.url);
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!/^[a-z0-9-]+(\.[a-z]+)?$/.test(name)) return new Response('Not found', { status: 404 });
  const file = /\./.test(name) ? name : `${name}.html`;
  try {
    const type = TYPES[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream';
    return new Response(await readFile(new URL(file, pages)), {
      headers: { 'Content-Type': type },
    });
  } catch {
    return new Response(await readFile(new URL('404.html', pages)), {
      status: 404,
      headers: { 'Content-Type': TYPES['.html'] },
    });
  }
}

const env = {
  DB: new LocalD1(process.argv[3] ?? ':memory:'),
  RELAY: new LocalRelay(),
  ASSETS: { fetch: asset },
  SHOW_CODES: 'yes',
  GOOGLE_WEB_CLIENT_ID: process.env.GOOGLE_WEB_CLIENT_ID,
  GOOGLE_WEB_CLIENT_SECRET: process.env.GOOGLE_WEB_CLIENT_SECRET,
  ALLOWED: process.env.ALLOWED,
};

/** The site's own name, or a computer's address under it. Nothing else is taken from what a browser says. */
const hostOf = (req) =>
  /^([a-z2-9]{16}\.)?localhost:\d+$/.test(req.headers.host ?? '')
    ? req.headers.host
    : `localhost:${port}`;
function headersOf(req) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers))
    if (value !== undefined) headers.set(name, [value].flat().join(', '));
  return headers;
}

const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = headersOf(req);
    const said = await handle(
      new Request(`http://${hostOf(req)}${req.url}`, {
        method: req.method,
        headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      }),
      env,
    );
    const out = {};
    said.headers.forEach((value, name) => {
      if (name !== 'set-cookie') out[name] = value;
    });
    const cookies = said.headers.getSetCookie();
    if (cookies.length) out['set-cookie'] = cookies;
    res.writeHead(said.status, out);
    res.end(Buffer.from(await said.arrayBuffer()));
  } catch (e) {
    console.error('[site]', e);
    res.writeHead(500).end('The local site failed');
  }
});

// A socket of a computer or of a browser at a computer's address. The site decides who it is, as on Cloudflare;
// the room it lands in is the stand-in of localRelay.mjs.
server.on('upgrade', async (req, socket) => {
  try {
    const answer = await handle(
      new Request(`http://${hostOf(req)}${req.url}`, { headers: headersOf(req) }),
      env,
    );
    if (answer.status !== 101 || !answer.join) {
      console.log(`[site] no socket for ${hostOf(req)}${req.url}: ${answer.status}`);
      socket.end(`HTTP/1.1 ${answer.status} Refused\r\nConnection: close\r\n\r\n`);
      return;
    }
    const asked = (req.headers['sec-websocket-protocol'] ?? '').split(',')[0].trim();
    const sock = accept(req, socket, asked === 'pb-relay' ? asked : undefined);
    const room = answer.join(sock);
    if (!room) return;
    sock.onmessage = room.said;
    sock.onclose = room.left;
  } catch (e) {
    console.error('[site]', e);
    socket.destroy();
  }
});

server.listen(port, '127.0.0.1', () => console.log(`[site] http://localhost:${port}/app`));
