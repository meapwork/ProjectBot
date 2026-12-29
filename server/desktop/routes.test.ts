import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { TeamError, type TeamService } from '../team/service.js';
import { registerDesktopRoutes } from './routes.js';
import type { BotDesktops } from './service.js';

it('takes the owner’s yes on this computer only', async () => {
  const allow = vi.fn(async () => undefined);
  const app = new Hono();
  app.onError((e, c) =>
    c.json({ error: e.message }, e instanceof TeamError ? (e.status as 403) : 500),
  );
  registerDesktopRoutes(
    app,
    { available: true, allow } as unknown as BotDesktops,
    { browserThread: (threadId: number) => ({ threadId }) } as unknown as TeamService,
  );
  const post = (headers: Record<string, string>) =>
    app.request('/team/threads/7/desktop/allow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ id: 'q', allow: true }),
    });
  for (const header of [LAN_HEADER, REMOTE_HEADER]) {
    expect((await post({ [header]: '1' })).status).toBe(403);
    const seen = await app.request('/desktop', { headers: { [header]: '1' } });
    expect(await seen.json()).toEqual({ available: true, here: false });
  }
  expect(allow).not.toHaveBeenCalled();
  expect((await post({})).status).toBe(204);
  expect(allow).toHaveBeenCalledWith(7, 'q', true);
});
