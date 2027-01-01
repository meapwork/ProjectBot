// Installs an agent CLI into ProjectBot's own folder (data/tools), started by the server after a click
// in Settings. It never runs a vendor's install script or `npm install -g`: those write into the
// user's profile, where the computer's own copy lives.
//
//   node install-tool.mjs latest                 newest version per tool, as JSON
//   node install-tool.mjs install <tool> <root>  download, verify, extract, try it, then switch to it
//
// Every install gets a folder of its own, and `current.json` is written last. A download that fails,
// is cancelled or does not match its hash therefore leaves the copy in use as it was.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { chmod, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { createBrotliDecompress } from 'node:zlib';

const NPM = 'https://registry.npmjs.org/';
const MAX_BYTES = 1024 * 1024 * 1024;
const STALL_MS = 60_000;
const VERSION = /^\d+\.\d+\.\d+[\w.-]*$/;

/** `env` turns off a CLI's own updater, which would write to the computer's copy. */
export const TOOLS = {
  claude: {
    npm: '@anthropic-ai/claude-code',
    platformPackage: (os, arch, musl) => `@anthropic-ai/claude-code-${os}-${arch}${musl}`,
    files: ['claude'],
    env: { DISABLE_AUTOUPDATER: '1', DISABLE_UPDATES: '1' },
  },
  codex: {
    npm: '@openai/codex',
    platformPackage: (os, arch) => `@openai/codex-${os}-${arch}`,
    files: ['codex'],
    env: {}, // Codex only ever suggests an update.
  },
  grok: {
    npm: '@xai-official/grok',
    platformPackage: (os, arch) => `@xai-official/grok-${os}-${arch}`,
    files: ['grok'],
    env: { GROK_DISABLE_AUTOUPDATER: '1' },
  },
  opencode: {
    npm: 'opencode-ai',
    platformPackage: (os, arch, musl) =>
      `opencode-${os === 'win32' ? 'windows' : os}-${arch}${musl}`,
    files: ['opencode'],
    env: { OPENCODE_DISABLE_AUTOUPDATE: '1' },
  },
  antigravity: {
    github: 'google-antigravity/antigravity-cli',
    asset: (os, arch) =>
      `agy_cli_${{ win32: 'windows', darwin: 'mac', linux: 'linux' }[os]}_${arch}${os === 'win32' ? '.zip' : '.tar.gz'}`,
    files: ['agy', 'antigravity'],
    env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  },
  muse: {
    museChannel: 'https://api.meta.ai/muse-code/channels/muse-stable',
    artifact: (os, arch) =>
      `${arch === 'arm64' ? 'aarch64' : 'x86'}_${{ win32: 'windows', darwin: 'macos', linux: 'linux' }[os]}`,
    rawBinary: true,
    files: ['muse'],
    env: {},
  },
  copilot: {
    github: 'github/copilot-cli',
    asset: (os, arch, musl) =>
      `copilot-${os}${musl === '-musl' ? 'musl' : ''}-${arch}${os === 'win32' ? '.zip' : '.tar.gz'}`,
    files: ['copilot'],
    env: { COPILOT_AUTO_UPDATE: 'false' },
  },
  cline: {
    npm: 'cline',
    platformPackage: (os, arch) => `@cline/cli-${os === 'win32' ? 'windows' : os}-${arch}`,
    files: ['cline'],
    env: {},
  },
  devin: {
    manifest: 'https://static.devin.ai/cli/current/manifest.json',
    platformKey: (os, arch, musl) =>
      `${arch === 'arm64' ? 'aarch64' : 'x86_64'}-${os === 'win32' ? 'pc-windows' : os === 'darwin' ? 'apple-darwin' : `unknown-linux${musl}`}`,
    files: ['devin'],
    env: {},
  },
  mistral: {
    github: 'mistralai/mistral-vibe',
    asset: (os, arch, _musl, version) =>
      `vibe-acp-${os === 'win32' ? 'windows' : os}-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-${version}${os === 'win32' ? '.zip' : '.tar.gz'}`,
    files: ['vibe-acp'],
    env: { VIBE_ENABLE_TELEMETRY: 'false' },
  },
};

const muslSuffix = () =>
  process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime
    ? '-musl'
    : '';

async function json(fetchFn, url) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered HTTP ${res.status}`);
  return res.json();
}

const checkedVersion = (value) => {
  if (typeof value !== 'string' || !VERSION.test(value))
    throw new Error('The release has no usable version number');
  return value;
};

/** Newest release of a tool: { version, meta }. One small request. */
export async function latest(tool, fetchFn = fetch) {
  const spec = TOOLS[tool];
  const url = spec.npm
    ? `${NPM}${spec.npm}/latest`
    : spec.museChannel
      ? spec.museChannel
      : spec.manifest
        ? spec.manifest
        : `https://api.github.com/repos/${spec.github}/releases/latest`;
  const meta = await json(fetchFn, url);
  const version =
    spec.npm || spec.museChannel || spec.manifest
      ? meta.version
      : String(meta.tag_name).replace(/^v/, '');
  return { version: checkedVersion(version), meta };
}

