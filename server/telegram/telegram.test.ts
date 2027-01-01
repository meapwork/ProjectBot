import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { openDb } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { ACCESS_SETTINGS } from '../backup/copy.js';
import { migrateTeam } from '../team/schema.js';
import { TeamService } from '../team/service.js';
import { insertProject } from '../store.js';
import { registerTelegramRoutes } from './routes.js';
import { TelegramBridge } from './service.js';

const TOKEN = '123456789:ABCDEFGHijklmnopQRSTuvwx123456';

function fakeKey() {
  return {
    seal: async (text: string, about: string) => Buffer.from(`sealed:${about}:${text}`, 'utf8'),
    open: async (bytes: Uint8Array, about: string) => {
      const text = Buffer.from(bytes).toString('utf8');
      const prefix = `sealed:${about}:`;
      return text.startsWith(prefix) ? text.slice(prefix.length) : null;
    },
  };
}

function setup(fetchImpl?: typeof fetch) {
  const db = openDb(':memory:');
  migrateTeam(db);
  const projectId = insertProject(db, 'Garden', process.cwd());
  const team = new TeamService(db, {} as never);
  const atlas = team.createAgent(projectId, {
    name: 'Atlas',
    title: 'Lead',
    instructions: '',
    targets: [{ providerId: 'claude', model: 'haiku', reasoningEffort: null, accountId: null }],
    switchAtPercent: null,
    rules: null,
  });
  const quill = team.createAgent(projectId, {
    name: 'Quill',
    title: 'Writer',
    instructions: '',
    targets: [{ providerId: 'claude', model: 'haiku', reasoningEffort: null, accountId: null }],
    switchAtPercent: null,
    rules: null,
  });

  const sent: { chat_id: number; text: string }[] = [];
  const defaultFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/getMe')) {
      return new Response(JSON.stringify({ ok: true, result: { username: 'pb_test_bot' } }));
    }
    if (url.endsWith('/sendMessage')) {
      sent.push(JSON.parse(String(init?.body ?? '{}')) as { chat_id: number; text: string });
      return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }));
    }
    return new Response(JSON.stringify({ ok: true, result: [] }));
  };

  let clock = 1_800_000_000_000;
  const make = () =>
    new TelegramBridge(db, team, fakeKey(), {
      fetchFn: fetchImpl ?? defaultFetch,
      clock: () => clock,
      pollTimeoutSec: 0,
    });
  const bridge = make();
  const app = new Hono();
  registerTelegramRoutes(app, bridge);
  return {
    db,
    team,
    projectId,
    atlas,
    quill,
    sent,
    bridge,
    app,
    advance: (ms: number) => (clock += ms),
    restarted: make,
  };
}

