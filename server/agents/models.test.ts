import { expect, it, vi } from 'vitest';
import type { ToolModel } from '../../shared/models.js';
import { openDb } from '../db.js';
import { setSetting } from '../store.js';
import {
  acpModels,
  antigravityModels,
  askModels,
  claudeModels,
  codexModels,
  grokModels,
  ModelBook,
  openCodeModels,
} from './models.js';

it('reads the list each tool gives', () => {
  const claude = claudeModels({
    type: 'control_response',
    response: {
      request_id: 'models',
      response: {
        models: [
          { value: 'default', displayName: 'Default (recommended)', description: 'Opus 9 · Work' },
          {
            value: 'haiku',
            displayName: 'Haiku 9',
            resolvedModel: 'claude-haiku-9',
            supportsEffort: true,
            supportedEffortLevels: ['low', 'high'],
          },
          { value: 'old', displayName: 'Old', supportedEffortLevels: ['low'] },
        ],
      },
    },
  });
  expect(claude?.map((m) => [m.id, m.label, m.efforts, m.isDefault])).toEqual([
    ['default', 'Opus 9', [], true],
    ['haiku', 'Haiku 9', ['low', 'high'], false],
    ['old', 'Old', [], false],
  ]);
  expect(claude?.map((m) => m.fullName)).toEqual([undefined, 'claude-haiku-9', undefined]);
  expect(claudeModels({ type: 'system' })).toBeNull();

  const codex = codexModels({
    data: [
      {
        model: 'gpt-9',
        displayName: 'GPT 9',
        isDefault: true,
        supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'max' }],
      },
      { model: 'secret', hidden: true },
    ],
  });
  expect(codex.map((m) => [m.id, m.label, m.efforts, m.isDefault])).toEqual([
    ['gpt-9', 'GPT 9', ['low', 'max'], true],
  ]);

  expect(
    grokModels(
      'You are logged in.\n\nDefault model: grok-9\n\nAvailable models:\n  * grok-9 (default)\n  - grok-8\n',
    ).map((m) => [m.id, m.isDefault]),
  ).toEqual([
    ['grok-9', true],
    ['grok-8', false],
  ]);
  expect(
    antigravityModels('Fetching available models...\ngemini-9-high\tGemini 9 (High)\r\n').map(
      (m) => [m.id, m.label, m.efforts],
    ),
  ).toEqual([['gemini-9-high', 'Gemini 9 (High)', []]]);
  expect(openCodeModels('opencode/big-pickle\nsome words\n').map((m) => m.id)).toEqual([
    'opencode/big-pickle',
  ]);

  expect(
    acpModels({
      models: {
        currentModelId: 'm2',
        availableModels: [
          { modelId: 'm1', name: 'Model 1' },
          { modelId: 'm2', name: 'Model 2' },
        ],
      },
    }).map((m) => [m.id, m.label, m.isDefault]),
  ).toEqual([
    ['m1', 'Model 1', false],
    ['m2', 'Model 2', true],
  ]);

  expect(
    acpModels({
      configOptions: [
        {
          id: 'model',
          category: 'model',
          currentValue: 'muse-wonder-1.0',
          options: [{ value: 'muse-wonder-1.0', name: 'Muse Wonder 1.0', description: 'Meta' }],
        },
        {
          id: 'effort',
          category: 'thought_level',
          options: [{ value: 'low' }, { value: 'high' }],
        },
      ],
    }),
  ).toEqual([
    {
      id: 'muse-wonder-1.0',
      label: 'Muse Wonder 1.0',
      description: 'Meta',
      efforts: ['low', 'high'],
      isDefault: true,
    },
  ]);
});

function muse(catalog: unknown[], printed = '', source = 'providerCatalog') {
  const calls: string[][] = [];
  const requests: string[] = [];
  const ask = () =>
    askModels('muse', async (argv, _timeout, read) => {
      calls.push(argv);
      const serve = argv[1] === 'serve';
      const finish = Promise.withResolvers<{ code: number; stdout: string; timedOut: boolean }>();
      const end = () => finish.resolve({ code: 0, stdout: printed, timedOut: false });
      return {
        kill: end,
        end,
        done: finish.promise,
        write(line) {
          const { id, method } = JSON.parse(line);
          requests.push(method);
          if (!id) return;
          const result =
            id === 1
              ? {}
              : serve
                ? { providerId: 'meta', models: catalog, source }
                : {
                    configOptions: [
                      {
                        id: 'model',
                        currentValue: 'muse-single',
                        options: [{ value: 'muse-single' }],
                      },
                    ],
                  };
          const reply = JSON.stringify({ id, result });
          read?.('a warning\n' + reply.slice(0, 8));
          read?.(reply.slice(8) + '\n');
        },
      };
    });
  return { ask, calls, requests };
}

