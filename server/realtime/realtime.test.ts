import { Hono } from 'hono';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_SETTINGS } from '../backup/copy.js';
import type { BotBrowsers, BrowserThread } from '../browser/service.js';
import { openDb } from '../db.js';
import type { BotDesktops } from '../desktop/service.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { VaultKey } from '../vault/key.js';
import { registerRealtimeRoutes } from './routes.js';
import { RealtimeService } from './service.js';

const dirs: string[] = [];
const dbs: ReturnType<typeof openDb>[] = [];
function makeCtx(fetchFn?: typeof fetch) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-realtime-'));
  dirs.push(dir);
  const db = openDb(dir);
  dbs.push(db);
  const key = new VaultKey(dir);
  const service = new RealtimeService(db, key, { fetchFn });
  const app = new Hono();
  registerRealtimeRoutes(app, service);
  return { db, key, service, app };
}

const thread: BrowserThread = {
  projectId: 1,
  threadId: 10,
  agentId: 2,
  agentName: 'Scout',
};

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('RealtimeService routes and storage', () => {
  it('refuses LAN and remote clients on every route with 403', async () => {
    const { app } = makeCtx();
    for (const [header, method] of [
      [LAN_HEADER, 'GET'],
      [REMOTE_HEADER, 'GET'],
      [LAN_HEADER, 'PUT'],
      [REMOTE_HEADER, 'PUT'],
      [LAN_HEADER, 'DELETE'],
      [REMOTE_HEADER, 'DELETE'],
    ] as const) {
      const res = await app.request('/realtime', {
        method,
        headers: { [header]: '1', 'Content-Type': 'application/json' },
        body: method === 'PUT' ? JSON.stringify({ enabled: false }) : undefined,
      });
      expect(res.status).toBe(403);
    }
  });

  it('seals the API key, never stores plaintext, excludes it from backups, and removes it', async () => {
    const { db, service, app } = makeCtx();
    const secret = 'sk-test-secret-value-9876';
    const put = await app.request('/realtime', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        apiKey: secret,
        enabled: true,
        maxSteps: 8,
      }),
    });
    expect(put.status).toBe(200);
    const status = (await put.json()) as {
      configured: boolean;
      enabled: boolean;
      provider: string;
      keyHint: string;
      maxSteps: number;
    };
    expect(status.configured).toBe(true);
    expect(status.enabled).toBe(true);
    expect(status.provider).toBe('openai');
    expect(status.keyHint).toBe('…9876');
    expect(status.maxSteps).toBe(8);
    expect(JSON.stringify(status)).not.toContain(secret);

    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('realtime_control') as {
      value: string;
    };
    expect(row.value).not.toContain(secret);

    const matched = db.prepare(`SELECT key FROM settings WHERE ${ACCESS_SETTINGS}`).all() as {
      key: string;
    }[];
    expect(matched.map((r) => r.key)).toContain('realtime_control');

    const del = await app.request('/realtime', { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect(service.isEnabled()).toBe(false);
    expect(service.status().configured).toBe(false);
  });

  it('redacts the API key from provider errors', async () => {
    const secret = 'AIzaSyTESTKEY1234567890';
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get('x-goog-api-key')).toBe(secret);
      expect(init.signal).toBeInstanceOf(AbortSignal);
      return new Response(`bad key ${secret}`, { status: 401 });
    });
    const { service } = makeCtx(fetchFn as unknown as typeof fetch);
    await service.configure({ provider: 'gemini', apiKey: secret, enabled: true });

    const browsers = {
      state: () => null,
      window: () => ({
        read: async () => 'Example page',
        picture64: async () => 'abc123',
      }),
    } as unknown as BotBrowsers;

    await expect(service.driveBrowser(browsers, thread, undefined, 'Check page')).rejects.toThrow(
      /\[redacted\]/,
    );
    expect(fetchFn.mock.calls[0]![0]).not.toContain(secret);
    expect(service.status().error).not.toContain(secret);
    expect(service.status().error).toContain('[redacted]');
  });
});