/** The newest release's file for this computer, with the hash its publisher gives for it. */
export async function findRelease(
  tool,
  { fetchFn = fetch, os = process.platform, arch = process.arch, musl = muslSuffix() } = {},
) {
  const spec = TOOLS[tool];
  const { version, meta } = await latest(tool, fetchFn);
  if (spec.museChannel) {
    if (typeof meta.manifest_url !== 'string' || !meta.manifest_url.startsWith('https://'))
      throw new Error('The channel gives no release manifest address');
    const release = await json(fetchFn, meta.manifest_url);
    if (release.checksum_algorithm !== 'sha256')
      throw new Error('The release does not use SHA-256, so it cannot be verified');
    const entry = release.artifacts?.[spec.artifact(os, arch)];
    if (!entry) throw new Error(`There is no build of ${version} for ${os} ${arch}`);
    const hash = /^[0-9a-f]{64}$/.test(entry.checksum ?? '') ? entry.checksum : null;
    if (!hash) throw new Error('The release gives no SHA-256, so it cannot be verified');
    if (typeof entry.url !== 'string' || !entry.url.startsWith('https://'))
      throw new Error('The release points at an unexpected address');
    return { version, url: entry.url, algorithm: 'sha256', hash };
  }
  if (spec.manifest) {
    const entry = meta.platforms?.[spec.platformKey(os, arch, musl)];
    if (!entry) throw new Error(`There is no build of ${version} for ${os} ${arch}`);
    const hash = /^[0-9a-f]{64}$/.test(entry.sha256 ?? '') ? entry.sha256 : null;
    if (!hash) throw new Error('The release gives no SHA-256, so it cannot be verified');
    if (typeof entry.url !== 'string' || !entry.url.startsWith('https://static.devin.ai/cli/'))
      throw new Error('The release points at an unexpected address');
    return { version, url: entry.url, algorithm: 'sha256', hash };
  }
  if (spec.github) {
    const asset = meta.assets?.find((a) => a.name === spec.asset(os, arch, musl, version));
    if (!asset) throw new Error(`There is no build of ${version} for ${os} ${arch}`);
    const hash = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? '')?.[1];
    if (!hash) throw new Error('The release gives no SHA-256, so it cannot be verified');
    const url = asset.browser_download_url;
    if (!url.startsWith(`https://github.com/${spec.github}/releases/download/`))
      throw new Error('The release points at an unexpected address');
    return { version, url, algorithm: 'sha256', hash };
  }
  // The platform package's own `latest` can be years behind; the main package names the right one.
  const name = spec.platformPackage(os, arch, musl);
  const wanted = meta.optionalDependencies?.[name];
  if (!wanted) throw new Error(`There is no build of ${version} for ${os} ${arch}`);
  const alias = /^npm:(.+)@([^@]+)$/.exec(wanted);
  const [pkg, pkgVersion] = alias ? [alias[1], alias[2]] : [name, wanted];
  const { dist } = await json(fetchFn, `${NPM}${pkg}/${checkedVersion(pkgVersion)}`);
  const hash = /^sha512-([A-Za-z0-9+/]{86}==)$/.exec(dist?.integrity ?? '')?.[1];
  if (!hash) throw new Error('The package gives no SHA-512, so it cannot be verified');
  if (!dist.tarball?.startsWith(NPM))
    throw new Error('The package points at an unexpected address');
  return {
    version,
    url: dist.tarball,
    algorithm: 'sha512',
    hash: Buffer.from(hash, 'base64').toString('hex'),
  };
}

/** Streams a file to disk and throws unless its hash is the published one. */
async function download(release, file, fetchFn, log) {
  const abort = new AbortController();
  let stall = setTimeout(() => abort.abort(), STALL_MS);
  const hash = createHash(release.algorithm);
  const out = await open(file, 'wx');
  try {
    const res = await fetchFn(release.url, { signal: abort.signal });
    if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || 0;
    let bytes = 0;
    let shown = 0;
    for await (const chunk of res.body) {
      clearTimeout(stall);
      stall = setTimeout(() => abort.abort(), STALL_MS);
      bytes += chunk.byteLength;
      if (bytes > MAX_BYTES) throw new Error('The download is larger than 1 GB');
      hash.update(chunk);
      await out.writeFile(chunk);
      const percent = total ? Math.floor((bytes / total) * 10) * 10 : 0;
      if (percent > shown) log(`  ${(shown = percent)}% of ${Math.round(total / 1e6)} MB`);
    }
  } catch (e) {
    throw abort.signal.aborted ? new Error('The download stopped for a minute', { cause: e }) : e;
  } finally {
    clearTimeout(stall);
    await out.close();
  }
  if (hash.digest('hex') !== release.hash)
    throw new Error(
      `The download does not match its published ${release.algorithm.toUpperCase()}. Nothing was installed.`,
    );
}