it('reads the Muse catalog for each login before opening an ACP session', async () => {
  const a = muse([
    { providerId: 'meta', modelId: 'muse-wonder-1.0', displayLabel: 'Wonder', isDefault: true },
    {
      providerId: 'meta',
      modelId: 'muse-spark-1.3',
      displayLabel: 'Spark',
      variants: ['low', 'max'],
    },
    { providerId: 'meta', modelId: 'muse-hidden', hidden: true },
    { providerId: 'meta', modelId: '--flag' },
    { providerId: 'local', modelId: 'other' },
  ]);
  const b = muse([{ providerId: 'meta', modelId: 'muse-ember-1.1' }]);
  const db = openDb(':memory:');
  try {
    setSetting(db, 'tool-models:muse:0', {
      asOf: new Date().toISOString(),
      models: [{ id: 'old' }],
    });
    setSetting(db, 'tool-models:muse:7:catalog', {
      asOf: new Date().toISOString(),
      models: [{ id: 'from-inherited-data' }],
    });
    const book = new ModelBook(db, (_provider, login) => (login === null ? a : b).ask());
    expect((await book.get('muse')).models).toEqual([
      { id: 'muse-wonder-1.0', label: 'Wonder', description: null, efforts: [], isDefault: true },
      { id: 'muse-spark-1.3', label: 'Spark', description: null, efforts: [], isDefault: false },
    ]);
    expect((await book.pool('muse', () => [null, 7])).models.map((m) => m.id)).toEqual([
      'muse-wonder-1.0',
      'muse-spark-1.3',
      'muse-ember-1.1',
    ]);
    expect(book.matching('muse', [null, 7], 'muse-spark-1.3')).toEqual(new Set([null]));
    expect((await book.get('muse', false, 7)).models.map((m) => m.label)).toEqual([
      'muse-ember-1.1',
    ]);
    expect(a.calls).toEqual([
      ['muse', 'serve', '--no-session-log', '--disable-write', '--disable-shell'],
    ]);
    expect(a.requests).toEqual(['initialize', 'initialized', 'model/list']);
  } finally {
    db.close();
  }
});

it('checks bundled Muse choices against what the login can use', async () => {
  const bundled = [
    { providerId: 'meta', modelId: 'muse-old', isDefault: true },
    { providerId: 'meta', modelId: 'muse-current', displayLabel: 'Current' },
  ];
  const host = muse(bundled, 'muse-current\nmuse-new', 'bundledCatalog');
  expect((await host.ask()).map((m) => m.label)).toEqual(['Current', 'muse-new']);
  expect(host.calls[1]).toEqual(['muse', 'exec', '--list-models']);
  const empty = muse(bundled, '', 'bundledCatalog');
  expect((await empty.ask()).map((m) => m.id)).toEqual(['muse-single']);
});

it('tries Muse CLI discovery for an empty catalog and keeps ACP for older versions', async () => {
  const one = muse(
    [
      {
        providerId: 'meta',
        modelId: 'muse-default',
        displayLabel: 'Default choice',
        isDefault: true,
      },
    ],
    'muse-default\nmuse-extra',
  );
  expect((await one.ask()).map((m) => [m.label, m.isDefault])).toEqual([
    ['Default choice', true],
    ['muse-extra', false],
  ]);
  const printed = muse([], 'warning\r\nmuse-spark-1.3\r\nmuse-ember-1.1\r\nmuse-spark-1.3\r\n');
  expect((await printed.ask()).map((m) => m.id)).toEqual(['muse-spark-1.3', 'muse-ember-1.1']);
  expect(printed.calls[1]).toEqual(['muse', 'exec', '--list-models']);
  const different = muse(
    [{ providerId: 'meta', modelId: 'muse-default', isDefault: true }],
    'muse-extra\n',
  );
  expect((await different.ask()).map((m) => m.id)).toEqual(['muse-default', 'muse-extra']);
  const old = muse([]);
  expect((await old.ask()).map((m) => m.id)).toEqual(['muse-single']);
  expect(old.requests).toEqual([
    'initialize',
    'initialized',
    'model/list',
    'initialize',
    'session/new',
  ]);
});

