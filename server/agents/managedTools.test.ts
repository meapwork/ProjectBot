// The installer against a made-up registry, and which copy of a CLI the app then starts.
// The "CLI" is this Node binary under another name, so --version really runs.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../db.js';
import { managedTool, removeManagedTool, setToolsRoot } from './managedTools.js';
import { processEnv } from './proc.js';
import { resolveArgv } from './resolve.js';
import { AgentSupervisor } from './supervisor.js';

interface Installer {
  install(tool: string, root: string, options: object): Promise<string>;
  findRelease(tool: string, options: object): Promise<{ version: string; url: string }>;
}
const scriptPath = '../../scripts/install-tool.mjs';
const { install, findRelease } = (await import(scriptPath)) as Installer;

const VERSION = process.versions.node;
const EXE = process.platform === 'win32' ? '.exe' : '';
const TARBALL = 'https://registry.npmjs.org/x.tgz';

let data: string;
let archive: Buffer;

function makeArchive(): Buffer {
  const dir = path.join(data, 'make');
  mkdirSync(path.join(dir, 'package'), { recursive: true });
  copyFileSync(process.execPath, path.join(dir, 'package', `claude${EXE}`));
  const tar =
    process.platform === 'win32'
      ? path.join(process.env.SystemRoot!, 'System32', 'tar.exe')
      : 'tar';
  const made = spawnSync(tar, ['-cf', 'x.tar', 'package'], { cwd: dir });
  if (made.status !== 0) throw new Error(String(made.stderr));
  return readFileSync(path.join(dir, 'x.tar'));
}

/** Answers like npm: the main package, the platform package, then the file. */
function registry(over: { version?: string; integrity?: string } = {}) {
  const version = over.version ?? VERSION;
  const integrity =
    over.integrity ?? `sha512-${createHash('sha512').update(archive).digest('base64')}`;
  return async (url: string) => {
    if (url === TARBALL) return new Response(new Uint8Array(archive));
    if (url.endsWith('/latest'))
      return Response.json({
        version,
        optionalDependencies: { '@anthropic-ai/claude-code-linux-x64': version },
      });
    return Response.json({ dist: { tarball: TARBALL, integrity } });
  };
}
const go = (over?: Parameters<typeof registry>[0]) =>
  install('claude', path.join(data, 'tools'), {
    fetchFn: registry(over),
    os: 'linux',
    arch: 'x64',
    musl: '',
    log: () => undefined,
  });
const folders = () =>
  readdirSync(path.join(data, 'tools', 'claude'), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);

beforeEach(() => {
  data = mkdtempSync(path.join(os.tmpdir(), 'pb-tools-'));
  setToolsRoot(data);
  archive = makeArchive();
});
afterEach(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));