const run = (file, args, options) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { windowsHide: true, ...options }, (error, stdout, stderr) =>
      error
        ? reject(new Error(`${path.basename(file)}: ${String(stderr).trim() || error.message}`))
        : resolve(String(stdout)),
    ),
  );

/** Windows' own tar reads zip files too; Git's, often first on PATH, does not. */
const tarProgram = () =>
  process.platform === 'win32'
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';

/** The CLI's program in an extracted package, unpacked first when it ships compressed (Grok). */
async function findProgram(dir, names) {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const name of names) {
    const plain = entries.find((e) => e.isFile() && e.name === `${name}${exe}`);
    if (plain) return path.join(plain.parentPath, plain.name);
    const packed = entries.find((e) => e.isFile() && e.name === `${name}${exe}.br`);
    if (packed) {
      const from = path.join(packed.parentPath, packed.name);
      const to = from.slice(0, -3);
      await pipeline(createReadStream(from), createBrotliDecompress(), createWriteStream(to));
      await rm(from);
      return to;
    }
  }
  throw new Error('The download does not contain the program');
}

async function readCurrent(home) {
  try {
    return JSON.parse(await readFile(path.join(home, 'current.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** Removes copies nobody points at. One that still runs stays (Windows refuses the rename). */
async function prune(home, keep) {
  for (const entry of await readdir(home, { withFileTypes: true })) {
    if (!entry.isDirectory() || keep.includes(entry.name)) continue;
    const dir = path.join(home, entry.name);
    const gone = path.join(home, `.old-${Date.now().toString(36)}`);
    try {
      await rename(dir, gone);
      await rm(gone, { recursive: true, force: true });
    } catch {
      // Tried again at the next install.
    }
  }
}

export async function install(tool, root, options = {}) {
  const { fetchFn = fetch, log = console.log } = options;
  const spec = TOOLS[tool];
  if (!spec) throw new Error(`Unknown tool: ${tool}`);
  const release = await findRelease(tool, options);
  log(`Version ${release.version}\nDownloading ${release.url}`);

  const home = path.join(root, tool);
  const before = await readCurrent(home);
  const name = `${release.version}-${Date.now().toString(36)}`;
  const dir = path.join(home, name);
  await mkdir(dir, { recursive: true });
  try {
    let program;
    if (spec.rawBinary) {
      const exe = process.platform === 'win32' ? '.exe' : '';
      program = path.join(dir, `${spec.files[0]}${exe}`);
      await download(release, program, fetchFn, log);
      log(`${release.algorithm.toUpperCase()} matches.`);
    } else {
      const archive = path.join(dir, 'download');
      await download(release, archive, fetchFn, log);
      log(`${release.algorithm.toUpperCase()} matches. Extracting.`);
      // Relative names: a drive letter reads as a remote host to some tars.
      await run(tarProgram(), ['-xf', 'download'], { cwd: dir, timeout: 5 * 60_000 });
      await rm(archive);
      program = await findProgram(dir, spec.files);
    }
    if (process.platform !== 'win32') await chmod(program, 0o755);
    log('Trying it.');
    const said = await run(program, ['--version'], {
      cwd: dir,
      timeout: 90_000, // A virus scanner reads all of a new program first.
      env: { ...process.env, ...spec.env },
    });
    if (!said.includes(release.version))
      throw new Error(`It should be ${release.version} but says "${said.trim().slice(0, 80)}"`);

    const pointer = path.join(home, 'current.json');
    const record = {
      version: release.version,
      dir: name,
      file: path.relative(home, program),
      previous: before?.dir ?? null,
      env: spec.env,
      source: release.url,
      [release.algorithm]: release.hash,
      installedAt: new Date().toISOString(),
    };
    await writeFile(`${pointer}.new`, JSON.stringify(record, null, 2));
    await rename(`${pointer}.new`, pointer);
  } catch (e) {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
    throw e;
  }
  // The copy before this one stays: a session may still be running it.
  await prune(home, [name, before?.dir]);
  log(`Installed ${release.version}.`);
  return release.version;
}

async function main([command, tool, root]) {
  if (command === 'latest') {
    const answers = await Promise.all(
      Object.keys(TOOLS).map((id) =>
        latest(id).then(
          ({ version }) => [id, version],
          () => [id, null],
        ),
      ),
    );
    console.log(JSON.stringify(Object.fromEntries(answers)));
  } else if (command === 'install' && TOOLS[tool] && root && path.isAbsolute(root)) {
    await install(tool, root);
  } else {
    throw new Error('Usage: install-tool.mjs latest | install <tool> <absolute folder>');
  }
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  });
}
