import { describe, expect, it } from 'vitest';
import { Channel } from '../agents/structured/channel.js';
import { ClaudeProtocol } from '../agents/structured/claude.js';
import { CodexProtocol } from '../agents/structured/codex.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { noteTurn, usedIn } from './book.js';
import { claudeTokens, listedModel, sum, tokensOf } from './tokens.js';

describe('tokens, as each tool reported them', () => {
  it('counts what came from the cache once', () => {
    // Codex and Grok: part of the input. The first has no total.
    expect(tokensOf({ input_tokens: 13279, cached_input_tokens: 9856, output_tokens: 6 })).toEqual({
      input: 3423,
      cached: 9856,
      output: 6,
    });
    expect(
      tokensOf({
        inputTokens: 22567,
        outputTokens: 44,
        totalTokens: 22611,
        cachedReadTokens: 1664,
        reasoningTokens: 43,
      }),
    ).toEqual({ input: 20903, cached: 1664, output: 44 });
    // Antigravity: beside the input.
    expect(
      tokensOf({
        inputTokens: 24521,
        outputTokens: 646,
        cachedReadTokens: 47615,
        cachedWriteTokens: 0,
        thoughtTokens: 411,
        totalTokens: 72782,
      }),
    ).toEqual({ input: 24521, cached: 47615, output: 646 });
    // OpenCode: what it thought is beside the output.
    expect(
      tokensOf({ inputTokens: 28408, outputTokens: 12, totalTokens: 28436, thoughtTokens: 16 }),
    ).toEqual({ input: 28408, cached: 0, output: 28 });
    expect(tokensOf({})).toBeNull();
  });

  it('takes every model of a turn of Claude Code', () => {
    const usage = {
      inputTokens: 2,
      outputTokens: 69,
      cacheReadInputTokens: 10,
      cacheCreationInputTokens: 100,
    };
    expect(claudeTokens({ model_usage_since_last_result: { a: usage, b: usage } })).toEqual({
      input: 204,
      cached: 20,
      output: 138,
      ran: ['a', 'b'],
    });
    expect(
      claudeTokens({ usage: { input_tokens: 2, output_tokens: 5, cache_read_input_tokens: 9 } }),
    ).toEqual({ input: 2, cached: 9, output: 5 });
  });
});

it('lists a turn under the model that answered when the chosen one did not run', () => {
  const ran = ['claude-sonnet-9', 'claude-haiku-9'];
  expect(listedModel('haiku', ['claude-sonnet-9'])).toBe('claude-sonnet-9');
  expect(listedModel('claude-haiku-8', ran)).toBe('claude-sonnet-9');
  // A helper beside it, a long context, the tool's own choice, and a tool that names none.
  for (const chosen of ['haiku', 'sonnet', 'sonnet[1m]', 'claude-haiku-9', 'default', null])
    expect(listedModel(chosen, ran)).toBe(chosen);
  expect(listedModel('gpt-9')).toBe('gpt-9');
  const step = (name: string) => ({ input: 1, cached: 0, output: 1, ran: [name] });
  expect(sum([step('a'), step('b'), null, step('a')])).toMatchObject({ input: 3, ran: ['a', 'b'] });
});

describe('a connection', () => {
  it('has one count per turn, and none for a turn whose tool gave none', () => {
    const channel = new Channel();
    const sent: Record<string, unknown>[] = [];
    channel.attach(new ClaudeProtocol(channel, (m) => sent.push(m as never)));
    const end = (more: object) =>
      channel.receive({
        type: 'result',
        is_error: false,
        user_message_uuids: [sent.findLast((m) => m.type === 'user')!.uuid],
        ...more,
      });
    const say = () =>
      channel.receive({
        type: 'assistant',
        parent_tool_use_id: null,
        message: { content: [{ type: 'text', text: 'Hello' }] },
      });
    channel.send('1', 'hi');
    say();
    end({ usage: { input_tokens: 3, output_tokens: 4 } });
    channel.send('2', 'hi');
    say();
    end({});
    expect(channel.spent()).toEqual([{ input: 3, cached: 0, output: 4 }, null]);
    expect(channel.spent()).toEqual([]);
  });

  it('adds up the requests of a turn of Codex, each once', () => {
    const channel = new Channel();
    channel.attach(new CodexProtocol(channel, () => undefined, {} as never));
    const tell = (total: number) =>
      channel.receive({
        method: 'thread/tokenUsage/updated',
        params: {
          tokenUsage: {
            total: { totalTokens: total },
            last: { inputTokens: 10, cachedInputTokens: 4, outputTokens: 1, totalTokens: 11 },
          },
        },
      });
    tell(100); // On resuming: of before.
    channel.send('1', 'hi');
    channel.receive({ method: 'turn/started', params: { turn: { id: 't' } } });
    tell(111);
    tell(111);
    tell(122);
    channel.receive({
      method: 'turn/completed',
      params: { turn: { id: 't', status: 'completed' } },
    });
    expect(channel.spent()).toEqual([{ input: 12, cached: 8, output: 2 }]);

    const turn = (id: string, total: number, toModel?: string) => {
      channel.send(id, 'hi');
      channel.receive({ method: 'turn/started', params: { turn: { id } } });
      if (toModel) channel.receive({ method: 'model/rerouted', params: { turnId: id, toModel } });
      tell(total);
      channel.receive({ method: 'turn/completed', params: { turn: { id, status: 'completed' } } });
      return channel.spent();
    };
    expect(turn('2', 133, 'gpt-8')).toMatchObject([{ ran: ['gpt-8'] }]);
    expect(turn('3', 144)[0]).not.toHaveProperty('ran');
  });
});

describe('the book', () => {
  it('sums by day and keeps the name of what was deleted', () => {
    const db = openDb(':memory:');
    const projectId = insertProject(db, 'Garden', 'S:/garden');
    const now = new Date(2026, 5, 10, 15);
    const note = (
      daysAgo: number,
      tokens: { input: number; cached: number; output: number } | null,
    ) =>
      noteTurn(db, {
        at: new Date(2026, 5, 10 - daysAgo, 0, 30).toISOString(),
        projectId,
        kind: 'subagent',
        who: 'Painter',
        providerId: 'codex',
        model: 'gpt-6-luna',
        accountId: 8,
        tokens,
      });
    note(0, { input: 5, cached: 1, output: 2 });
    note(0, null);
    note(6, { input: 7, cached: 0, output: 1 });
    note(7, { input: 100, cached: 0, output: 1 });
    db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
    const week = usedIn(db, 7, now);
    expect(week).toMatchObject({ from: '2026-06-04', to: '2026-06-10' });
    expect(week.entries).toMatchObject([
      { day: '2026-06-04', turns: 1, unknown: 0, input: 7 },
      {
        day: '2026-06-10',
        turns: 2,
        unknown: 1,
        input: 5,
        cached: 1,
        output: 2,
        project: 'Garden',
      },
    ]);
    expect(usedIn(db, 1, now).entries).toHaveLength(1);
    expect(week.since).toBe(new Date(2026, 5, 3, 0, 30).toISOString());
    db.close();
  });
});
