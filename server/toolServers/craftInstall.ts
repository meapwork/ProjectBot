import { execFile } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { chmod, copyFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { promisify } from 'node:util';
import { onPath } from '../agents/resolve.js';
import { TeamError } from '../team/service.js';
import {
  CRAFT_BINARY,
  craftFile,
  type CraftFile,
  type CraftProgram,
} from '../../shared/craftAnything.js';
import { writeCommand } from './command.js';

/*
 * Fetches the official Craft Anything command-line build when the owner asks.
 * The bytes come only from that GitHub release, and only the checksum published
 * with the release is accepted. The desktop app in the same archive is left there.
 */

const REPO = 'storytold/craft-anything';
const ARCHIVE_MAX = 120 * 1024 * 1024;
const JSON_MAX = 2 * 1024 * 1024;
const SUMS_MAX = 1024 * 1024;
const run = promisify(execFile);

export interface CraftHooks {
  platform?: NodeJS.Platform;
  arch?: string;
  /** Programs already on PATH. The default looks them up. */
  lookup?: () => string[];
  fetch?: typeof fetch;
  /** Opens the command-line program out of an archive. The default uses tar. `dir` is removed afterwards. */
  unpack?: (archive: string, binary: string) => Promise<{ file: string; dir: string | null }>;
}

const same = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** A path inside an archive that is exactly the program, with no way out of the folder. */
export function safeMember(name: string, binary: string): boolean {
  if (name.includes('\0') || name.startsWith('/') || name.startsWith('\\')) return false;
  const parts = name.replace(/\\/g, '/').replace(/^\.\//, '').split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return false;
  return parts[parts.length - 1] === binary;
}

/** The checksum line GitHub publishes for one file. */
export function sumsMatch(text: string, file: string, hex: string): boolean {
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([a-f0-9]{64}) [ *](\S+)$/i);
    if (match && match[2] === file) return same(match[1]!.toLowerCase(), hex.toLowerCase());
  }
  return false;
}

interface Asset {
  name: string;
  digest?: string;
}

interface Release {
  tag_name?: string;
  assets?: Asset[];
}

const digestOf = (asset: Asset | undefined) => {
  const hex = asset?.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1]?.toLowerCase();
  if (!hex) throw new TeamError(502, 'GitHub did not publish a checksum for that build.');
  return hex;
};

const hostOk = (hostname: string, first: boolean) =>
  first
    ? hostname === 'github.com' || hostname === 'api.github.com'
    : hostname === 'github.com' ||
      hostname === 'release-assets.githubusercontent.com' ||
      hostname === 'objects.githubusercontent.com';

async function fetchAllowed(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    const parsed = URL.parse(current);
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password)
      throw new TeamError(502, 'The download left GitHub.');
    if (!hostOk(parsed.hostname, hop === 0)) throw new TeamError(502, 'The download left GitHub.');
    const res = await fetchImpl(current, {
      redirect: 'manual',
      headers: { 'User-Agent': 'ProjectBot', ...headers },
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new TeamError(502, 'The download from GitHub stopped.');
      current = new URL(next, current).href;
      continue;
    }
    if (!res.ok) throw new TeamError(502, 'GitHub did not return the Craft Anything release.');
    return res;
  }
  throw new TeamError(502, 'The download from GitHub stopped.');
}

async function readCapped(res: Response, max: number): Promise<Buffer> {
  const reader = res.body?.getReader();
  if (!reader) throw new TeamError(502, 'The download from GitHub stopped.');
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) throw new TeamError(502, 'The download from GitHub was larger than expected.');
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function downloadFile(
  url: string,
  dest: string,
  max: number,
  fetchImpl: typeof fetch,
): Promise<string> {
  const res = await fetchAllowed(url, {}, fetchImpl);
  const length = Number(res.headers.get('content-length'));
  if (Number.isFinite(length) && length > max)
    throw new TeamError(502, 'The download from GitHub was larger than expected.');
  const reader = res.body?.getReader();
  if (!reader) throw new TeamError(502, 'The download from GitHub stopped.');
  const hash = createHash('sha256');
  const out = createWriteStream(dest);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max)
        throw new TeamError(502, 'The download from GitHub was larger than expected.');
      hash.update(value);
      if (!out.write(value)) await once(out, 'drain');
    }
    out.end();
    await finished(out);
  } catch (error) {
    out.destroy();
    if (error instanceof TeamError) throw error;
    throw new TeamError(502, 'The download from GitHub stopped.');
  }
  return hash.digest('hex');
}

