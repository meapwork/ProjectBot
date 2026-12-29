// Makes ProjectBot as one folder that runs by itself, and packs it: the native app, a Node runtime
// and the built server (docs/NATIVE-APP.md).
//
//   node scripts/native-bundle.mjs              build everything
//   node scripts/native-bundle.mjs --keep-app   reuse the server built by an earlier run
//
// It builds from what is committed (git archive of HEAD), never from the working tree, so that
// nobody's unfinished work ends up in a download. The result is for the system it runs on.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = path.join(ROOT, '.temp', 'native-bundle');
const SRC = path.join(WORK, 'src');
const NATIVE_SRC = path.join(WORK, 'native-src');
const NATIVE_OUT = path.join(ROOT, '.temp', 'native-target');
const keepApp = process.argv.includes('--keep-app');
const windows = process.platform === 'win32';
const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const system = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform];
if (!system) throw new Error(`No bundle is made for ${process.platform}`);
const name = `ProjectBot-${version}-${system}-${process.arch}`;
const OUT = path.join(WORK, name);
// On Windows the system's own tar: it writes zip files, and the one that comes with Git takes a
// drive letter for the name of another computer.
const TAR = windows
  ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  : 'tar';

/** What the build needs, as the Docker package takes it (deploy/Dockerfile). */
const SOURCES = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.server.json',
  'vite.config.ts',
  'scripts/build.mjs',
  'client',
  'shared',
  'server',
];
/** What the running server reads beside its own code. The .cs files are Screen Use on Windows. */
const BESIDE = [
  'package.json',
  'server/sops.default.yml',
  'scripts/board-mcp.mjs',
  'scripts/claude-session-hook.mjs',
  'scripts/claude-statusline.mjs',
  'scripts/install-tool.mjs',
  ...(windows
    ? ['scripts/desktop-helper.cs', 'scripts/desktop-icon.cs', 'scripts/desktop-voice.cs']
    : []),
];

function run(what, command, args, options = {}) {
  console.log(`[bundle] ${what}`);
  const done = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (done.error) throw done.error;
  if (done.status !== 0) throw new Error(`${what} failed with ${done.status}`);
  return done;
}

/** npm through its own script, so that no shell is needed for npm.cmd on Windows. */
function npm(what, args) {
  const cli = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(
      path.dirname(process.execPath),
      '..',
      'lib',
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    ),
  ].find((file) => existsSync(file));
  if (!cli) throw new Error('npm was not found beside this Node');
  run(what, process.execPath, [cli, ...args, '--no-audit', '--no-fund'], { cwd: SRC });
}

/** Puts the named paths into an empty folder as they are committed. */
function takeCommitted(folder, paths) {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const archive = spawnSync('git', ['archive', '--format=tar', 'HEAD', ...paths], {
    cwd: ROOT,
    maxBuffer: 1 << 30,
  });
  if (archive.status !== 0) throw new Error(`git archive failed: ${archive.stderr}`);
  const unpack = spawnSync(TAR, ['-x', '-f', '-'], { cwd: folder, input: archive.stdout });
  if (unpack.status !== 0) throw new Error(`tar failed: ${unpack.stderr}`);
}

function buildServer() {
  console.log('[bundle] taking the committed sources');
  takeCommitted(SRC, SOURCES);
  npm('installing what the build needs', ['ci', '--include=dev']);
  run('building the client and the server', process.execPath, ['scripts/build.mjs'], { cwd: SRC });
  npm('leaving only what the server needs to run', ['prune', '--omit=dev']);
}

function buildNative() {
  // The stylesheet gives the app its colours when it is built (native/build.rs).
  takeCommitted(NATIVE_SRC, ['native', 'client/src/styles.css']);
  run('building the native app', 'cargo', ['build', '--release', '--locked'], {
    cwd: path.join(NATIVE_SRC, 'native'),
    // The same output folder as a build in the tree, so that the crates are compiled once.
    env: { ...process.env, CARGO_TARGET_DIR: NATIVE_OUT },
  });
}

function assemble() {
  rmSync(OUT, { recursive: true, force: true });
  const app = path.join(OUT, 'app');
  mkdirSync(path.join(OUT, 'node'), { recursive: true });
  cpSync(path.join(SRC, 'dist'), path.join(app, 'dist'), { recursive: true });
  cpSync(path.join(SRC, 'node_modules'), path.join(app, 'node_modules'), { recursive: true });
  for (const file of BESIDE) {
    mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    writeFileSync(path.join(app, file), committed(file));
  }
  // The runtime this very script runs on, with its licence.
  const node = windows ? 'node.exe' : 'node';
  cpSync(process.execPath, path.join(OUT, 'node', node));
  for (const licence of ['LICENSE', path.join('..', 'LICENSE')]) {
    const file = path.join(path.dirname(process.execPath), licence);
    if (existsSync(file)) {
      cpSync(file, path.join(OUT, 'node', 'LICENSE'));
      break;
    }
  }
  const built = path.join(NATIVE_OUT, 'release', windows ? 'projectbot.exe' : 'projectbot');
  if (!existsSync(built)) throw new Error(`The native app is not built: ${built}`);
  cpSync(built, path.join(OUT, windows ? 'ProjectBot.exe' : 'ProjectBot'));
  for (const file of ['LICENSE', 'README.md']) writeFileSync(path.join(OUT, file), committed(file));
}

/** A file as it is committed, so that everything in the bundle is of one commit. */
function committed(file) {
  const shown = spawnSync('git', ['show', `HEAD:${file}`], { cwd: ROOT, maxBuffer: 1 << 26 });
  if (shown.status !== 0) throw new Error(`${file} is not committed`);
  return shown.stdout;
}

function size(folder) {
  let total = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    total += entry.isDirectory() ? size(full) : statSync(full).size;
  }
  return total;
}

function pack() {
  const file = path.join(WORK, `${name}.${windows ? 'zip' : 'tar.gz'}`);
  rmSync(file, { force: true });
  // The system's tar on Windows writes a zip when the name says so.
  const packed = path.basename(file);
  run('packing', TAR, windows ? ['-a', '-c', '-f', packed, name] : ['-czf', packed, name], {
    cwd: WORK,
  });
  const sum = createHash('sha256').update(readFileSync(file)).digest('hex');
  const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  console.log(`[bundle] ${file}`);
  console.log(`[bundle] folder ${mb(size(OUT))}, packed ${mb(statSync(file).size)}, sha256 ${sum}`);
}

if (!keepApp || !existsSync(path.join(SRC, 'dist', 'server', 'index.js'))) buildServer();
if (!process.argv.includes('--keep-native')) buildNative();
assemble();
pack();