describe('RealtimeService drive loops', () => {
  it('runs a multi-step Gemini browser loop without audio output and stops cleanly on done', async () => {
    let call = 0;
    const bodies: unknown[] = [];
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      call++;
      const payload =
        call === 1
          ? { action: 'click', ref: 'e12' }
          : { done: true, summary: 'Opened Pricing page.' };
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
        }),
        { status: 200 },
      );
    });

    const { service } = makeCtx(fetchFn as unknown as typeof fetch);
    await service.configure({ provider: 'gemini', apiKey: 'AIza-demo-key', enabled: true });
    const click = vi.fn(async () => 'Moved to Pricing.');
    const browsers = {
      state: () => null,
      window: () => ({
        read: async () => '[e12] link "Pricing"',
        picture64: async () => 'ZmFrZQ==',
        click,
      }),
    } as unknown as BotBrowsers;

    const result = await service.driveBrowser(browsers, thread, undefined, 'Open pricing');
    expect(click).toHaveBeenCalledWith('e12');
    expect(result).toContain('click e12 -> ok');
    expect(result).toContain('Opened Pricing page.');
    expect(JSON.stringify(bodies)).not.toContain('"AUDIO"');
  });

  it('falls back to text-only when screenshot is blocked by a password field and stops on serious confirmation', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        modalities?: string[];
        messages: { content: { type: string }[] }[];
      };
      expect(body.modalities).toEqual(['text']);
      expect(body.messages[0]?.content.some((p) => p.type === 'image_url')).toBe(false);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ action: 'click', ref: 'e9' }) } }],
        }),
        { status: 200 },
      );
    });

    const { service } = makeCtx(fetchFn as unknown as typeof fetch);
    await service.configure({ provider: 'openai', apiKey: 'sk-demo-key', enabled: true });
    let asked: string | null = null;
    const browsers = {
      state: () => ({ asked }),
      window: () => ({
        read: async () => '[e9] button "Place order"',
        picture64: async () => {
          throw new Error('A password field is visible');
        },
        click: async () => {
          asked = 'May it press "Place order"?';
          return 'Not pressed yet: the app shows the owner this question.';
        },
      }),
    } as unknown as BotBrowsers;

    const result = await service.driveBrowser(browsers, thread, undefined, 'Submit order');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result).toContain('Not pressed yet');
  });

  it('stops desktop drive immediately when the owner stopped or must approve an app', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ action: 'open', app: 'Calculator' }) }],
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    const { service } = makeCtx(fetchFn as unknown as typeof fetch);
    await service.configure({ provider: 'gemini', apiKey: 'AIza-desk-key', enabled: true });
    let asked: object | null = null;
    const desktops = {
      state: () => ({ asked }),
      read: async () => 'Desktop ready',
      look: async () => ({ text: 'ok', image: 'ZmFrZQ==' }),
      open: async () => {
        asked = { id: 'a' };
        return 'May it use Calculator? End your turn and wait for the owner.';
      },
    } as unknown as BotDesktops;

    const result = await service.driveDesktop(desktops, thread.threadId, 'Open Calculator');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result).toContain('May it use Calculator?');
  });

  /** A model that says these things one after the other. */
  const saying = (...answers: object[]) => {
    const prompts: string[] = [];
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        contents: { parts: { text?: string }[] }[];
      };
      prompts.push(body.contents[0]!.parts[0]!.text!);
      const text = JSON.stringify(answers[Math.min(prompts.length, answers.length) - 1]);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
    });
    return { prompts, fetchFn: fetchFn as unknown as typeof fetch };
  };
  const on = async (fetchFn: typeof fetch) => {
    const { service } = makeCtx(fetchFn);
    await service.configure({ provider: 'gemini', apiKey: 'AIza-demo-key', enabled: true });
    return service;
  };

  it('does several steps at once, counts each, and never writes down what it typed', async () => {
    const { prompts, fetchFn } = saying(
      {
        steps: [
          { do: 'type', name: 'Street', text: 'Hill road 4' },
          { do: 'click', name: 'Next' },
          { do: 'press', key: 'Tab' },
        ],
      },
      { done: true, summary: 'Filled in.' },
    );
    const service = await on(fetchFn);
    const steps = vi.fn(
      async (all: unknown[]) => `All ${all.length} steps were done.\n\nPage: Next`,
    );
    const browsers = {
      state: () => null,
      window: () => ({ read: async () => 'A form', picture64: async () => 'Zg==', steps }),
    } as unknown as BotBrowsers;
    const said = await service.driveBrowser(browsers, thread, undefined, 'Fill it in', 2);
    // Two were left of the limit, so the third is not done.
    expect(steps.mock.calls[0]![0]).toHaveLength(2);
    expect(prompts).toHaveLength(1);
    expect(said).toContain('1-2. type Street, click Next -> All 2 steps were done.');
    expect(said).toContain('Reached the 2-step limit');
    expect(said).not.toContain('Hill road');
  });

  it('may correct a step that did not work, but not for ever', async () => {
    const { prompts, fetchFn } = saying(
      { action: 'click', ref: 'e1' },
      { action: 'click', ref: 'e2' },
      { done: true, summary: 'Done.' },
    );
    const click = vi.fn(async (ref: string) => {
      if (ref === 'e1') throw new Error('e1 is not on the page now.');
      return 'Page: Next';
    });
    const browsers = {
      state: () => null,
      window: () => ({ read: async () => 'A page', picture64: async () => 'Zg==', click }),
    } as unknown as BotBrowsers;
    const said = await (await on(fetchFn)).driveBrowser(browsers, thread, undefined, 'Go on');
    expect(prompts[1]).toContain('did not work: e1 is not on the page now.');
    expect(said).toContain('Done.');

    const stuck = saying({ action: 'click', ref: 'e1' });
    await (await on(stuck.fetchFn)).driveBrowser(browsers, thread, undefined, 'Go on');
    expect(stuck.prompts).toHaveLength(3);
  });

  it('counts opening the app in the limit for a desktop batch', async () => {
    const open = { do: 'open', app: 'Calculator' };
    const first = { do: 'press', name: 'Four' };
    const { prompts, fetchFn } = saying({ steps: [open, first, { do: 'press', name: 'Eight' }] });
    const steps = vi.fn(async () => 'All 2 steps were done.');
    const desktops = {
      state: () => null,
      read: async () => 'Desktop ready',
      look: async () => ({ text: 'ok', image: 'Zg==' }),
      steps,
    } as unknown as BotDesktops;
    const said = await (await on(fetchFn)).driveDesktop(desktops, 10, 'Use Calculator', 2);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('"do":"open"');
    expect(steps).toHaveBeenCalledWith(10, [open, first]);
    expect(said).toContain('Reached the 2-step limit');
  });

  it('ends when the owner stops it in an app', async () => {
    const { prompts, fetchFn } = saying({ action: 'press', name: 'Equals' });
    let stopped = false;
    const desktops = {
      state: () => null,
      read: async () => {
        if (stopped) throw new Error('The owner stopped you.');
        return 'Calculator';
      },
      look: async () => ({ text: 'ok', image: 'Zg==' }),
      act: async () => {
        stopped = true;
        throw new Error('The owner stopped you.');
      },
    } as unknown as BotDesktops;
    const said = await (await on(fetchFn)).driveDesktop(desktops, 10, 'Add');
    expect(prompts).toHaveLength(1);
    expect(said).toContain('The owner stopped you.');
  });
});