// By its full path on Windows: Git's own tar can come first there, takes "C:" for another computer and opens no zip.
const TAR =
  process.platform === 'win32'
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';

async function listArchive(archive: string): Promise<string[]> {
  try {
    const { stdout } = await run(TAR, ['-tf', archive], {
      windowsHide: true,
      maxBuffer: 2_000_000,
    });
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      throw new TeamError(502, 'This computer has no tar program, which the install needs.');
    throw new TeamError(502, 'The build could not be opened.');
  }
}

/** Extracts one member and returns its path. The caller deletes `dir`. */
export async function extractMember(
  archive: string,
  member: string,
  binary: string,
): Promise<{ file: string; dir: string }> {
  if (!safeMember(member, binary))
    throw new TeamError(502, 'The build tried to write outside its folder.');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pb-craft-out-'));
  try {
    await run(TAR, ['-xf', archive, '-C', dir, '--', member], { windowsHide: true });
  } catch {
    await rm(dir, { recursive: true, force: true });
    throw new TeamError(502, 'The build could not be opened.');
  }
  const file = path.resolve(dir, ...member.replace(/\\/g, '/').split('/'));
  const root = path.resolve(dir) + path.sep;
  if (!file.startsWith(root) || !existsSync(file)) {
    await rm(dir, { recursive: true, force: true });
    throw new TeamError(502, 'The build did not contain its command-line program.');
  }
  return { file, dir };
}

const homeOf = (dataDir: string) => path.join(dataDir, 'tools', 'craft-anything');

function ourCopy(dataDir: string): string | null {
  const home = homeOf(dataDir);
  if (!existsSync(home)) return null;
  const versions = readdirSync(home, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+\.\d+\.\d+$/.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => {
      // Newest first. Text order would put 0.9 ahead of 0.10.
      const left = a.split('.').map(Number);
      const right = b.split('.').map(Number);
      for (let i = 0; i < 3; i++) {
        const diff = (right[i] ?? 0) - (left[i] ?? 0);
        if (diff) return diff;
      }
      return 0;
    });
  for (const version of versions)
    for (const name of [`${CRAFT_BINARY}.exe`, CRAFT_BINARY]) {
      const file = path.join(home, version, name);
      if (existsSync(file)) return file;
    }
  return null;
}

/** The command to connect, when Craft Anything is already on this computer. */
export function craftReady(
  dataDir: string,
  lookup: () => string[] = () => onPath(CRAFT_BINARY),
): CraftProgram {
  if (lookup().length) return { ready: true, command: writeCommand([CRAFT_BINARY, 'mcp']) };
  const copy = ourCopy(dataDir);
  return copy
    ? { ready: true, command: writeCommand([copy, 'mcp']) }
    : { ready: false, command: null };
}

const releaseUrl = `https://api.github.com/repos/${REPO}/releases/latest`;
const fileUrl = (tag: string, file: string) =>
  `https://github.com/${REPO}/releases/download/${tag}/${file}`;

interface Got {
  tag: string;
  version: string;
  file: CraftFile;
  hex: string;
  sumsHex: string;
}

