import type { Step } from '../agents/structured/channel.js';
import type { Db } from '../db.js';
import { maskSecrets } from '../orchestrator/handoffDigest.js';
import { SECRET } from './changes.js';

// What a bot did on the way to an answer: one line for each tool it used, and some of the output when that failed.
// The owner sees it under the answer; of the bots only that one can look it up (findAsAgent). It is masked before it is written, and the output of a step that
// worked is never kept.

export const STEPS_SCHEMA = `
  CREATE TABLE team_steps (
    id         INTEGER PRIMARY KEY,
    message_id INTEGER NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
    label      TEXT NOT NULL,
    failed     INTEGER NOT NULL,
    -- The start and the end of what it said, of a step that failed.
    error      TEXT
  );
  CREATE INDEX team_steps_message ON team_steps(message_id);
`;

export interface KeptStep {
  kind: 'tool' | 'thinking';
  label: string;
  failed: number;
  error: string | null;
}

const LABEL = 200;
const THOUGHT_LIMIT = 1_500;
/** Of its start and of its end: the name of an error can be in either. */
const ERROR = 300;
/** Kept of one message, those that failed first. */
const MOST = 100;
/** Shorter ones are in ordinary words too. */
const SHORTEST_SECRET = 6;

const WORD = '[a-z0-9_-]';
const NAMES = '(?:key|token|secret|password|passwd|passphrase|pwd|credentials?|auth|cookie)';
const VALUE = `("[^"]*"|'[^']*'|[^\\s"',;]{4,})`;
/** What maskSecrets leaves: it was made for chats, and these are commands and their output. A rule may only start
 *  where a word does, and look through each word once: this is output of any length, and the server waits for it. */
