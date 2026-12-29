import { existsSync } from 'node:fs';
import path from 'node:path';
import { resolveArgv } from '../agents/resolve.js';
import { TeamError } from '../team/service.js';

/** Splits what the owner typed into a program and its arguments. Quotes keep words together, and
 *  "\" is an ordinary character, as in a Windows path. There is no shell: "&&" is only a word. */
export function readCommand(text: string): string[] {
  const argv: string[] = [];
  let word = '';
  let open = false;
  let quote = '';
  for (const c of text.trim()) {
    if (quote) {
      if (c === quote) quote = '';
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      open = true;
    } else if (/\s/.test(c)) {
      if (word || open) argv.push(word);
      word = '';
      open = false;
    } else word += c;
  }
  if (quote) throw new TeamError(400, 'The command has a quote that is not closed');
  if (word || open) argv.push(word);
  // It could not be shown again as it is.
  if (argv.some((w) => w.includes('"') && w.includes("'")))
    throw new TeamError(400, 'Use only one kind of quote in a word of the command');
  if (!argv[0]) throw new TeamError(400, 'Give the command that starts it');
  return argv;
}

export function writeCommand(argv: string[]): string {
  return argv
    .map((word) => {
      if (word && !/[\s"']/.test(word)) return word;
      return word.includes('"') ? `'${word}'` : `"${word}"`;
    })
    .join(' ');
}

/** What really starts. npx is a batch file on Windows; its own script runs without a shell. */
export async function startable(argv: string[]): Promise<string[]> {
  if (process.platform === 'win32' && /^npx(\.cmd)?$/i.test(argv[0]!)) {
    const script = path.join(
      path.dirname(process.execPath),
      'node_modules',
      'npm',
      'bin',
      'npx-cli.js',
    );
    if (existsSync(script)) return [process.execPath, script, ...argv.slice(1)];
  }
  return resolveArgv(argv);
}
