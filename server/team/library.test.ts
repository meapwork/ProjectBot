import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import type { Library } from '../../shared/library.js';
import type { TeamAgent, TeamDelivery } from '../../shared/team.js';
import { createApp } from '../app.js';
import { openDb } from '../db.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-library-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

it('lists what the chats of one bot have, each once, and nothing that was deleted', async () => {
  const db = openDb(':memory:');
  const app = createApp(db, { dataDir: dir });
  const call = async <T>(method: string, url: string, body?: unknown) => {
    const res = await app.request(`/api${url}`, {
      method,
      headers: { host: 'localhost:5480', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await res.json()) as T;
  };
  const folder = path.join(dir, 'shop');
  mkdirSync(path.join(folder, 'docs'), { recursive: true });
  writeFileSync(path.join(folder, 'docs', 'plan.md'), '# Plan');
  writeFileSync(path.join(dir, 'secret.md'), 'outside');
  const { id } = await call<{ id: number }>('POST', '/projects', { path: folder });
  const add = (name: string) =>
    call<TeamAgent>('POST', `/projects/${id}/team/agents`, {
      name,
      targets: [{ providerId: 'claude' }],
    });
  const [atlas, forge] = [await add('Atlas'), await add('Forge')];
  const say = (bot: TeamAgent, text: string, files: unknown[] = []) =>
    call<TeamDelivery>('POST', `/team/threads/${bot.threads[0]!.id}/messages`, { text, files });
  const answer = (m: TeamDelivery, text: string, at: string) =>
    db
      .prepare(
        "UPDATE team_messages SET status = 'completed', answer = ?, created_at = ?, ended_at = ? WHERE id = ?",
      )
      .run(text, at, at, m.id);
  const list = () => call<Library>('GET', `/team/agents/${atlas.id}/library`);
  const short = (l: Library) => l.items.map((i) => [i.kind, i.name, i.who, i.message]);

  const note = { name: 'word.txt', type: 'text/plain', data: Buffer.from('hi').toString('base64') };
  const first = await say(atlas, 'Read this and https://a.test/one', [note]);
  answer(first, 'I wrote `docs/plan.md`, not `../secret.md` or `docs`.', '2026-12-01T10:00:00Z');
  const file = first.files![0]!.file;
  const second = await say(atlas, 'Again', [{ ...note, data: '', kept: file }]);
  answer(second, 'See [the shop](https://a.test/two) and docs/plan.md.', '2026-12-02T10:00:00Z');
  const third = await say(forge, 'https://forge.test');
  answer(third, 'Done', '2026-12-03T10:00:00Z');

  expect(short(await list())).toEqual([
    ['sent', 'word.txt', null, second.id],
    ['link', 'the shop', 'Atlas', second.id],
    ['link', 'https://a.test/one', null, first.id],
    ['project', 'plan.md', 'Atlas', first.id],
  ]);

  // What another bot wrote is passed on in a message; it is listed where it was said.
  db.prepare("UPDATE team_messages SET kind = 'result', from_name = 'Forge' WHERE id = ?").run(
    first.id,
  );
  expect(short(await list()).map(([, name]) => name)).not.toContain('https://a.test/one');

  db.prepare('DELETE FROM team_messages WHERE id = ?').run(second.id);
  expect(short(await list())).toEqual([
    ['sent', 'word.txt', 'Forge', first.id],
    ['project', 'plan.md', 'Atlas', first.id],
  ]);
  expect(await call('GET', '/team/agents/999/library')).toEqual({ error: 'Agent not found' });
  db.close();
});
