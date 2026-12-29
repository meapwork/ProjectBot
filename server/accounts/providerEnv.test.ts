import { Hono } from 'hono';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCESS_SETTINGS } from '../backup/copy.js';
import { openDb } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { VaultKey } from '../vault/key.js';
import { ProviderEnvStore } from './providerEnv.js';
import { registerProviderEnvRoutes } from './providerEnvRoutes.js';

const dirs: string[] = [];
const dbs: ReturnType<typeof openDb>[] = [];

function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-provenv-'));
  dirs.push(dir);
  const db = openDb(dir);
  dbs.push(db);
  const key = new VaultKey(dir);
  const store = new ProviderEnvStore(db, key);
  const app = new Hono();
  registerProviderEnvRoutes(app, store);
  return { db, store, app };
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('ProviderEnvStore', () => {
  it('has another mark after every change, so that running bots start anew', async () => {
    const { store } = setup();
    const changed: string[] = [];
    store.changed = (tool) => void changed.push(tool);
    expect(store.mark('claude')).toBe('');
    await store.save('claude', { name: 'ONE', secret: true, value: 'first-secret' });
    const first = store.mark('claude');
    await store.save('claude', { name: 'ONE', secret: true, value: 'second-secret' });
    expect(store.mark('claude')).not.toBe(first);
    expect(first).not.toContain('secret');
    expect(store.mark('codex')).toBe('');
    store.remove('claude', 'ONE');
    expect(store.mark('claude')).toBe('');
    expect(changed).toEqual(['claude', 'claude', 'claude']);
  });

  it('saves plain and encrypted secret variables for supported tools and hides secret values', async () => {
    const { db, store } = setup();
    const secret = 'sk-ant-secret-value-4242';
    await store.save('claude', {
      name: 'ANTHROPIC_BASE_URL',
      secret: false,
      value: 'https://proxy.example',
    });
    await store.save('claude', { name: 'ANTHROPIC_API_KEY', secret: true, value: secret });
    await store.save('codex', {
      name: 'OPENAI_BASE_URL',
      secret: false,
      value: 'https://codex.example',
    });
    await store.save('antigravity', { name: 'CUSTOM_FLAG', secret: false, value: '1' });

    const listed = store.list('claude');
    expect(listed).toEqual([
      { name: 'ANTHROPIC_API_KEY', secret: true, value: null },
      { name: 'ANTHROPIC_BASE_URL', secret: false, value: 'https://proxy.example' },
    ]);

    const raw = db.prepare('SELECT value FROM settings WHERE key = ?').get('provider_env') as {
      value: string;
    };
    expect(raw.value).not.toContain(secret);

    const matched = db.prepare(`SELECT key FROM settings WHERE ${ACCESS_SETTINGS}`).all() as {
      key: string;
    }[];
    expect(matched.map((r) => r.key)).toContain('provider_env');

    expect(await store.envFor('claude')).toEqual({
      ANTHROPIC_API_KEY: secret,
      ANTHROPIC_BASE_URL: 'https://proxy.example',
    });
    expect(await store.envFor('grok')).toEqual({});

    // Keeping an existing secret with blank value preserves it.
    await store.save('claude', { name: 'ANTHROPIC_API_KEY', secret: true });
    expect((await store.envFor('claude')).ANTHROPIC_API_KEY).toBe(secret);

    // Flipping secret -> plain without supplying a new value is refused.
    await expect(
      store.save('claude', { name: 'ANTHROPIC_API_KEY', secret: false }),
    ).rejects.toThrow(/new value/);

    store.remove('claude', 'ANTHROPIC_API_KEY');
    expect((await store.envFor('claude')).ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('rejects unsupported providers and reserved variable names', async () => {
    const { store } = setup();
    await expect(store.save('grok', { name: 'FOO', secret: false, value: 'bar' })).rejects.toThrow(
      /not available/,
    );
    await expect(
      store.save('opencode', { name: 'FOO', secret: false, value: 'bar' }),
    ).rejects.toThrow(/not available/);

    for (const name of [
      'PATH',
      'CLAUDE_CONFIG_DIR',
      'CODEX_HOME',
      'PM_BOARD_TOKEN',
      'PB_PORT',
      'GH_TOKEN',
      'LD_PRELOAD',
      'GIT_AUTHOR_EMAIL',
    ]) {
      await expect(store.save('claude', { name, secret: false, value: 'x' })).rejects.toThrow(
        /reserved/,
      );
    }
  });

  it('refuses LAN and remote access with 403 on every route', async () => {
    const { app } = setup();
    for (const header of [LAN_HEADER, REMOTE_HEADER]) {
      expect(
        (await app.request('/accounts/claude/env', { headers: { [header]: '1' } })).status,
      ).toBe(403);
      expect(
        (
          await app.request('/accounts/claude/env', {
            method: 'PUT',
            headers: { [header]: '1', 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'FOO', secret: false, value: '1' }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('/accounts/claude/env/FOO', {
            method: 'DELETE',
            headers: { [header]: '1' },
          })
        ).status,
      ).toBe(403);
    }
  });
});