describe('Telegram bridge (PM-1713)', () => {
  it('seals the token, never exposes it in status, and excludes settings from backups', async () => {
    const w = setup();
    const status = await w.bridge.configure({ token: TOKEN, bots: [w.atlas.id] });
    expect(status.configured).toBe(true);
    expect(status.botUsername).toBe('pb_test_bot');
    expect(status.pairing?.code).toMatch(/^[A-Z2-9]{8}$/);
    expect(JSON.stringify(status)).not.toContain(TOKEN);

    const row = w.db.prepare("SELECT value FROM settings WHERE key = 'telegram_bridge'").get() as {
      value: string;
    };
    expect(row.value).not.toContain(TOKEN);
    expect(ACCESS_SETTINGS).toContain('telegram_bridge');
  });

  it('rejects bad tokens and redacts them from error messages', async () => {
    const w = setup(async () => {
      throw new Error(`fetch failed for https://api.telegram.org/bot${TOKEN}/getMe`);
    });
    await expect(w.bridge.configure({ token: 'bad' })).rejects.toThrow('Check the token');
    let caught = '';
    try {
      await w.bridge.configure({ token: TOKEN });
    } catch (e) {
      caught = (e as Error).message;
    }
    expect(caught).not.toContain(TOKEN);
    expect(caught).toContain('[redacted]');
  });

  it('pairs only from a private chat, retires after 5 wrong codes, and ignores strangers', async () => {
    const w = setup();
    const status = await w.bridge.configure({ token: TOKEN, bots: [w.atlas.id] });
    const code = status.pairing!.code;

    // Group chats are silently ignored.
    await w.bridge.handleUpdate(
      {
        update_id: 1,
        message: { message_id: 1, chat: { id: -99, type: 'group' }, text: `/pair ${code}` },
      },
      TOKEN,
    );
    expect(w.bridge.status().pairedChat).toBeNull();

    // Unpaired private messages are ignored.
    await w.bridge.handleUpdate(
      {
        update_id: 2,
        message: {
          message_id: 2,
          chat: { id: 100, type: 'private' },
          from: { id: 10 },
          text: 'Hi',
        },
      },
      TOKEN,
    );
    expect(w.sent).toHaveLength(0);

    // 5 wrong codes retire the pairing code.
    for (let i = 0; i < 5; i++) {
      await w.bridge.handleUpdate(
        {
          update_id: 10 + i,
          message: {
            message_id: 10 + i,
            chat: { id: 100, type: 'private' },
            from: { id: 10 },
            text: '/pair WRONGCOD',
          },
        },
        TOKEN,
      );
    }
    expect(w.bridge.status().pairing).toBeNull();

    // Fresh code pairs the private chat.
    const fresh = w.bridge.startPairing().pairing!.code;
    await w.bridge.handleUpdate(
      {
        update_id: 20,
        message: {
          update_id: undefined,
          message_id: 20,
          chat: { id: 100, type: 'private' },
          from: { id: 10, first_name: 'Alex', username: 'alex' },
          text: `/pair ${fresh.toLowerCase()}`,
        } as never,
      },
      TOKEN,
    );
    expect(w.bridge.status().pairedChat?.label).toBe('Alex (@alex)');

    // Another user cannot send messages.
    await w.bridge.handleUpdate(
      {
        update_id: 21,
        message: {
          message_id: 21,
          chat: { id: 200, type: 'private' },
          from: { id: 20 },
          text: '/bots',
        },
      },
      TOKEN,
    );
    expect(w.sent.some((m) => m.chat_id === 200)).toBe(false);
  });

  it('routes /bots, /use, @Bot, /stop, long replies and approval notices', async () => {
    const w = setup();
    const stopSpy = vi.spyOn(w.team, 'stopTurn').mockResolvedValue({} as never);
    const code = (await w.bridge.configure({ token: TOKEN, bots: [w.atlas.id, w.quill.id] }))
      .pairing!.code;
    await w.bridge.handleUpdate(
      {
        update_id: 1,
        message: {
          message_id: 1,
          chat: { id: 100, type: 'private' },
          from: { id: 10, first_name: 'Alex' },
          text: `/pair ${code}`,
        },
      },
      TOKEN,
    );

    const send = (update_id: number, text: string) =>
      w.bridge.handleUpdate(
        {
          update_id,
          message: {
            message_id: update_id,
            chat: { id: 100, type: 'private' },
            from: { id: 10 },
            text,
          },
        },
        TOKEN,
      );

    await send(2, '/bots');
    expect(w.sent.at(-1)?.text).toContain('Atlas');
    expect(w.sent.at(-1)?.text).toContain('Quill');

    await send(3, '/use Quill');
    expect(w.sent.at(-1)?.text).toContain('Now writing to Quill');

    await send(4, 'Draft a short note');
    const quillMain = w.quill.threads[0]!.id;
    const msg = w.team.store.history(quillMain).at(-1)!;
    expect(msg.body).toBe('Draft a short note');

    // Long reply gets split into chunks <= 4000 characters.
    const longAnswer = `${'A'.repeat(3900)}\n${'B'.repeat(500)}`;
    w.team.store.patchMessage(msg.id, { status: 'completed', answer: longAnswer });
    w.sent.length = 0;
    await w.bridge.flushReplies();
    expect(w.sent.length).toBeGreaterThanOrEqual(2);
    expect(w.sent.every((s) => s.text.length <= 4000)).toBe(true);
    expect(w.sent.map((s) => s.text).join('\n')).toContain('BBBB');

    // @Atlas routes a single message to Atlas.
    await send(5, '@Atlas Check the board');
    const atlasMain = w.atlas.threads[0]!.id;
    expect(w.team.store.history(atlasMain).at(-1)?.body).toBe('Check the board');

    // /stop calls stopTurn on the active bot (Quill).
    await send(6, '/stop');
    expect(stopSpy).toHaveBeenCalledWith(quillMain);
  });

  it('answers after a restart, follows a message that was sent again, and tells of a stop once', async () => {
    const w = setup();
    vi.spyOn(w.team, 'stopTurn').mockResolvedValue({} as never);
    const { pairing } = await w.bridge.configure({ token: TOKEN, bots: [w.atlas.id] });
    let n = 0;
    const say = (text: string, bridge = w.bridge) =>
      bridge.handleUpdate(
        {
          update_id: ++n,
          message: {
            message_id: n,
            chat: { id: 100, type: 'private' },
            from: { id: 10, first_name: 'Alex' },
            text,
          },
        },
        TOKEN,
      );
    await say(`/pair ${pairing!.code}`);
    const { store } = w.team;
    const last = () => store.history(w.atlas.threads[0]!.id).at(-1)!;
    const told = async (bridge = w.bridge) => {
      w.sent.length = 0;
      await bridge.flushReplies();
      await bridge.flushReplies();
      return w.sent.map((s) => s.text);
    };

    await say('Is it done?');
    const first = last();
    store.patchMessage(first.id, { status: 'interrupted', reason: 'It was restarted' });
    const again = w.team.retry(first.id);
    store.patchMessage(again.id, { status: 'completed', answer: 'Yes, all of it.' });
    const next = w.restarted();
    expect(await told(next)).toEqual(['Atlas:\nYes, all of it.']);
    expect(await told(w.restarted())).toEqual([]);

    await say('And this?', next);
    store.patchMessage(last().id, { status: 'interrupted', reason: 'You stopped it' });
    expect(await told(next)).toEqual(['Atlas:\nStopped: You stopped it']);

    // Asked for in the chat, it was told there already.
    await say('One more', next);
    await say('/stop', next);
    store.patchMessage(last().id, { status: 'interrupted', reason: 'You stopped it' });
    expect(await told(next)).toEqual([]);

    // The same number, but of another message: an old backup was put back.
    await say('Old one', next);
    w.db
      .prepare("UPDATE team_messages SET created_at = 'other', status = 'completed' WHERE id = ?")
      .run(last().id);
    expect(await told(w.restarted())).toEqual([]);
    expect(ACCESS_SETTINGS).toContain("'telegram_waiting'");
  });

  it('refuses LAN and remote access on Telegram settings routes', async () => {
    const w = setup();
    expect((await w.app.request('/telegram')).status).toBe(200);
    expect((await w.app.request('/telegram', { headers: { [LAN_HEADER]: '1' } })).status).toBe(403);
    expect((await w.app.request('/telegram', { headers: { [REMOTE_HEADER]: '1' } })).status).toBe(
      403,
    );
    expect(
      (
        await w.app.request('/telegram/pair', {
          method: 'POST',
          headers: { [LAN_HEADER]: '1' },
        })
      ).status,
    ).toBe(403);
  });
});