describe('install-tool', () => {
  it('installs a verified download, which the app then starts by its plain name', async () => {
    expect(managedTool('claude')).toBeNull();
    expect(await go()).toBe(VERSION);
    const tool = managedTool('claude')!;
    expect(tool.version).toBe(VERSION);
    expect(tool.path.startsWith(path.join(data, 'tools', 'claude'))).toBe(true);
    expect(await resolveArgv(['claude', '--help'])).toEqual([tool.path, '--help']);
    // Its own updater would write to the computer's copy.
    expect(processEnv().DISABLE_UPDATES).toBe('1');

    expect(removeManagedTool('claude')).toBe(true);
    expect(managedTool('claude')).toBeNull();
    expect(processEnv().DISABLE_UPDATES).toBe(process.env.DISABLE_UPDATES);
  }, 60_000);

  it('keeps the copy in use when a download is tampered with or is the wrong program', async () => {
    await go();
    const before = managedTool('claude')!;
    const wrong = `sha512-${createHash('sha512').update('other').digest('base64')}`;
    await expect(go({ integrity: wrong })).rejects.toThrow(/does not match/);
    await expect(go({ integrity: '' })).rejects.toThrow(/cannot be verified/);
    await expect(go({ version: '99.0.0' })).rejects.toThrow(/should be 99.0.0/);
    expect(managedTool('claude')).toEqual(before);
    expect(folders()).toHaveLength(1);
  }, 60_000);

  it('keeps one earlier copy, for sessions that still run it', async () => {
    await go();
    const first = managedTool('claude')!.path;
    await go();
    expect(existsSync(first)).toBe(true);
    await go();
    expect(existsSync(first)).toBe(false);
    expect(folders()).toHaveLength(2);
  }, 60_000);

  it('follows an npm alias, as Codex publishes its builds', async () => {
    const asked: string[] = [];
    const fetchFn = async (url: string) => {
      asked.push(url);
      return url.endsWith('/latest')
        ? Response.json({
            version: '0.9.0',
            optionalDependencies: {
              '@openai/codex-linux-x64': 'npm:@openai/codex@0.9.0-linux-x64',
            },
          })
        : Response.json({
            dist: {
              tarball: TARBALL,
              integrity: `sha512-${createHash('sha512').update('x').digest('base64')}`,
            },
          });
    };
    const found = await findRelease('codex', { fetchFn, os: 'linux', arch: 'x64', musl: '' });
    expect(found.version).toBe('0.9.0');
    expect(asked[1]).toBe('https://registry.npmjs.org/@openai/codex/0.9.0-linux-x64');
  });

  it('refuses a GitHub release without a hash', async () => {
    const asset = {
      name: 'agy_cli_linux_x64.tar.gz',
      browser_download_url:
        'https://github.com/google-antigravity/antigravity-cli/releases/download/1.0.0/a',
    };
    const fetchFn = async () => Response.json({ tag_name: '1.0.0', assets: [asset] });
    await expect(findRelease('antigravity', { fetchFn, os: 'linux', arch: 'x64' })).rejects.toThrow(
      /cannot be verified/,
    );
  });

  it('resolves Muse stable channel manifests and Devin release manifests with SHA-256 hashes', async () => {
    const sha = 'a'.repeat(64);
    const museFetch = async (url: string) =>
      url.includes('/channels/muse-stable')
        ? Response.json({
            channel: 'muse-stable',
            version: '1.5.5-R11585.1',
            manifest_url:
              'https://lookaside.facebook.com/lookaside/muse/download/?file=manifest.json',
          })
        : Response.json({
            version: '1.5.5-R11585.1',
            checksum_algorithm: 'sha256',
            artifacts: {
              x86_windows: {
                url: 'https://lookaside.facebook.com/lookaside/muse/download/?file=muse-x86-windows.exe',
                checksum: sha,
              },
            },
          });
    const muse = await findRelease('muse', { fetchFn: museFetch, os: 'win32', arch: 'x64' });
    expect(muse).toMatchObject({
      version: '1.5.5-R11585.1',
      algorithm: 'sha256',
      hash: sha,
    });

    const devinFetch = async () =>
      Response.json({
        version: '3000.18.13',
        platforms: {
          'x86_64-pc-windows': {
            url: 'https://static.devin.ai/cli/3000.18.13/devin-3000.18.13-x86_64-pc-windows.zip',
            sha256: sha,
          },
        },
      });
    const devin = await findRelease('devin', { fetchFn: devinFetch, os: 'win32', arch: 'x64' });
    expect(devin).toMatchObject({
      version: '3000.18.13',
      algorithm: 'sha256',
      hash: sha,
    });
  });
});

describe('removing a copy', () => {
  it('is refused while an install runs', async () => {
    await go();
    const db = openDb(':memory:');
    const sup = new AgentSupervisor(db, path.join(data, 'logs'), { dataDir: data });
    try {
      await sup.ready;
      db.prepare(
        `INSERT INTO agent_installs (provider_id, name, created_at, started_at, log_path)
         VALUES ('claude', 'x', '', '', 'x')`,
      ).run();
      expect(() => sup.removeTool('claude')).toThrow(/being installed/);
      db.exec('DELETE FROM agent_installs');
      sup.removeTool('claude');
      expect(managedTool('claude')).toBeNull();
      expect(() => sup.removeTool('claude')).toThrow(/no copy of its own/);
    } finally {
      await sup.shutdown();
      db.close();
    }
  }, 60_000);
});
