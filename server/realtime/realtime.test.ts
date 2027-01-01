import { Hono } from 'hono';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_SETTINGS } from '../backup/copy.js';
import type { BotBrowsers, BrowserThread } from '../browser/service.js';
import { openDb } from '../db.js';
import { UnconfirmedAction, type BotDesktops, type DesktopProgress } from '../desktop/service.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { VaultKey } from '../vault/key.js';
import { registerRealtimeRoutes } from './routes.js';
import { RealtimeService } from './service.js';

const dirs: string[] = [];
const dbs: ReturnType<typeof openDb>[] = [];
function makeCtx(fetchFn?: typeof fetch) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-realtime-'));
  dirs.push(dir);
  const db = openDb(':memory:');
  dbs.push(db);
  // Use a temporary key without starting PowerShell for every simulated task.
  // The Windows account lock has its own test in vault.test.ts.
  const key = new VaultKey(dir, false);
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

  it('lists the models that fit, asks nothing without a key, and hides the key in an error', async () => {
    const google = {
      models: [
        ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite', 'generateContent'],
        ['gemini-3.8-flash', 'Gemini 3.8 Flash', 'generateContent'],
        ['gemini-3.8-flash-tts', 'Speech', 'generateContent'],
        ['gemini-embedding-2', 'Embedding', 'embedContent'],
        ['gemma-4', 'Gemma', 'generateContent'],
      ].map(([id, displayName, method]) => ({
        name: `models/${id}`,
        displayName,
        supportedGenerationMethods: [method],
      })),
    };
    const openai = {
      data: [
        { id: 'gpt-6-luna', shutdown_date: null },
        { id: 'gpt-6-luna-2026-08-01' },
        { id: 'gpt-5.1', shutdown_date: '2026-01-01' },
        { id: 'gpt-4' },
        { id: 'gpt-realtime-3' },
        { id: 'gpt-6-sol' },
        { id: 'whisper-2' },
      ],
    };
    const seen: [string, Headers][] = [];
    let answer = (url: string) =>
      new Response(JSON.stringify(url.includes('googleapis') ? google : openai));
    const { service, app } = makeCtx((async (url: string, init: RequestInit) => {
      seen.push([url, new Headers(init.headers)]);
      return answer(url);
    }) as unknown as typeof fetch);
    const models = async () => (await (await app.request('/realtime/models')).json()) as unknown;

    expect(await models()).toEqual({ provider: 'gemini', models: [], error: null });
    expect(seen).toEqual([]);

    await service.configure({ apiKey: 'AIza-google-1234' });
    expect(await models()).toEqual({
      provider: 'gemini',
      models: [
        { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
      ],
      error: null,
    });
    expect(seen[0]![0]).not.toContain('AIza');
    expect(seen[0]![1].get('x-goog-api-key')).toBe('AIza-google-1234');

    await service.configure({ provider: 'openai', apiKey: 'sk-open-5678' });
    expect(await models()).toMatchObject({
      models: [{ id: 'gpt-6-sol' }, { id: 'gpt-6-luna' }],
    });
    expect(seen[1]![1].get('authorization')).toBe('Bearer sk-open-5678');

    answer = () => new Response('no such key sk-open-5678', { status: 401 });
    expect(await models()).toEqual({
      provider: 'openai',
      models: [],
      error: 'OpenAI HTTP 401: no such key [redacted]',
    });
    // Only a list: the control itself may still work.
    expect(service.status().error).toBeNull();
    for (const header of [LAN_HEADER, REMOTE_HEADER])
      expect((await app.request('/realtime/models', { headers: { [header]: '1' } })).status).toBe(
        403,
      );
  });

  it('never sends the key of one provider to the other', async () => {
    const { service } = makeCtx();
    await service.configure({ provider: 'gemini', apiKey: 'AIza-google-1234', enabled: true });
    await expect(service.configure({ provider: 'openai' })).rejects.toThrow(
      'The saved key is for Gemini. Paste one for OpenAI',
    );
    expect(service.status()).toMatchObject({ provider: 'gemini', keyHint: '…1234' });
    await service.configure({ provider: 'openai', apiKey: 'sk-open-5678' });
    expect(service.status()).toMatchObject({ provider: 'openai', keyHint: '…5678' });
  });

  it('moves a saved model that was retired to the one in its place', async () => {
    const { service } = makeCtx();
    for (const [provider, old, now] of [
      ['gemini', 'gemini-2.5-flash', 'gemini-3.5-flash-lite'],
      ['openai', 'gpt-4o-mini', 'gpt-6-luna'],
    ] as const) {
      await service.configure({ provider, model: old, apiKey: 'a-key-1234' });
      expect(service.status().model).toBe(now);
    }
    await service.configure({ model: 'gpt-6-sol' });
    expect(service.status().model).toBe('gpt-6-sol');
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

  it('uses the lowest supported thinking level for each known Gemini model', async () => {
    const configFor = async (model: string) => {
      const bodies: { model?: string; generationConfig?: Record<string, unknown> }[] = [];
      const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: JSON.stringify({ done: true, summary: 'ok' }) }] } },
            ],
          }),
          { status: 200 },
        );
      });
      const { service } = makeCtx(fetchFn as unknown as typeof fetch);
      await service.configure({
        provider: 'gemini',
        apiKey: 'AIza-demo-key',
        enabled: true,
        model,
      });
      const browsers = {
        state: () => null,
        window: () => ({ read: async () => 'A page', picture64: async () => 'Zg==' }),
      } as unknown as BotBrowsers;
      await service.driveBrowser(browsers, thread, undefined, 'Nothing to do');
      return bodies[0]?.generationConfig;
    };
    for (const model of [
      'gemini-3-flash-preview',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
    ]) {
      expect((await configFor(model))?.thinkingConfig, model).toEqual({ thinkingLevel: 'minimal' });
    }
    for (const model of [
      'gemini-3-pro-preview',
      'gemini-3.1-pro-preview',
      'gemini-3.7-flash',
      'gemini-3.8-flash',
    ]) {
      expect((await configFor(model))?.thinkingConfig, model).toEqual({ thinkingLevel: 'low' });
    }
    for (const model of ['gemini-2.5-pro', 'gemini-3.8-flash-tts', 'gemini-9-pro', 'gemma-4']) {
      expect((await configFor(model))?.thinkingConfig, model).toBeUndefined();
    }
  });

  it('replays once without thinking when Gemini refuses the setting and never repeats the action', async () => {
    const bodies: { generationConfig?: Record<string, unknown> }[] = [];
    let call = 0;
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      call++;
      if (call === 1) {
        return new Response(
          JSON.stringify({
            error: { message: 'Invalid JSON payload received. Unknown name "thinkingLevel".' },
          }),
          { status: 400 },
        );
      }
      const payload =
        call === 2 ? { action: 'click', ref: 'e12' } : { done: true, summary: 'Opened.' };
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
        }),
        { status: 200 },
      );
    });
    const { service } = makeCtx(fetchFn as unknown as typeof fetch);
    await service.configure({ provider: 'gemini', apiKey: 'AIza-demo-key', enabled: true });
    const click = vi.fn(async () => 'Moved.');
    const browsers = {
      state: () => null,
      window: () => ({
        read: async () => '[e12] link "Pricing"',
        picture64: async () => 'ZmFrZQ==',
        click,
      }),
    } as unknown as BotBrowsers;
    await service.driveBrowser(browsers, thread, undefined, 'Open pricing');
    expect(click).toHaveBeenCalledTimes(1);
    expect(call).toBe(3);
    expect(bodies[0]?.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    expect(bodies[1]?.generationConfig?.thinkingConfig).toBeUndefined();
    expect(bodies[2]?.generationConfig?.thinkingConfig).toBeUndefined();

    await service.driveBrowser(browsers, thread, undefined, 'Again');
    expect(call).toBe(4);
    expect(bodies[3]?.generationConfig?.thinkingConfig).toBeUndefined();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 'API key not valid.'],
    [400, 'The request includes an invalid thinking signature.'],
    [429, 'No quota for thinkingLevel.'],
  ])('does not retry other Gemini errors (%i, %s)', async (status, message) => {
    let call = 0;
    const fetchFn = vi.fn(async () => {
      call++;
      return new Response(JSON.stringify({ error: { message } }), { status });
    });
    const { service } = makeCtx(fetchFn as unknown as typeof fetch);
    await service.configure({ provider: 'gemini', apiKey: 'AIza-demo-key', enabled: true });
    const click = vi.fn(async () => 'Moved.');
    const browsers = {
      state: () => null,
      window: () => ({
        read: async () => '[e12] link "Pricing"',
        picture64: async () => 'ZmFrZQ==',
        click,
      }),
    } as unknown as BotBrowsers;
    await expect(service.driveBrowser(browsers, thread, undefined, 'Open pricing')).rejects.toThrow(
      `Gemini HTTP ${status}`,
    );
    expect(call).toBe(1);
    expect(click).not.toHaveBeenCalled();
  });

  it('does not start a fallback request if Stop arrived with the Gemini refusal', async () => {
    const stop = new AbortController();
    const fetchFn = vi.fn(async () => {
      stop.abort();
      return new Response('Unsupported thinking_level', { status: 400 });
    });
    const { service } = makeCtx(fetchFn);
    await service.configure({ apiKey: 'test', enabled: true });
    const outcome = await service.driveScreenUse({} as BotDesktops, 10, 'Save', {
      initial: '- [1] button "Save"',
      signal: stop.signal,
    });
    expect(outcome.kind).toBe('stopped');
    expect(fetchFn).toHaveBeenCalledTimes(1);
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
    expect(steps).toHaveBeenCalledWith(
      10,
      [open, first],
      expect.objectContaining({ finish: false }),
    );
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

  it('skips desktop screenshots when controls are listed, and takes one when asked to look', async () => {
    const { prompts, fetchFn } = saying(
      { action: 'press', name: 'Save' },
      { action: 'look' },
      { done: true, summary: 'Saved.' },
    );
    const look = vi.fn(async () => ({ text: 'ok', image: 'Zg==' }));
    const act = vi.fn(async () => 'Pressed Save.');
    const desktops = {
      state: () => null,
      read: async () => 'App: Notes\n- [1] button "Save"',
      look,
      act,
    } as unknown as BotDesktops;
    const said = await (await on(fetchFn)).driveDesktop(desktops, 10, 'Save the note');
    expect(prompts).toHaveLength(3);
    expect(act).toHaveBeenCalledTimes(1);
    // Skipped on steps 1 and 2 because UI Automation controls were present; taken once after {"action":"look"}.
    expect(look).toHaveBeenCalledTimes(1);
    expect(said).toContain('Saved.');
  });

  it('uses pre-scanned window text on step 0 in driveScreenUse and hands off when needed', async () => {
    const { prompts, fetchFn } = saying(
      { action: 'press', name: 'Save' },
      { done: true, summary: 'Done' },
    );
    const read = vi.fn(async () => 'App: Notes\n- [1] button "Save"');
    const look = vi.fn(async () => ({ text: 'ok', image: 'Zg==' }));
    const act = vi.fn(async (_thread, _step, progress: DesktopProgress) => {
      progress.completed = 1;
      return 'Pressed Save.';
    });
    const desktops = { state: () => null, read, look, act } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, 'Save it', {
      initial: 'App: Notes\n- [1] button "Save"',
    });
    expect(out.kind).toBe('done');
    expect(out.acted).toBe(true);
    // Step 0 reused initial text without calling read; step 1 called read once; look was never needed.
    expect(read).toHaveBeenCalledTimes(1);
    expect(look).not.toHaveBeenCalled();
    expect(prompts[0]).toContain('"handoff":true');

    const handoff = saying({ handoff: true, why: 'needs git' });
    const res = await (
      await on(handoff.fetchFn)
    ).driveScreenUse(desktops, 10, 'Check git log', {
      initial: 'App: Notes\n- [1] button "Save"',
    });
    expect(res).toEqual({ kind: 'handoff', acted: false, steps: [] });

    const abort = new AbortController();
    abort.abort();
    const stopped = await (
      await on(handoff.fetchFn)
    ).driveScreenUse(desktops, 10, 'Stop', {
      signal: abort.signal,
    });
    expect(stopped.kind).toBe('stopped');
  });

  it('hands off mid-task after confirmed steps, keeping them for the bot', async () => {
    const stall = saying(
      { action: 'press', name: 'Save' },
      { handoff: true, why: 'needs a file dialog' },
    );
    const act = vi.fn(async (_thread: number, _step: unknown, progress: DesktopProgress) => {
      progress.completed = 1;
      return 'Pressed Save.';
    });
    const desktops = {
      state: () => null,
      read: vi.fn(async () => 'App: Notes\n- [1] button "Save"'),
      look: vi.fn(async () => ({ text: 'ok', image: 'Zg==' })),
      act,
    } as unknown as BotDesktops;
    const out = await (
      await on(stall.fetchFn)
    ).driveScreenUse(desktops, 10, 'Save it everywhere', {
      initial: 'App: Notes\n- [1] button "Save"',
    });
    expect(out.kind).toBe('handoff');
    expect(out.acted).toBe(true);
    expect(out.steps.join('\n')).toContain('Save');
    expect(out.summary).toContain('file dialog');
  });

  it('hands over only confirmed actions and the window after them, even at the step limit', async () => {
    const { fetchFn } = saying({
      steps: [
        { do: 'open', app: 'Notes' },
        { do: 'type', name: 'Title', text: 'private text' },
        { do: 'press', name: 'Publish' },
      ],
    });
    const after = 'App: Notes\n- [2] button "Close"';
    const steps = vi.fn(async (_thread, _steps, progress: DesktopProgress) => {
      progress.completed = 2;
      progress.reading = after;
      return '2 of 3 steps were done. Then: no Publish button.\n' + after;
    });
    const desktops = { state: () => null, steps } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, 'Write the title', {
      initial: 'App: Before\n- [1] button "Old"',
      maxSteps: 3,
    });
    expect(out).toMatchObject({
      kind: 'handoff',
      acted: true,
      steps: ['1. open Notes -> ok', '2. type Title -> ok'],
      after,
    });
    expect(JSON.stringify(out)).not.toMatch(/Publish|private text|Old/);
    expect(steps).toHaveBeenCalledOnce();
  });

  it('stops on a lost second reply even after a confirmed press', async () => {
    const { fetchFn } = saying(
      { action: 'press', name: 'Next' },
      { action: 'press', name: 'Send' },
      { handoff: true },
    );
    const act = vi.fn(async (_thread, _step, progress: DesktopProgress) => {
      if (act.mock.calls.length > 1) throw new UnconfirmedAction('Check the screen.');
      progress.completed = 1;
      progress.reading = 'App: Notes\n- [2] button "Send"';
      return progress.reading;
    });
    const desktops = { state: () => null, act } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, 'Send it', {
      initial: 'App: Notes\n- [1] button "Next"',
    });
    expect(out).toMatchObject({ kind: 'failed', acted: true, summary: 'Check the screen.' });
    expect(out.steps).toEqual(['1. press Next -> ok']);
    expect(act).toHaveBeenCalledTimes(2);
  });

  it('hands over a stalled batch without repeating its first click or listing a missed one', async () => {
    const batch = {
      steps: [
        { do: 'click', x: 0, y: 9 },
        { do: 'click', x: 12, y: 9 },
      ],
    };
    const { fetchFn } = saying(batch, batch);
    const steps = vi.fn(async (_thread, _steps, progress: DesktopProgress) => {
      progress.completed = 1;
      return '1 of 2 steps were done. Then: the window changed.';
    });
    const desktops = {
      state: () => null,
      read: async () => 'App: Changed',
      look: async () => ({ text: 'ok', image: 'Zg==' }),
      steps,
    } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, 'Open the menu', {
      initial: 'App: Before',
    });
    expect(out).toMatchObject({
      kind: 'handoff',
      steps: ['1. click at 0,9 -> ok'],
      after: 'App: Changed',
    });
    expect(steps).toHaveBeenCalledOnce();
  });

  it('reports confirmed steps as they happen and gives a correction the earlier goal and steps', async () => {
    const { prompts, fetchFn } = saying(
      { action: 'press', name: 'Save' },
      { done: true, summary: 'Saved.' },
    );
    const act = vi.fn(async (_thread: number, _step: unknown, progress: DesktopProgress) => {
      progress.completed = 1;
      return 'Pressed Save.';
    });
    const seen: string[][] = [];
    const desktops = {
      state: () => null,
      read: async () => initial,
      act,
    } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, 'Make it blue instead', {
      initial,
      before: { goal: 'Fill in the form', steps: ['1. press Save -> ok'] },
      confirmed: (list) => seen.push([...list]),
    });
    expect(out.kind).toBe('done');
    expect(seen).toEqual([['1. press Save -> ok']]);
    expect(prompts[0]).toContain('Fill in the form');
    expect(prompts[0]).toContain('1. press Save -> ok');
    expect(prompts[0]).toContain('Do not repeat them');
    expect(prompts[0]).toContain('may or may not have happened');
  });

  it('reports the confirmed part of a batch when the owner stops before the rest', async () => {
    const { fetchFn } = saying({
      steps: [
        { do: 'press', name: 'Save' },
        { do: 'press', name: 'Close' },
      ],
    });
    const abort = new AbortController();
    const steps = vi.fn(async (_t: number, _s: unknown, progress: DesktopProgress) => {
      progress.completed = 1;
      abort.abort();
      return '1 of 2 steps were done. Then: no Close button.';
    });
    const seen: string[][] = [];
    const desktops = {
      state: () => null,
      read: async () => initial,
      steps,
    } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, 'Save and close', {
      initial,
      signal: abort.signal,
      confirmed: (list) => seen.push([...list]),
    });
    expect(out.kind).toBe('stopped');
    expect(seen).toEqual([['1. press Save -> ok']]);
  });

  it('adds no correction context to an ordinary direct task', async () => {
    const { prompts, fetchFn } = saying({ done: true, summary: 'Nothing to do.' });
    const desktops = { state: () => null } as unknown as BotDesktops;
    const out = await (await on(fetchFn)).driveScreenUse(desktops, 10, 'Save', { initial });
    expect(out).toMatchObject({ kind: 'done', acted: false });
    expect(prompts[0]).not.toContain('interrupted an earlier request');
    expect(prompts[0]).not.toContain('Windows confirmed these steps');
  });

  it('finishes in one model round trip when finish:true succeeds, and reuses desktop_open reading', async () => {
    const oneShot = saying({
      steps: [{ do: 'press', name: 'Save' }],
      finish: true,
      summary: 'Saved.',
    });
    const steps = vi.fn(async (_thread, _steps, progress: DesktopProgress) => {
      progress.completed = 1;
      return 'All 1 steps were done.\nChanged:\n- saved';
    });
    const read = vi.fn(async () => 'App: Notes\n- [1] button "Save"');
    const look = vi.fn(async () => ({ text: 'ok', image: 'Zg==' }));
    const desktops = { state: () => null, read, look, steps } as unknown as BotDesktops;
    const out = await (
      await on(oneShot.fetchFn)
    ).driveScreenUse(desktops, 10, 'Save it', {
      initial: 'App: Notes\n- [1] button "Save"',
      recent: ['scrolled down in Notes'],
    });
    expect(out.kind).toBe('done');
    expect(out.summary).toBe('Saved.');
    expect(oneShot.prompts).toHaveLength(1);
    expect(oneShot.prompts[0]).toContain('scrolled down in Notes');
    expect(read).not.toHaveBeenCalled();

    // When desktop_open returns the full window reading, the next step reuses it without calling desktop_read.
    const openThenPress = saying(
      { action: 'open', app: 'Calculator' },
      { action: 'press', name: 'Four', finish: true, summary: 'Done' },
    );
    const open = vi.fn(async () => 'App: Calculator\n- [1] button "Four"');
    const act = vi.fn(async (_thread, _step, progress: DesktopProgress) => {
      progress.completed = 1;
      return 'Pressed Four.';
    });
    const desktops2 = { state: () => null, read, look, open, act } as unknown as BotDesktops;
    const out2 = await (
      await on(openThenPress.fetchFn)
    ).driveScreenUse(desktops2, 10, 'Open Calculator and press four', {
      initial: 'App: Notes\n- [1] button "Save"',
    });
    expect(out2.kind).toBe('done');
    expect(openThenPress.prompts).toHaveLength(2);
    expect(read).not.toHaveBeenCalled();
  });

  const initial = 'App: Notes\n- [1] button "Save"';

  it('times each direct model reply without counting Windows calls as model trips', async () => {
    const { fetchFn } = saying({ action: 'look' }, { action: 'press', name: 'Save', finish: true });
    let now = Date.now();
    const times: number[] = [];
    const service = await on(async (...args) => {
      now += times.length ? 230 : 110;
      return fetchFn(...args);
    });
    const desktops = {
      state: () => null,
      read: async () => {
        now += 80;
        return initial;
      },
      look: async () => {
        now += 60;
        return { text: 'Notes', image: 'YQ==' };
      },
      act: async (_thread: number, _step: unknown, progress: DesktopProgress) => {
        now += 40;
        progress.completed = 1;
        return 'Pressed Save.';
      },
    } as unknown as BotDesktops;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const result = await service.driveScreenUse(desktops, 10, 'Save', {
        modelTime: (ms) => times.push(ms),
      });
      expect(result.kind).toBe('done');
      expect(times).toEqual([110, 230]);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps a label with its number and never turns missing text into an empty replacement', async () => {
    const { fetchFn } = saying(
      { action: 'type', name: 'Title', n: 3, enter: true, finish: true },
      { action: 'type', name: 'Title', n: 3, text: 'Draft' },
      { action: 'press', n: 2, name: 'Save', finish: true },
    );
    const act = vi.fn(async (_thread, _step, progress: DesktopProgress) => {
      progress.completed = 1;
      return 'Done.';
    });
    const desktops = {
      state: () => null,
      read: async () => initial,
      act,
    } as unknown as BotDesktops;
    const out = await (await on(fetchFn)).driveScreenUse(desktops, 10, 'Save a draft', { initial });
    expect(out.kind).toBe('done');
    expect(act.mock.calls.map(([, step]) => step)).toEqual([
      { do: 'type', name: 'Title', n: 3, text: 'Draft', enter: false, add: false },
      { do: 'press', name: 'Save', n: 2 },
    ]);
  });

  it('can still hand back a provider failure before any action', async () => {
    const service = await on(async () => {
      throw new Error('Network down');
    });
    const desktops = { state: () => null } as unknown as BotDesktops;
    const result = await service.driveScreenUse(desktops, 10, 'Save', { initial });
    expect(result).toEqual({ kind: 'handoff', acted: false, steps: [] });
  });

  it('uses the post-action reading once, even after a batch stops partway through', async () => {
    const { prompts, fetchFn } = saying(
      {
        steps: [
          { do: 'press', name: 'Save' },
          { do: 'press', name: 'Close' },
        ],
        finish: true,
      },
      { action: 'press', name: 'Dismiss', finish: true },
    );
    const read = vi.fn(async () => initial);
    const steps = vi.fn(async (_thread, _steps, progress: DesktopProgress) => {
      progress.completed = 1;
      progress.reading = 'App: Notes\n- [3] button "Dismiss"';
      return '1 of 2 steps were done. Then: no Close button.\n' + progress.reading;
    });
    const act = vi.fn(async (_thread, _step, progress: DesktopProgress) => {
      progress.completed = 1;
      return 'Done.';
    });
    const desktops = { state: () => null, read, steps, act } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, 'Save and close', { initial });
    expect(out).toMatchObject({ kind: 'done', acted: true });
    expect(out.steps).toEqual(['1. press Save -> ok', '3. press Dismiss -> ok']);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('1 of 2 steps');
    expect(prompts[1]?.match(/button "Dismiss"/g)).toHaveLength(1);
    expect(read).not.toHaveBeenCalled();
    expect(steps).toHaveBeenCalledOnce();
    expect(act).toHaveBeenCalledOnce();
  });

  it.each(['press', 'steps'])(
    'never retries an unconfirmed %s, even with finish true',
    async (kind) => {
      const { prompts, fetchFn } = saying(
        kind === 'press'
          ? { action: 'press', name: 'Save', finish: true }
          : { steps: [{ do: 'press', name: 'Save' }], finish: true },
      );
      const invoke = vi.fn(async () => {
        throw new UnconfirmedAction('The app did not confirm the press.');
      });
      const desktops = {
        state: () => null,
        read: async () => initial,
        act: invoke,
        steps: invoke,
      } as unknown as BotDesktops;
      const out = await (await on(fetchFn)).driveScreenUse(desktops, 10, 'Save', { initial });
      expect(out).toMatchObject({
        kind: 'failed',
        acted: false,
        summary: 'The app did not confirm the press.',
      });
      expect(prompts).toHaveLength(1);
      expect(invoke).toHaveBeenCalledOnce();
    },
  );

  it('hands a model outage after a press to the bot with the press as context, without repeating it', async () => {
    const { fetchFn } = saying({ action: 'press', name: 'Save' });
    const act = vi.fn(async (_thread, _step, progress: DesktopProgress) => {
      progress.completed = 1;
      progress.reading = 'App: Notes\n- [2] button "Close"';
      return progress.reading;
    });
    const desktops = {
      state: () => null,
      read: async () => initial,
      act,
    } as unknown as BotDesktops;
    const service = await on(async (...args) => {
      if (act.mock.calls.length) throw new Error('No network');
      return fetchFn(...args);
    });
    const result = await service.driveScreenUse(desktops, 10, 'Save it and close', { initial });
    expect(result).toMatchObject({ kind: 'handoff', acted: true, steps: ['1. press Save -> ok'] });
    expect(result.summary).toMatch(/lost contact/i);
    expect(act).toHaveBeenCalledOnce();
  });

  it('answers a question about Done in another language without asking for a desktop action', async () => {
    const summary = '这个按钮写着「Done」。';
    const { fetchFn, prompts } = saying({ done: true, summary });
    const desktops = { state: () => null } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, '按钮上写着什么？', { initial });
    expect(out).toMatchObject({ kind: 'done', acted: false, summary });
    expect(prompts).toHaveLength(1);
  });

  it('does not treat a read, a look or an empty Done as an action', async () => {
    const { fetchFn, prompts } = saying(
      { action: 'read', finish: true },
      { action: 'look' },
      { done: true, summary: 'Done.' },
    );
    const desktops = {
      state: () => null,
      read: async () => initial,
      look: async () => ({ text: 'Notes', image: 'YQ==' }),
    } as unknown as BotDesktops;
    const out = await (await on(fetchFn)).driveScreenUse(desktops, 10, 'Save it', { initial });
    expect(out).toMatchObject({ kind: 'failed', acted: false });
    expect(out.summary).not.toMatch(/^Done/);
    expect(prompts).toHaveLength(4);
  });

  it('will not accept a request for a new picture as a completed click', async () => {
    const { fetchFn } = saying({ action: 'click_at', x: 4, y: 5, finish: true });
    const clickAt = vi.fn(async () => ({
      text: 'Nothing was clicked. New picture.',
      image: 'YQ==',
    }));
    const desktops = {
      state: () => null,
      look: async () => ({ text: 'Notes', image: 'YQ==' }),
      clickAt,
    } as unknown as BotDesktops;
    const out = await (
      await on(fetchFn)
    ).driveScreenUse(desktops, 10, 'Close it', { initial: 'Canvas', maxSteps: 1 });
    expect(out).toMatchObject({ kind: 'failed', acted: false });
    expect(clickAt).toHaveBeenCalledOnce();
  });
});
