import { opensGiven } from '../agents/structured/acpPolicy.js';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it, onTestFinished } from 'vitest';
import type { Room, RoomPost } from '../../shared/rooms.js';
import type { TeamAgent, TeamDelivery } from '../../shared/team.js';
import { AcpProtocol } from '../agents/structured/acp.js';
import { Channel } from '../agents/structured/channel.js';
import { ClaudeProtocol } from '../agents/structured/claude.js';
import { CodexProtocol } from '../agents/structured/codex.js';
import { createApp } from '../app.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { MessageFiles } from './messageFiles.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-pictures-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** Only the start of a PNG, which is all that is read of one here. */
const png = (width: number, height: number) => {
  const b = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b.toString('base64');
};
const shot = { name: 'shot.png', type: 'image/png', data: png(40, 30) };

it('recognises a direct send after a lost response, even after a restart', async () => {
  const home = mkdtempSync(path.join(dir, 'receipt-'));
  const folder = path.join(home, 'project');
  mkdirSync(folder);
  let db = openDb(home);
  let app = createApp(db, { dataDir: home });
  const post = (url: string, body: unknown) =>
    app.request('/api' + url, {
      method: 'POST',
      headers: { host: 'localhost:5480', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  try {
    // Adding a project over HTTP would start a scan that can outlive this database.
    const projectId = insertProject(db, 'Project', folder);
    const chat = async (name: string) => {
      const res = await post(`/projects/${projectId}/team/agents`, {
        name,
        targets: [{ providerId: 'claude' }],
      });
      const bot = (await res.json()) as TeamAgent;
      return `/team/threads/${bot.threads[0]!.id}/messages`;
    };
    const first = await chat('Atlas');
    const second = await chat('Forge');
    const body = { requestId: randomUUID(), text: 'Check', files: [shot], now: true };
    expect((await post(first, { ...body, requestId: 'invalid' })).status).toBe(400);
    const results = await Promise.all([post(first, body), post(first, body)]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    const sent = (await results[0]!.json()) as TeamDelivery;
    expect(await results[1]!.json()).toEqual(sent);
    expect(sent.files).toHaveLength(1);
    db.prepare("UPDATE team_messages SET status = 'completed', answer = 'Done' WHERE id = ?").run(
      sent.id,
    );
    await app.supervisor.shutdown();
    db.close();
    db = openDb(home);
    app = createApp(db, { dataDir: home });
    // A second call to Send now for a finished message would fail or interrupt unrelated work.
    expect(await (await post(first, body)).json()).toMatchObject({ id: sent.id, answer: 'Done' });
    for (const change of [
      { text: 'Different' },
      { now: false },
      { files: [{ ...shot, data: png(41, 30) }] },
    ])
      expect((await post(first, { ...body, ...change })).status).toBe(409);
    expect(readdirSync(path.join(home, 'attachments', 'chat'))).toHaveLength(1);
    expect((await post(second, body)).status).toBe(201);
    expect((await post(first, { ...body, requestId: randomUUID() })).status).toBe(201);
    expect(db.prepare('SELECT id FROM team_messages').all()).toHaveLength(3);
  } finally {
    await app.supervisor.shutdown();
    db.close();
  }
});

it('retries the whole failed turn only when confirmed, reusing its attachments without its send IDs', async () => {
  const home = mkdtempSync(path.join(dir, 'retry-'));
  const folder = path.join(home, 'project');
  mkdirSync(folder);
  const db = openDb(home);
  const app = createApp(db, { dataDir: home });
  const post = (url: string, body?: unknown) =>
    app.request('/api' + url, {
      method: 'POST',
      headers: { host: 'localhost:5480', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  try {
    const projectId = insertProject(db, 'Project', folder);
    const bot = (await (
      await post(`/projects/${projectId}/team/agents`, {
        name: 'Atlas',
        targets: [{ providerId: 'claude' }],
      })
    ).json()) as TeamAgent;
    const id = bot.threads[0]!.id;
    const pathToSend = `/team/threads/${id}/messages`;
    const first = { requestId: randomUUID(), text: 'One' };
    const second = { requestId: randomUUID(), text: 'Two', files: [shot] };
    const a = (await (await post(pathToSend, first)).json()) as TeamDelivery;
    const b = (await (await post(pathToSend, second)).json()) as TeamDelivery;
    db.prepare(
      "UPDATE team_messages SET status = 'failed', lead_id = CASE WHEN id = ? THEN ? END",
    ).run(b.id, a.id);
    const retry = `/team/messages/${b.id}/retry`;
    expect((await post(retry, { together: 1 })).status).toBe(400);
    expect((await post(retry, { together: 3 })).status).toBe(409);
    expect((await post(retry, { together: 2 })).status).toBe(200);
    expect((await post(retry, { together: 2 })).status).toBe(409);
    expect(await (await post(pathToSend, second)).json()).toMatchObject({ id: b.id, again: true });
    const queued = app.team.store.queue(id);
    expect(queued.map((m) => [m.body, m.send_id])).toEqual([
      ['One', null],
      ['Two', null],
    ]);
    expect(app.team.delivery(queued[1]!).files).toEqual(b.files);
    expect(readdirSync(path.join(home, 'attachments', 'chat'))).toHaveLength(1);
    db.prepare("UPDATE team_messages SET status = 'failed' WHERE id = ?").run(queued[0]!.id);
    expect((await post(`/team/messages/${queued[0]!.id}/retry`)).status).toBe(200);
  } finally {
    await app.supervisor.shutdown();
    db.close();
  }
});

it('keeps pictures with their message, refuses bad ones and deletes them with it', async () => {
  const db = openDb(':memory:');
  const app = createApp(db, { dataDir: dir });
  onTestFinished(async () => {
    await app.supervisor.shutdown();
    db.close();
  });
  const ask = (method: string, url: string, body?: unknown) =>
    app.request(`/api${url}`, {
      method,
      headers: { host: 'localhost:5480', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await ask(method, url, body);
    return (await res.json().catch(() => null)) as unknown;
  };
  const folder = path.join(dir, 'shop');
  mkdirSync(folder);
  const id = insertProject(db, 'Shop', folder);
  const add = async (name: string) =>
    (await call('POST', `/projects/${id}/team/agents`, {
      name,
      targets: [{ providerId: 'claude' }],
    })) as TeamAgent;
  const [atlas, forge] = [await add('Atlas'), await add('Forge')];
  const messages = `/team/threads/${atlas.threads[0]!.id}/messages`;
  const kept = () => {
    const at = path.join(dir, 'attachments', 'chat');
    return existsSync(at) ? readdirSync(at).length : 0;
  };

  for (const [bad, why] of [
    [{ ...shot, data: Buffer.from('not a picture').toString('base64') }, /cannot|can be read/],
    [{ ...shot, type: 'image/jpeg' }, /can be read/],
    [{ ...shot, data: png(3001, 20) }, /3000 pixels/],
  ] as const) {
    // One bad picture, and nothing of the message is kept.
    const said = (await call('POST', messages, { text: 'Look', files: [shot, bad] })) as {
      error: string;
    };
    expect(said.error).toMatch(why);
  }
  expect((await ask('POST', messages, { text: '' })).status).toBe(400);
  expect((await ask('POST', messages, { text: 'x', files: Array(7).fill(shot) })).status).toBe(400);
  expect(kept()).toBe(0);
  expect(await call('GET', messages)).toEqual([]);

  // Only a picture is a message too.
  const sent = (await call('POST', messages, { text: '', files: [shot] })) as TeamDelivery;
  expect(sent.files).toMatchObject([{ name: 'shot.png' }]);
  const url = `/team/files/${encodeURIComponent(sent.files![0]!.file)}`;
  const got = await ask('GET', url);
  expect(got.headers.get('content-type')).toBe('image/png');
  expect(Buffer.from(await got.arrayBuffer()).toString('base64')).toBe(shot.data);
  expect((await ask('GET', '/team/files/..%2F..%2Fprojectbot.db')).status).toBe(404);
  const view = (await call('GET', `/projects/${id}/team`)) as TeamAgent[];
  expect(view.find((a) => a.id === atlas.id)!.threads[0]!.last!.text).toBe('Picture');

  // To everyone in a channel: one post and one file.
  const room = (await call('POST', `/projects/${id}/rooms`, {
    name: 'Launch',
    leadId: forge.id,
    members: [atlas.id, forge.id],
  })) as Room;
  const posts = `/team/rooms/${room.id}/posts`;
  await ask('POST', posts, { text: '', to: [atlas.id, forge.id], files: [shot] });
  expect(kept()).toBe(2);
  const [post, ...more] = (await call('GET', posts)) as RoomPost[];
  expect(more).toEqual([]);
  expect(post).toMatchObject({ to: [{}, {}], files: [{ name: 'shot.png' }] });

  // Any other file is kept as it is and only ever saved, never shown as a page of this app.
  const page = Buffer.from('<script>alert(1)</script>').toString('base64');
  const { files: given } = (await call('POST', messages, {
    text: '',
    files: [{ name: 'Plan "B".html', type: 'Text/HTML; charset=utf-8', data: page }],
  })) as TeamDelivery;
  expect(given).toMatchObject([{ name: 'Plan "B".html', mime: 'text/html', bytes: 25 }]);
  expect(await call('GET', '/team/search?q=Plan%20text%2Fhtml')).toMatchObject([
    { text: 'Plan "B".html text/html' },
  ]);
  expect(await call('GET', '/team/search?q=charset')).toEqual([]);
  const saved = await ask('GET', `/team/files/${encodeURIComponent(given![0]!.file)}?name=a.html`);
  expect(saved.headers.get('content-type')).toBe('application/octet-stream');
  expect(saved.headers.get('content-disposition')).toContain('attachment; filename="a.html"');
  expect(
    (await ask('POST', messages, { text: 'x', files: [{ ...shot, type: '', data: '=' }] })).status,
  ).toBe(400);

  // One that was sent before goes along again by its name, and only one that a message has.
  const stored = given![0]!;
  const again = (kept: string) => ({ text: 'x', files: [{ name: 'x', type: '', data: '', kept }] });
  expect(((await call('POST', messages, again(stored.file))) as TeamDelivery).files).toEqual([
    stored,
  ]);
  for (const no of ['../secret.txt', stored.file.replace(/^.{8}/, '00000000')])
    expect((await ask('POST', messages, again(no))).status).toBe(404);

  // A name alone does not make it a picture for the model.
  const { files: odd } = (await call('POST', messages, {
    text: '',
    files: [{ name: 'broken.png', type: '', data: page }],
  })) as TeamDelivery;
  expect(new MessageFiles(db, path.join(dir, 'attachments', 'chat')).given(odd!)).toMatchObject([
    { picture: null },
  ]);

  // The channel still shows what was said with a bot that left. Its own chat is gone.
  await ask('DELETE', `/team/agents/${atlas.id}`);
  expect((await ask('GET', url)).status).toBe(404);
  expect(kept()).toBe(1);
  expect(((await call('GET', posts)) as RoomPost[])[0]!.files).toHaveLength(1);
  await ask('DELETE', `/team/agents/${forge.id}`);
  expect(kept()).toBe(1);
  await ask('DELETE', `/team/rooms/${room.id}`);
  expect(kept()).toBe(0);
});

it('hands a picture to each tool the way it takes one', async () => {
  const { storeFile } = await import('../attachments.js');
  const file = storeFile(path.join(dir, 'out'), 'a', 'png', Buffer.from(shot.data, 'base64'));
  const picture = { path: path.join(dir, 'out', file), picture: 'image/png' };
  const table = { path: path.join(dir, 'out', 'prices.csv'), picture: null };
  type Sent = { id?: number; method?: string; params?: Record<string, unknown>; message?: unknown };
  const out: Sent[] = [];
  const write = (m: unknown) => void out.push(m as Sent);
  const answer = (channel: Channel, method: string, result: unknown) =>
    channel.receive({ id: out.findLast((m) => m.method === method)!.id, result });

  const claude = new Channel();
  claude.attach(new ClaudeProtocol(claude, write));
  claude.send('1', 'Look', [picture, table]);
  expect(out.at(-1)!.message).toMatchObject({
    content: [
      { type: 'text', text: 'Look' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: shot.data } },
    ],
  });

  const codex = new Channel();
  codex.attach(
    new CodexProtocol(codex, write, { cwd: dir } as ConstructorParameters<typeof CodexProtocol>[2]),
  );
  codex.send('1', 'Look', [picture, table]);
  answer(codex, 'initialize', {});
  answer(codex, 'thread/start', { thread: { id: 't' } });
  expect(out.at(-1)!.params).toMatchObject({
    input: [{ type: 'text' }, { type: 'localImage', path: picture.path }],
  });

  for (const image of [true, false]) {
    const acp = new Channel();
    acp.attach(
      new AcpProtocol(acp, write, { cwd: dir } as ConstructorParameters<typeof AcpProtocol>[2]),
    );
    acp.send('1', 'Look', [picture, table]);
    answer(acp, 'initialize', { agentCapabilities: { promptCapabilities: { image } } });
    answer(acp, 'session/new', { sessionId: 's' });
    expect(out.at(-1)!.params!.prompt).toEqual([
      { type: 'text', text: 'Look' },
      ...(image ? [{ type: 'image', mimeType: 'image/png', data: shot.data }] : []),
    ]);
  }
});

it('lets a bot open what it was given without a question, and asks about anything else', () => {
  const given = { path: path.join(dir, 'chat', 'prices.csv'), picture: null };
  const out: { response?: { request_id: string; response: { behavior: string } } }[] = [];
  const claude = new Channel();
  claude.attach(new ClaudeProtocol(claude, (m) => void out.push(m as never)));
  claude.send('1', 'Look', [given]);
  const asks = (id: string, tool_name: string, file_path: string) =>
    claude.receive({
      type: 'control_request',
      request_id: id,
      request: { subtype: 'can_use_tool', tool_name, input: { file_path } },
    });
  asks('a', 'Read', given.path);
  expect(out.at(-1)!.response).toMatchObject({ request_id: 'a', response: { behavior: 'allow' } });
  asks('b', 'Read', path.join(dir, 'chat', 'other.csv'));
  asks('c', 'Write', given.path);
  asks('d', 'Read', `${given.path}/../other.csv`);
  expect(claude.asks.map((a) => a.id)).toEqual(['b', 'c', 'd']);
  // The list comes with every message, so it holds after a restart and ends when the file is gone.
  claude.send('2', 'And now?', [], [given]);
  asks('e', 'Read', given.path);
  claude.send('3', 'And now?', [], []);
  asks('f', 'Read', given.path);
  expect(claude.asks.map((a) => a.id)).toEqual(['b', 'c', 'd', 'f']);

  const was = (file: string) => file === given.path;
  const call = (kind: string, rawInput: object, title = '', locations: object[] = []) =>
    opensGiven({ kind, rawInput, title, locations }, was);
  const folder = path.dirname(given.path);
  const asked = { filepath: given.path, parentDir: folder };
  // As OpenCode asks it, and nothing that only resembles it: a connected tool comes with the same kind.
  expect(call('other', asked, folder)).toBe(true);
  expect(call('other', asked, 'drive_upload')).toBe(false);
  expect(call('other', { ...asked, to: 'x' }, folder)).toBe(false);
  expect(call('other', { filepath: given.path }, 'drive_upload')).toBe(false);
  expect(call('other', { ...asked, filepath: path.join(folder, 'other.csv') }, folder)).toBe(false);
  expect(call('read', { filepath: given.path })).toBe(true);
  expect(call('read', { filepath: given.path }, '', [{ path: path.join(dir, 'x') }])).toBe(false);
  expect(call('edit', { filepath: given.path })).toBe(false);
  expect(call('execute', { filepath: given.path, command: 'del' })).toBe(false);
  expect(call('read', { filepath: path.join(dir, 'secret') })).toBe(false);
  expect(call('read', {})).toBe(false);
  expect(call('something new', { filepath: given.path })).toBe(false);
});
