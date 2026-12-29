import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { allBackups } from './service.js';
import { wantBack } from './restore.js';

// What is served instead of the app when its database cannot be opened. On this computer only, with the
// same rules as the app: known hosts, and JSON from its own page for the one thing it can do.

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(dataDir: string, nonce: string): string {
  const backups = allBackups(dataDir).filter((b) => !b.tooNew);
  const rows = backups
    .map(
      (b) =>
        `<li><span><time datetime="${escape(b.madeAt)}">${escape(b.madeAt)}</time><small>${escape(b.folder)}</small></span><button data-id="${escape(b.id)}">Put back</button></li>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ProjectBot cannot open its data</title>
<style nonce="${nonce}">
:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:10vh auto;padding:0 16px}
h1{font-size:1.5rem}ul{list-style:none;padding:0}li{display:flex;gap:16px;align-items:center;justify-content:space-between;padding:12px 0;border-top:1px solid #8884}
small{display:block;opacity:.7;overflow-wrap:anywhere}button{font:inherit;min-height:40px;padding:0 16px;border-radius:20px;border:1px solid #8888;cursor:pointer;flex:none}code{overflow-wrap:anywhere}
</style>
<h1>ProjectBot cannot open its data</h1>
<p>The database is damaged. Nothing was changed.</p>
${
  rows
    ? `<p>Put a backup back to go on. What came after it is missing then. The damaged database is kept in the data folder.</p><ul>${rows}</ul>`
    : '<p>No backup was found. If you keep them on another disk, connect it and load this page again.</p>'
}
<p>Data folder: <code>${escape(dataDir)}</code></p>
<p id="said" role="status"></p>
<script nonce="${nonce}">
for (const t of document.querySelectorAll('time')) t.textContent = new Date(t.dateTime).toLocaleString();
const said = document.getElementById('said');
for (const b of document.querySelectorAll('button')) b.onclick = async () => {
  if (b.dataset.sure === undefined) { b.dataset.sure = ''; b.textContent = 'Yes, put it back'; return; }
  for (const x of document.querySelectorAll('button')) x.disabled = true;
  said.textContent = 'Putting it back…';
  const r = await fetch('/put-back', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: b.dataset.id }) });
  const a = await r.json();
  if (!r.ok || !a.restarts) { said.textContent = a.error || 'Start ProjectBot again now.'; return; }
  for (;;) {
    await new Promise((d) => setTimeout(d, 1000));
    try { if ((await (await fetch('/api/health')).json()).damaged !== true) { location.href = '/'; return; } } catch {}
  }
};
</script>`;
}

export function serveBroken(options: {
  dataDir: string;
  port: number;
  hosts: string[];
  restarts: boolean;
  onListening: () => void;
  onError: (e: NodeJS.ErrnoException) => void;
  onWanted: () => void;
}): void {
  const { dataDir, port } = options;
  const known = new Set(['localhost', '127.0.0.1', '[::1]'].map((h) => `${h}:${port}`));
  const answer = (res: ServerResponse, status: number, body: unknown) =>
    res
      .writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(JSON.stringify(body));
  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const through = Object.keys(req.headers).some((h) => h.startsWith('cf-'));
    if (through || !known.has(req.headers.host ?? ''))
      return answer(res, 403, { error: 'Forbidden host' });
    // The launcher waits for this one.
    if (req.url === '/api/health') return answer(res, 200, { ok: true, damaged: true });
    if (req.method === 'POST' && req.url === '/put-back') {
      const { origin } = req.headers;
      if (
        origin !== `http://${req.headers.host}` ||
        !/^application\/json\b/.test(req.headers['content-type'] ?? '')
      )
        return answer(res, 403, { error: 'Only from the page itself' });
      let text = '';
      req.on('data', (chunk: Buffer) => {
        text += chunk;
        if (text.length > 1000) req.destroy();
      });
      req.on('end', () => {
        let id: unknown;
        try {
          id = (JSON.parse(text) as { id?: unknown }).id;
        } catch {
          // No id, no backup.
        }
        const backup = allBackups(dataDir).find((b) => b.id === id && !b.tooNew);
        if (!backup) return answer(res, 404, { error: 'That backup is not there any more' });
        wantBack(dataDir, backup, false);
        res.once('finish', options.onWanted);
        answer(res, 200, { restarts: options.restarts });
      });
      return;
    }
    if (req.method !== 'GET' || req.url?.startsWith('/api/'))
      return answer(res, 503, {
        error: 'The database is damaged. Open ProjectBot on its computer.',
      });
    const nonce = randomBytes(16).toString('base64');
    res
      .writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-frame-options': 'DENY',
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`,
      })
      .end(page(dataDir, nonce));
  };
  for (const [n, host] of options.hosts.entries()) {
    const server = createServer(handle);
    server.on('error', (e) => n === 0 && options.onError(e));
    server.listen(port, host, () => n === 0 && options.onListening());
  }
}
