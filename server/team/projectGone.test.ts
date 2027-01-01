import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, type TeamAgent } from '../../shared/team.js';
import { createApp } from '../app.js';
import { openDb } from '../db.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-gone-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

// SQLite can give a removed project's number to the next one, which must not find its sign-ins or rules.
it('leaves nothing of a removed project’s bots for the next project', async () => {
  const app = createApp(openDb(':memory:'), { dataDir: dir });
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await app.request(`/api${url}`, {
      method,
      headers: { host: 'localhost:5480', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return res.status === 204 ? null : ((await res.json()) as unknown);
  };
  const add = async (name: string) => {
    const folder = path.join(dir, name);
    mkdirSync(folder);
    return ((await call('POST', '/projects', { path: folder })) as { id: number }).id;
  };
  const shop = await add('shop');
  const bot = (await call('POST', `/projects/${shop}/team/agents`, {
    name: 'Atlas',
    targets: [{ providerId: 'claude' }],
  })) as TeamAgent;
  await call('PUT', `/projects/${shop}/team/rules`, { ...DEFAULT_RULES, browser: 'off' });
  const homes = [`project-${shop}`, `bot-${bot.id}`, `temporary-${bot.id}`].map((h) =>
    path.join(dir, 'bot-browser', h),
  );
  const other = path.join(dir, 'bot-browser', `project-${shop + 1}`);
  for (const home of [...homes, other]) {
    mkdirSync(home, { recursive: true });
    writeFileSync(path.join(home, 'session.locked'), 'x');
  }

  await call('DELETE', `/projects/${shop}`);
  await vi.waitFor(() => expect(homes.filter((h) => existsSync(h))).toEqual([]));
  expect(existsSync(other)).toBe(true);

  // Left by a project that was removed before the app did this.
  mkdirSync(homes[0]!);
  const next = await add('next');
  expect(next).toBe(shop);
  await vi.waitFor(() => expect(existsSync(homes[0]!)).toBe(false));
  expect(await call('GET', `/projects/${next}/team/rules`)).toMatchObject({ browser: 'any' });
});
