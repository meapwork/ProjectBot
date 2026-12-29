// Turns an argv into something the OS can execute directly, without a shell.
//
// On Windows, Node can only spawn real executables (.exe/.com) without a shell, but npm-installed
// CLIs (codex, opencode, ...) are `.cmd` shims, and an extensionless sh script sits next to
// each one. Running a .cmd through cmd.exe would expose prompts to cmd's quoting rules (and cmd
// cannot pass newlines at all), so instead we read the npm shim and launch what it points at:
// `node <script.js>` or the bundled `.exe`. Elsewhere, argv is returned as is, except that a CLI
// installed from Settings always resolves to the app's own copy (managedTools.ts).

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { managedBinary } from './managedTools.js';

export class ResolveError extends Error {}

/**
 * All PATH matches for a command, in PATH order. Looked up here instead of with Windows' `where`: on
 * a busy computer that took longer than its time limit, and an installed CLI counted as missing.
 */
export function onPath(command: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const names = path.extname(command)
    ? [command]
    : (env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
        .split(';')
        .filter(Boolean)
        .map((ext) => command + ext.toLowerCase());
  return (
    (env.PATH ?? env.Path ?? '')
      .split(path.delimiter)
      .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
      // A relative entry would depend on the folder the app was started in.
      .filter((dir) => path.isAbsolute(dir))
      .flatMap((dir) => names.map((name) => path.join(dir, name)))
      .filter(isFile)
  );
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false; // Not there, or a folder we may not read.
  }
}

/**
 * Parses an npm `cmd-shim` file and returns the argv prefix it runs. Handles both shim shapes:
 *   "%_prog%"  "%dp0%\node_modules\pkg\bin\cli.js" %*     (node script)
 *   "%dp0%\node_modules\pkg\bin\tool.exe"   %*            (native binary)
 */
export function parseNpmShim(content: string, shimDir: string): string[] | null {
  const target = content.match(/"%dp0%\\([^"]+)"\s+%\*/);
  if (!target) return null;
  const file = path.join(shimDir, target[1]!);
  if (/\.exe$/i.test(file)) return [file];
  if (/\.[cm]?js$/i.test(file)) {
    // The shim prefers a node.exe next to itself, else node on PATH. Our own runtime is a node
    // binary too and is always present, so use it when the shim has no bundled node.
    return [process.execPath, file];
  }
  return null;
}

/** Resolves argv[0] for a shell-free spawn. Throws ResolveError when it cannot be run safely. */
export async function resolveArgv(argv: string[]): Promise<string[]> {
  if (argv.length === 0) return argv;
  const [command, ...rest] = argv as [string, ...string[]];
  // The app's own copy, when the owner installed one in Settings.
  const managed = managedBinary(command);
  if (managed) return [managed, ...rest];
  if (process.platform !== 'win32') return argv;

  const candidates =
    path.isAbsolute(command) || command.includes('\\') || command.includes('/')
      ? [command]
      : onPath(command);
  if (candidates.length === 0) throw new ResolveError(`${command} was not found on PATH`);

  const exe = candidates.find((c) => /\.(exe|com)$/i.test(c));
  if (exe) return [exe, ...rest];

  const shim = candidates.find((c) => /\.(cmd|bat)$/i.test(c));
  if (shim) {
    let prefix: string[] | null;
    try {
      prefix = parseNpmShim(readFileSync(shim, 'utf8'), path.dirname(shim));
    } catch {
      prefix = null;
    }
    if (prefix) return [...prefix, ...rest];
    throw new ResolveError(
      `${path.basename(shim)} is a batch file, which can't be run safely without a shell. ` +
        'Point the command at the underlying executable instead.',
    );
  }
  // Absolute paths to other file types (or extensionless scripts): let the OS decide.
  if (path.isAbsolute(command)) return argv;
  throw new ResolveError(`${command} has no Windows executable on PATH`);
}