async function describe(platform: string, arch: string, fetchImpl: typeof fetch): Promise<Got> {
  const res = await fetchAllowed(releaseUrl, { Accept: 'application/vnd.github+json' }, fetchImpl);
  const release = JSON.parse((await readCapped(res, JSON_MAX)).toString('utf8')) as Release;
  const version = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name ?? '')?.[1];
  if (!version) throw new TeamError(502, 'GitHub did not return the Craft Anything release.');
  const file = craftFile(version, platform, arch);
  if (!file) throw new TeamError(400, 'Craft Anything has no build for this computer.');
  const assets = release.assets ?? [];
  const asset = assets.find((item) => item.name === file.file);
  const sums = assets.find((item) => item.name === 'SHA256SUMS.txt');
  if (!asset || !sums) throw new TeamError(502, 'Craft Anything has no build for this computer.');
  return { tag: release.tag_name!, version, file, hex: digestOf(asset), sumsHex: digestOf(sums) };
}

const locks = new Map<string, Promise<CraftProgram>>();

/**
 * Downloads the official build when it is missing, checks both published checksums,
 * and keeps only the command-line program under this app's data folder.
 */
export function installCraft(dataDir: string, hooks: CraftHooks = {}): Promise<CraftProgram> {
  const lookup = hooks.lookup ?? (() => onPath(CRAFT_BINARY));
  const ready = craftReady(dataDir, lookup);
  if (ready.ready) return Promise.resolve(ready);
  const key = path.resolve(dataDir);
  const running = locks.get(key);
  if (running) return running;
  const job = place(dataDir, hooks).finally(() => locks.delete(key));
  locks.set(key, job);
  return job;
}

async function place(dataDir: string, hooks: CraftHooks): Promise<CraftProgram> {
  const fetchImpl = hooks.fetch ?? fetch;
  const platform = hooks.platform ?? process.platform;
  const arch = hooks.arch ?? process.arch;
  let temp: string | null = null;
  let extra: string | null = null;
  try {
    const described = await describe(platform, arch, fetchImpl);
    temp = await mkdtemp(path.join(os.tmpdir(), 'pb-craft-'));
    const archive = path.join(temp, described.file.file);
    const sumsRes = await fetchAllowed(fileUrl(described.tag, 'SHA256SUMS.txt'), {}, fetchImpl);
    const sumsText = (await readCapped(sumsRes, SUMS_MAX)).toString('utf8');
    const sumsHash = createHash('sha256').update(sumsText).digest('hex');
    if (
      !same(sumsHash, described.sumsHex) ||
      !sumsMatch(sumsText, described.file.file, described.hex)
    )
      throw new TeamError(502, 'The file from GitHub did not match its checksum.');
    const got = await downloadFile(
      fileUrl(described.tag, described.file.file),
      archive,
      ARCHIVE_MAX,
      fetchImpl,
    );
    if (!same(got, described.hex))
      throw new TeamError(502, 'The file from GitHub did not match its checksum.');
    const unpack = hooks.unpack ?? extractChecked;
    const found = await unpack(archive, described.file.binary);
    extra = found.dir;
    const folder = path.join(homeOf(dataDir), described.version);
    mkdirSync(folder, { recursive: true });
    const dest = path.join(folder, described.file.binary);
    await copyFile(found.file, dest);
    if (process.platform !== 'win32') await chmod(dest, 0o755);
    return { ready: true, command: writeCommand([dest, 'mcp']) };
  } catch (error) {
    if (error instanceof TeamError) {
      console.error(`[craft] ${error.message}`);
      throw error;
    }
    console.error('[craft] install failed');
    throw new TeamError(502, 'The download from GitHub stopped.');
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    if (extra) await rm(extra, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Lists the archive, keeps the one safe member, and returns that file. */
async function extractChecked(
  archive: string,
  binary: string,
): Promise<{ file: string; dir: string | null }> {
  const names = await listArchive(archive);
  const members = names.filter((name) => safeMember(name, binary));
  if (members.length !== 1)
    throw new TeamError(502, 'The build did not contain its command-line program.');
  return extractMember(archive, members[0]!, binary);
}