it('keeps a list, renews an old one behind it, and keeps it when the tool fails', async () => {
  const db = openDb(':memory:');
  let now = Date.parse('2026-12-25T10:00:00Z');
  const model = (id: string): ToolModel => ({
    id,
    label: id,
    description: null,
    efforts: [],
    isDefault: false,
  });
  const ask = vi.fn(async () => [model('a')]);
  const book = new ModelBook(db, ask, () => now);
  const ids = async (refresh = false) => (await book.get('codex', refresh)).models.map((m) => m.id);

  expect(await ids()).toEqual(['a']);
  expect(await ids()).toEqual(['a']);
  expect(ask).toHaveBeenCalledTimes(1);

  now += 7 * 60 * 60_000;
  ask.mockResolvedValueOnce([model('b')]);
  expect(await ids()).toEqual(['a']);
  await vi.waitFor(async () => expect(await ids()).toEqual(['b']));
  expect(ask).toHaveBeenCalledTimes(2);

  ask.mockRejectedValueOnce(new Error('signed out'));
  expect(await book.get('codex', true)).toMatchObject({
    error: 'signed out',
    models: [{ id: 'b' }],
  });
  // A new book, as after a restart, still has it.
  expect((await new ModelBook(db, ask, () => now).get('codex')).models[0]!.id).toBe('b');
  db.close();
});

const listed = (id: string, efforts: string[] = []): ToolModel => ({
  id,
  label: id,
  efforts,
  description: null,
  isDefault: true,
});

it('combines model and effort lists without changing the pinned answer, even after restart', async () => {
  const db = openDb(':memory:');
  let now = Date.parse('2026-12-29T10:00:00Z');
  const ask = vi.fn(async (_provider: string, id: number | null) => [
    listed('shared', id === null ? ['low'] : ['low', 'max']),
    listed(id ? 'extra' : 'own'),
  ]);
  const book = new ModelBook(db, ask, () => now);
  const members = () => [null, 7];
  const list = await book.pool('codex', members);
  expect(list.models.map((m) => m.id)).toEqual(['shared', 'own', 'extra']);
  expect(list.models.filter((m) => m.isDefault)).toHaveLength(1);
  expect(list.models[0]?.efforts).toEqual(['low', 'max']);
  expect((await book.get('codex')).models[0]?.efforts).toEqual(['low']);
  expect(book.matching('codex', members(), 'shared', 'max')).toEqual(new Set([7]));
  const restarted = new ModelBook(db, ask, () => now);
  expect(restarted.matching('codex', members(), 'own')).toEqual(new Set([null]));
  expect(restarted.matching('codex', members(), 'custom')).toBeNull();
  expect(ask).toHaveBeenCalledTimes(2);
  now += 7 * 60 * 60_000;
  expect(restarted.matching('codex', members(), 'extra')).toBeNull();
  db.close();
});

it('keeps logins with missing or stale model lists eligible alongside fresh matches', async () => {
  const db = openDb(':memory:');
  const now = Date.parse('2026-12-29T10:00:00Z');
  const ask = vi.fn(async (_provider: string, id: number | null) =>
    id === 1 ? [listed('gpt-6.3-astra')] : [listed('gpt-6.2-sol')],
  );
  const book = new ModelBook(db, ask, () => now);
  await book.get('codex', true, 1);
  await book.get('codex', true, 2);
  // Login 3 has never reported a model list; login 2 freshly omitted gpt-6.3-astra.
  expect(book.matching('codex', [1, 2, 3], 'gpt-6.3-astra')).toEqual(new Set([1, 3]));
  db.close();
});

it('keeps concrete choices explicit when logins have different defaults', async () => {
  const db = openDb(':memory:');
  const book = new ModelBook(db, async (_, id) => [listed(id ? 'large' : 'small')]);
  const result = await book.pool('codex', () => [null, 1]);
  expect(result.models.map((m) => [m.id, m.isDefault])).toEqual([
    ['small', false],
    ['large', false],
  ]);
  db.close();
});