const MORE: [RegExp, string][] = [
  // The first is the rest of a key whose start was cut off.
  [/^(?:(?!-----BEGIN)[\s\S])*?-----END[^-\n]*KEY[^-\n]*-----/, '[masked]'],
  [/-----BEGIN[\s\S]*?(?:-----END[^-\n]*-----|$)/g, '[masked]'],
  [
    /\b(?:xox[abeoprs]-|npm_|[sr]k_(?:live|test)_|glpat-|hf_|AGE-SECRET-KEY-)[\w-]{10,}/g,
    '[masked]',
  ],
  [/(?<=[a-z0-9+.-])(:\/\/)[^\s/@]+@/gi, '$1[masked]@'],
  [/(authorization["']?\s*[:=]\s*["']?(?:(?:basic|bearer|token)\s+)?)[^\s"']+/gi, '$1[masked]'],
  // The word after it can be an option too (--password-stdin --token abc): then the one after that as well.
  [
    new RegExp(
      `(?<!${WORD})((?=[a-z0-9_]*-${WORD}*${NAMES})${WORD}+(?:\\s+|=))(?:-\\S+\\s+)?("[^"]*"|'[^']*'|\\S+)`,
      'gi',
    ),
    '$1[masked]',
  ],
  [
    new RegExp(`(?<!${WORD})((?=${WORD}*${NAMES})${WORD}+["']?\\s*[:=]\\s*)${VALUE}`, 'gi'),
    '$1[masked]',
  ],
  [/(\s(?:-u|--user)[\s=]+)[^\s=]\S*:\S+/g, '$1[masked]'],
];

export function maskStep(text: string, secrets: string[]): string {
  // First, or a colour in the middle of a key would hide it.
  // eslint-disable-next-line no-control-regex -- the colours of a terminal
  let out = text.replace(/\x1b\[[0-9;?]*[a-z]/gi, '').replaceAll('\r\n', '\n');
  // The longest first: one can be a part of another.
  for (const secret of [...secrets].sort((a, b) => b.length - a.length))
    if (secret.length >= SHORTEST_SECRET) out = out.replaceAll(secret, '[masked]');
  for (const [pattern, to] of MORE) out = out.replace(pattern, to);
  return maskSecrets(out);
}

const ends = (text: string) =>
  text.length <= 2 * ERROR ? text : `${text.slice(0, ERROR)}\n…\n${text.slice(-ERROR)}`;

/** Whether a command or label names a file that may hold passwords or keys. */
export function isSecretPath(text: string): boolean {
  const words = text.split(/[\s"'`=:;|&<>()]+/).filter(Boolean);
  return words.some((word) => SECRET.test(word.replaceAll('\\', '/')));
}

/** A model thinking step, masked and tidied while keeping paragraphs intact. */
export function keptThought(text: string, secrets: string[], limit = THOUGHT_LIMIT): string {
  const masked = maskStep(text, secrets)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!masked) return '';
  return masked.length > limit ? `${masked.slice(0, limit).trimEnd()}…` : masked;
}

/** As it is kept. Masked in full first: a secret that is cut in two would not be known as one. */
export function keptStep(step: Step, secrets: string[]): KeptStep {
  if (step.kind === 'thinking') {
    return {
      kind: 'thinking',
      label: keptThought(step.label, secrets),
      failed: 0,
      error: null,
    };
  }
  const failed = step.failed ? 1 : 0;
  const words = step.label.split(/[\s"'`=:;|&<>()]+/).filter(Boolean);
  // What is in such a file may be a password, and so may what the command writes there.
  if (words.some((word) => SECRET.test(word.replaceAll('\\', '/'))))
    return {
      kind: 'tool',
      label: `${words[0]} (a file for passwords or keys)`,
      failed,
      error: null,
    };
  // Later lines of a command are what it writes somewhere.
  const [first = '', ...rest] = maskStep(step.label, secrets).trim().split('\n');
  const label = first.trim() || 'tool call';
  const error = maskStep(step.error ?? '', secrets)
    // Where in a program it went wrong says little, and takes all the room.
    .replace(/^[ \t]+at .*(?:\n|$)/gm, '')
    .trim();
  return {
    kind: 'tool',
    label: label.length > LABEL || rest.length ? `${label.slice(0, LABEL)} …` : label,
    failed,
    error: step.failed && error ? ends(error) : null,
  };
}

export class Steps {
  constructor(private readonly db: Db) {}

  /** Adds to what is known of a message: it can take several turns, on several models. */
  keep(messageId: number, steps: Step[], secrets: string[]): void {
    const add = this.db.prepare(
      'INSERT INTO team_steps (message_id, kind, label, failed, error) VALUES (?, ?, ?, ?, ?)',
    );
    for (const step of steps) {
      const { kind, label, failed, error } = keptStep(step, secrets);
      if (kind === 'thinking' && !label) continue;
      add.run(messageId, kind, label, failed, error);
    }
    this.db
      .prepare(
        `DELETE FROM team_steps WHERE message_id = ?1 AND id NOT IN (
           SELECT id FROM team_steps WHERE message_id = ?1 ORDER BY failed DESC, id DESC LIMIT ${MOST})`,
      )
      .run(messageId);
  }

  count(messageId: number): { count: number; failed: number; thinking: number } {
    return this.db
      .prepare(
        `SELECT COUNT(*) AS count,
                COALESCE(SUM(failed), 0) AS failed,
                COALESCE(SUM(CASE WHEN kind = 'thinking' THEN 1 ELSE 0 END), 0) AS thinking
         FROM team_steps WHERE message_id = ?`,
      )
      .get(messageId) as { count: number; failed: number; thinking: number };
  }

  of(messageId: number): KeptStep[] {
    return this.db
      .prepare('SELECT kind, label, failed, error FROM team_steps WHERE message_id = ? ORDER BY id')
      .all(messageId) as unknown as KeptStep[];
  }

  /** Those with all of the words, newest first, of messages in these threads that are over. */
  find(words: string[], threads: number[], limit: number): (KeptStep & { message_id: number })[] {
    if (!words.length || !threads.length) return [];
    const has = words
      .map((_, i) => `(s.label || ' ' || coalesce(s.error, '')) LIKE ?${i + 3} ESCAPE '\\'`)
      .join(' AND ');
    return this.db
      .prepare(
        `SELECT s.message_id, s.kind, s.label, s.failed, s.error
         FROM team_messages m JOIN team_steps s ON s.message_id = m.id
         WHERE m.to_thread IN (SELECT value FROM json_each(?1))
           AND s.kind = 'tool'
           AND m.held = 0 AND m.quiet = 0 AND m.ended_at IS NOT NULL AND ${has}
         ORDER BY s.id DESC LIMIT ?2`,
      )
      .all(
        JSON.stringify(threads),
        limit,
        ...words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`),
      ) as unknown as (KeptStep & { message_id: number })[];
  }
}
