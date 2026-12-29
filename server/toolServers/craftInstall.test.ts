import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { craftFile, isCraftCommand } from '../../shared/craftAnything.js';
import { installCraft, safeMember, sumsMatch } from './craftInstall.js';

const hex = (body: Buffer | string) => createHash('sha256').update(body).digest('hex');

/** A stored-method zip, enough for tar to open in the test. */
function storedZip(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const sum = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, file.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + file.data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

const releaseFor = (file: string, fileHex: string, sumsHex: string) => ({
  tag_name: 'v0.7.0',
  assets: [
    { name: file, digest: `sha256:${fileHex}` },
    { name: 'SHA256SUMS.txt', digest: `sha256:${sumsHex}` },
  ],
});

const respond = (body: BodyInit | null, status = 200, headers?: Record<string, string>) =>
  new Response(body, { status, headers });

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
  vi.restoreAllMocks();
});

describe('the official build', () => {
  it('names the archive for this computer', () => {
    expect(craftFile('0.7.0', 'win32', 'x64')).toEqual({
      file: 'craft-anything-0.7.0-windows-x64-portable.zip',
      binary: 'craft-anything-cli.exe',
    });
    expect(craftFile('0.7.0', 'darwin', 'arm64')?.file).toBe(
      'craft-anything-cli-0.7.0-macos-universal.zip',
    );
    expect(craftFile('0.7.0', 'linux', 'arm64')?.file).toBe(
      'craft-anything-0.7.0-linux-aarch64.tar.gz',
    );
    expect(craftFile('0.7.0', 'freebsd', 'x64')).toBeNull();
    expect(craftFile('latest', 'win32', 'x64')).toBeNull();
  });

  it('recognises the command by name or by a full path', () => {
    expect(isCraftCommand('craft-anything-cli mcp')).toBe(true);
    expect(isCraftCommand('"C:\\Tools\\craft-anything-cli.exe" mcp')).toBe(true);
    expect(isCraftCommand('npx -y something')).toBe(false);
  });

  it('accepts one checksum line and refuses a path out of the archive', () => {
    const file = 'craft-anything-0.7.0-windows-x64-portable.zip';
    expect(sumsMatch(`${'a'.repeat(64)}  ${file}\n`, file, 'a'.repeat(64))).toBe(true);
    expect(sumsMatch(`${'b'.repeat(64)} *${file}`, file, 'b'.repeat(64))).toBe(true);
    expect(sumsMatch(`${'a'.repeat(64)}  other.zip`, file, 'a'.repeat(64))).toBe(false);
    expect(safeMember('pkg/craft-anything-cli.exe', 'craft-anything-cli.exe')).toBe(true);
    expect(safeMember('../craft-anything-cli.exe', 'craft-anything-cli.exe')).toBe(false);
    expect(safeMember('/tmp/craft-anything-cli.exe', 'craft-anything-cli.exe')).toBe(false);
  });

  it('uses a copy already on PATH and does not download', async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'pb-craft-'));
    const asked = vi.fn();
    const got = await installCraft(dir, {
      lookup: () => ['C:\\Program Files\\Craft Anything\\craft-anything-cli.exe'],
      fetch: asked,
    });
    expect(got).toEqual({ ready: true, command: 'craft-anything-cli mcp' });
    expect(asked).not.toHaveBeenCalled();
  });

  it('uses the newest copy this app already kept and does not download', async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'pb-craft-'));
    const older = path.join(dir, 'tools', 'craft-anything', '0.9.0');
    const newer = path.join(dir, 'tools', 'craft-anything', '0.10.0');
    mkdirSync(older, { recursive: true });
    mkdirSync(newer, { recursive: true });
    writeFileSync(path.join(older, 'craft-anything-cli.exe'), 'old');
    writeFileSync(path.join(newer, 'craft-anything-cli.exe'), 'new');
    const asked = vi.fn();
    const got = await installCraft(dir, { lookup: () => [], fetch: asked });
    expect(got.ready).toBe(true);
    expect(got.command).toContain(path.join('0.10.0', 'craft-anything-cli.exe'));
    expect(got.command).toContain('mcp');
    expect(got.command).not.toContain('0.9.0');
    expect(asked).not.toHaveBeenCalled();
  });

  it('refuses a download that leaves GitHub or fails its checksum', async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'pb-craft-'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const file = 'craft-anything-0.7.0-windows-x64-portable.zip';
    const bytes = Buffer.from('zip-bytes');
    const sums = `${hex(bytes)}  ${file}\n`;
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      seen.push(url);
      if (url.includes('evil.example')) throw new Error('fetched a host that is not GitHub');
      if (url.startsWith('https://api.github.com/'))
        return respond(JSON.stringify(releaseFor(file, hex(bytes), hex(sums))));
      if (url.endsWith('SHA256SUMS.txt')) return respond(sums);
      return respond(null, 302, { location: 'https://evil.example/steal' });
    });
    await expect(
      installCraft(dir, { platform: 'win32', arch: 'x64', lookup: () => [], fetch: fetchImpl }),
    ).rejects.toThrow('The download left GitHub.');
    expect(seen.some((url) => url.includes('evil.example'))).toBe(false);

    const unpacked = vi.fn();
    const mismatch = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.github.com/'))
        return respond(JSON.stringify(releaseFor(file, hex(bytes), hex(sums))));
      if (url.endsWith('SHA256SUMS.txt')) return respond(`${'ab'.repeat(32)}  ${file}\n`);
      return respond(bytes);
    });
    await expect(
      installCraft(dir, {
        platform: 'win32',
        arch: 'x64',
        lookup: () => [],
        fetch: mismatch,
        unpack: unpacked,
      }),
    ).rejects.toThrow('did not match its checksum');
    expect(unpacked).not.toHaveBeenCalled();
  });

  it('keeps only the command-line program from the official archive', async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'pb-craft-'));
    const file = 'craft-anything-0.7.0-windows-x64-portable.zip';
    const zip = storedZip([
      { name: 'pkg/craft-anything.exe', data: Buffer.from('the desktop app') },
      { name: 'pkg/craft-anything-cli.exe', data: Buffer.from('the cli') },
      { name: '../craft-anything-cli.exe', data: Buffer.from('outside') },
    ]);
    const sums = `${hex(zip)}  ${file}\n`;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.github.com/'))
        return respond(JSON.stringify(releaseFor(file, hex(zip), hex(sums))));
      if (url.endsWith('SHA256SUMS.txt')) return respond(sums);
      if (url.includes('objects.githubusercontent.com')) return respond(zip);
      return respond(null, 302, { location: 'https://objects.githubusercontent.com/the-file' });
    });
    const got = await installCraft(dir, {
      platform: 'win32',
      arch: 'x64',
      lookup: () => [],
      fetch: fetchImpl,
    });
    const saved = path.join(dir, 'tools', 'craft-anything', '0.7.0', 'craft-anything-cli.exe');
    expect(readFileSync(saved, 'utf8')).toBe('the cli');
    expect(
      existsSync(path.join(dir, 'tools', 'craft-anything', '0.7.0', 'craft-anything.exe')),
    ).toBe(false);
    expect(got.command).toContain(saved);
    expect(got.command).toContain('mcp');
    expect(existsSync(path.join(os.tmpdir(), 'craft-anything-cli.exe'))).toBe(false);
  });
});
