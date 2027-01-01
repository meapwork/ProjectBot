import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serverIconId } from '../../shared/openCodeProviders.js';
import { openDb, type Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { VaultKey } from '../vault/key.js';
import { OpenCodeProvidersStore } from './openCodeProviders.js';
import { registerOpenCodeProvidersRoutes } from './openCodeProvidersRoutes.js';

let dir: string;
let db: Db;
let store: OpenCodeProvidersStore;
let app: Hono;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'pb-oc-providers-'));
  db = openDb(':memory:');
  store = new OpenCodeProvidersStore(db, new VaultKey(dir));
  app = new Hono();
  registerOpenCodeProvidersRoutes(app, store);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('OpenCodeProvidersStore', () => {
  it('seals API keys, merges OpenAI-compatible config, and keeps existing keys on edit', async () => {
    const saved = await store.save({
      id: 'local-gw',
      name: 'Local Gateway',
      baseURL: 'https://gateway.example.com/v1///',
      apiKey: 'sk-test-secret-123',
      models: [{ id: 'llama-3.3', name: 'Llama 3.3' }],
    });
    expect(saved).toEqual([
      {
        id: 'local-gw',
        name: 'Local Gateway',
        baseURL: 'https://gateway.example.com/v1',
        hasApiKey: true,
        models: [{ id: 'llama-3.3', name: 'Llama 3.3' }],
      },
    ]);
    expect(JSON.stringify(saved)).not.toContain('sk-test-secret-123');

    const beforeMark = store.mark();
    expect(beforeMark).toMatch(/^ocp:/);
    expect(await store.secrets()).toEqual(['sk-test-secret-123']);

    const merged = await store.mergeEnv({
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        model: 'keep',
        provider: { other: { name: 'X' } },
      }),
    });
    const parsed = JSON.parse(merged.OPENCODE_CONFIG_CONTENT!) as {
      model: string;
      provider: Record<string, unknown>;
    };
    expect(parsed.model).toBe('keep');
    expect(parsed.provider.other).toEqual({ name: 'X' });
    expect(parsed.provider['local-gw']).toEqual({
      npm: '@ai-sdk/openai-compatible',
      name: 'Local Gateway',
      options: { baseURL: 'https://gateway.example.com/v1', apiKey: 'sk-test-secret-123' },
      models: { 'llama-3.3': { name: 'Llama 3.3' } },
    });

    // Editing without supplying apiKey preserves the stored sealed key.
    await store.save({
      id: 'local-gw',
      name: 'Local Gateway v2',
      baseURL: 'https://gateway.example.com/v1',
      models: [{ id: 'llama-3.3', name: 'Llama 3.3' }],
    });
    expect(await store.secrets()).toEqual(['sk-test-secret-123']);
    expect(store.mark()).not.toBe(beforeMark);

    expect(store.remove('local-gw')).toEqual([]);
    expect(store.mark()).toBe('');
  });

  it('rejects reserved IDs, invalid URLs, and credentials in URLs', async () => {
    await expect(
      store.save({
        id: 'opencode-go',
        name: 'Go',
        baseURL: 'https://example.com/v1',
        models: [{ id: 'm1', name: 'M1' }],
      }),
    ).rejects.toThrow(/reserved/);
    await expect(
      store.save({
        id: 'bad-url',
        name: 'Bad',
        baseURL: 'file:///etc/passwd',
        models: [{ id: 'm1', name: 'M1' }],
      }),
    ).rejects.toThrow(/http/);
    await expect(
      store.save({
        id: 'cred-url',
        name: 'Cred',
        baseURL: 'https://user:pass@example.com/v1',
        models: [{ id: 'm1', name: 'M1' }],
      }),
    ).rejects.toThrow(/API key field/);
  });

  it('serves local requests only and blocks outside devices', async () => {
    expect(
      (await app.request('/opencode/providers', { headers: { [LAN_HEADER]: '1' } })).status,
    ).toBe(403);
    expect(
      (await app.request('/opencode/providers', { headers: { [REMOTE_HEADER]: '1' } })).status,
    ).toBe(403);
    const put = await app.request('/opencode/providers', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'ollama',
        name: 'Ollama',
        baseURL: 'http://127.0.0.1:11434/v1',
        models: [{ id: 'qwen3', name: 'Qwen 3' }],
      }),
    });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject([{ id: 'ollama', hasApiKey: false }]);
    const del = await app.request('/opencode/providers/ollama', { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual([]);
  });

  it('detects reachable local OpenAI-compatible servers and marks saved origins', async () => {
    await store.save({
      id: 'ollama',
      name: 'Ollama',
      baseURL: 'http://127.0.0.1:11434/v1',
      models: [{ id: 'qwen3', name: 'Qwen 3' }],
    });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target === 'http://127.0.0.1:11434/v1/models') {
        return new Response(JSON.stringify({ data: [{ id: 'qwen3' }] }), { status: 200 });
      }
      if (target === 'http://127.0.0.1:1234/v1/models') {
        return new Response(JSON.stringify({ data: [{ id: 'llama-3.2', name: 'Llama 3.2' }] }), {
          status: 200,
        });
      }
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    try {
      const res = await app.request('/opencode/providers/detect');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([
        {
          id: 'ollama',
          name: 'Ollama',
          baseURL: 'http://127.0.0.1:11434/v1',
          models: [{ id: 'qwen3', name: 'qwen3' }],
          saved: true,
        },
        {
          id: 'lm-studio',
          name: 'LM Studio',
          baseURL: 'http://127.0.0.1:1234/v1',
          models: [{ id: 'llama-3.2', name: 'Llama 3.2' }],
          saved: false,
        },
      ]);
      expect(
        (await app.request('/opencode/providers/detect', { headers: { [REMOTE_HEADER]: '1' } }))
          .status,
      ).toBe(403);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('maps only exact verified endpoint hosts to official icons', () => {
    expect(serverIconId('https://api.openai.com/v1')).toBe('codex');
    expect(serverIconId('https://api.mistral.ai/v1')).toBe('mistral');
    expect(serverIconId('https://api.x.ai/v1')).toBe('grok');
    expect(serverIconId('https://api.anthropic.com/v1')).toBe('claude');
    expect(serverIconId('https://generativelanguage.googleapis.com/v1beta')).toBe('antigravity');
    expect(serverIconId('https://api.meta.ai/v1')).toBe('muse');
    // Look-alike hosts, paths, and userinfo must never match.
    expect(serverIconId('https://api.openai.com.evil.test/v1')).toBe('custom');
    expect(serverIconId('https://example.com/api.mistral.ai/v1')).toBe('custom');
    expect(serverIconId('https://api.x.ai@example.com/v1')).toBe('custom');
    expect(serverIconId('https://openrouter.ai/api/v1')).toBe('custom');
    expect(serverIconId('file:///etc/passwd')).toBe('custom');
  });
});