it('drops late answers from a removed login and rechecks membership before returning a pool', async () => {
  const db = openDb(':memory:');
  let finish!: (result: ToolModel[]) => void;
  const pending = new Promise<ToolModel[]>((resolve) => {
    finish = resolve;
  });
  const ask = vi.fn(async () => [listed('new')]).mockReturnValueOnce(pending);
  const book = new ModelBook(db, ask);
  let members = [1, 2];
  const old = book.pool('claude', () => members);
  await Promise.resolve();
  members = [2];
  book.forget('claude', 1);
  await book.get('claude', true, 1);
  finish([listed('old')]);
  expect((await old).models.map((m) => m.id)).toEqual(['new']);
  expect((await book.get('claude', false, 1)).models[0]?.id).toBe('new');
  expect((await book.pool('claude', () => [])).error).toMatch(/No account/);
  db.close();
});

it('asks every login again after a CLI update and keeps the last list on failure', async () => {
  const db = openDb(':memory:');
  const ask = vi.fn(async () => [listed('old')]);
  const book = new ModelBook(db, ask);
  await book.pool('codex', () => [null, 1]);
  book.expire('codex', [null, 1]);
  ask.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([listed('new')]);
  expect(await book.get('codex')).toMatchObject({ pending: true, models: [{ id: 'old' }] });
  expect(await book.get('codex', false, 1)).toMatchObject({ pending: true });
  await vi.waitFor(async () => {
    expect(await book.get('codex')).toMatchObject({ error: 'offline', models: [{ id: 'old' }] });
    expect(await book.get('codex', false, 1)).toMatchObject({ models: [{ id: 'new' }] });
  });
  expect(ask).toHaveBeenCalledTimes(4);
  db.close();
});

it('limits simultaneous discovery, shares pending calls and shows partial answers', async () => {
  const db = openDb(':memory:');
  vi.useFakeTimers();
  try {
    let release!: () => void;
    let active = 0,
      peak = 0;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ask = vi.fn(async (_provider: string, id: number | null) => {
      peak = Math.max(peak, ++active);
      if (id !== 1) await gate;
      active--;
      if (id === 2) throw new Error('unavailable');
      return [listed('model-' + id)];
    });
    const book = new ModelBook(db, ask);
    const ids = () => Array.from({ length: 100 }, (_, n) => n + 1);
    const both = Promise.all([book.pool('codex', ids), book.pool('codex', ids)]);
    let dispatched = false;
    const ready = book.prepare('codex', ids())!.then(() => {
      dispatched = true;
    });
    await vi.advanceTimersByTimeAsync(1300);
    expect(dispatched).toBe(false);
    for (const result of await both) {
      expect(result.pending).toBe(true);
      expect(result.models.map((m) => m.id)).toEqual(['model-1']);
    }
    release();
    await ready;
    expect(book.prepare('codex', ids())).toBeUndefined();
    const all = await book.pool('codex', ids);
    expect(all.pending).toBeUndefined();
    expect(all.error).toBeNull();
    expect(all.models).toHaveLength(99);
    expect(peak).toBe(3);
    expect(ask).toHaveBeenCalledTimes(100);
  } finally {
    vi.useRealTimers();
    db.close();
  }
});

it('knows the full name of a short one, and asks once more when an old list has none', async () => {
  const db = openDb(':memory:');
  const haiku = {
    id: 'haiku',
    label: 'Haiku 9',
    description: null,
    efforts: [],
    isDefault: false,
  };
  const ask = vi.fn(async (): Promise<ToolModel[]> => [haiku]);
  const book = new ModelBook(db, ask);
  await book.get('claude');
  ask.mockResolvedValue([{ ...haiku, fullName: 'claude-haiku-9' }]);
  expect(await book.fullName('claude', 'haiku')).toBe('claude-haiku-9');
  expect(await book.fullName('claude', 'haiku')).toBe('claude-haiku-9');
  expect(ask).toHaveBeenCalledTimes(2);
  expect(await book.fullName('claude', 'opus')).toBe('opus');
  expect(await book.fullName('codex', 'haiku')).toBe('haiku');
  // Better the short name than no run.
  const none = new ModelBook(openDb(':memory:'), () => Promise.reject(new Error('signed out')));
  expect(await none.fullName('claude', 'haiku')).toBe('haiku');
  db.close();
});
