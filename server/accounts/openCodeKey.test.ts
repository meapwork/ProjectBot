import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askGo, goWindows, withOpenCodeKey } from './openCodeKey.js';

const meter = (percent: number, status = 'ok') => ({
  status,
  percent,
  resetsAt: '2026-10-24T17:00:00.000Z',
});
const usage = {
  usage: { rolling: meter(42), weekly: meter(18), monthly: meter(97, 'rate-limited') },
};

let server: Server | null = null;
afterEach(() => {
  vi.unstubAllEnvs();
  server?.close();
});

async function provider(status: number, body: unknown, headers: Record<string, string> = {}) {
  const keys: (string | undefined)[] = [];
  server = createServer((req, res) => {
    keys.push(req.headers.authorization);
    res.writeHead(status, headers).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return { keys, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/usage` };
}

describe('a key of OpenCode Go', () => {
  it('reads the three windows, and a refused one as full', () => {
    expect(goWindows(usage).map((w) => [w.label, w.usedPercent])).toEqual([
      ['5-hour', 42],
      ['Weekly', 18],
      ['Monthly', 100],
    ]);
    expect(goWindows({ usage: { rolling: { percent: 'x' } } })).toEqual([]);
  });

  it('is sent as a bearer key', async () => {
    const { keys, url } = await provider(200, usage);
    expect(await askGo('fake-key', url)).toMatchObject({ windows: { length: 3 } });
    expect(keys).toEqual(['Bearer fake-key']);
  });

  it.each([
    [401, true],
    [403, true],
    [500, undefined],
    [429, undefined],
  ])('answer %i refuses the key: %s', async (status, refused) => {
    const { url } = await provider(status, 'fake-key');
    const answer = await askGo('fake-key', url);
    expect(answer).toHaveProperty('error');
    expect((answer as { refused?: true }).refused).toBe(refused);
    expect(JSON.stringify(answer)).not.toContain('fake-key');
  });

  it('does not follow the provider elsewhere, nor calls that a refusal', async () => {
    const { url, keys } = await provider(302, '', { location: '/other' });
    expect(await askGo('fake-key', url)).toEqual({ error: 'OpenCode could not be reached' });
    expect(keys).toHaveLength(1);
  });

  it('joins the configuration without changing the rest', () => {
    vi.stubEnv('OPENCODE_CONFIG_CONTENT', JSON.stringify({ model: 'inherited' }));
    const before = {
      mcp: { projectbot: { url: 'x' } },
      permission: { edit: 'deny' },
      agent: { mine: {} },
      provider: { other: { a: 1 }, 'opencode-go': { options: { timeout: 5 } } },
    };
    const env = withOpenCodeKey(
      { A: 'b', OPENCODE_CONFIG_CONTENT: JSON.stringify(before) },
      'fake-key',
    );
    expect(env.A).toBe('b');
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT!)).toEqual({
      ...before,
      provider: {
        other: { a: 1 },
        'opencode-go': { options: { timeout: 5, apiKey: 'fake-key' } },
      },
    });
    expect(JSON.parse(withOpenCodeKey({}, 'k').OPENCODE_CONFIG_CONTENT!)).toEqual({
      model: 'inherited',
      provider: { 'opencode-go': { options: { apiKey: 'k' } } },
    });
  });

  it('starts a configuration when neither environment supplies one', () => {
    vi.stubEnv('OPENCODE_CONFIG_CONTENT', undefined);
    expect(JSON.parse(withOpenCodeKey({}, 'k').OPENCODE_CONFIG_CONTENT!)).toEqual({
      provider: { 'opencode-go': { options: { apiKey: 'k' } } },
    });
  });
});
