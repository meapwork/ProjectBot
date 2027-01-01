import { expect, it } from 'vitest';
import { keptStep } from './steps.js';

const step = (label: string, error: string | null = null) => ({
  id: '1',
  label,
  failed: error !== null,
  error,
});

it('keeps what a step was and the end of what went wrong', () => {
  const output = `${'line\n'.repeat(400)}\x1b[31mError: ENOSPC: no space left on device\x1b[0m\n`;
  const kept = keptStep(step('npm run build', output), []);
  expect(kept).toMatchObject({ label: 'npm run build', failed: 1 });
  expect(kept.error).toMatch(/Error: ENOSPC: no space left on device$/);
  expect(kept.error!.length).toBeLessThan(620);
  const trace = `Error: Cannot find module 'x'\n${'    at load (node:internal:1:2)\r\n'.repeat(90)}Node.js v22`;
  expect(keptStep(step('node x', trace), []).error).toBe(
    "Error: Cannot find module 'x'\nNode.js v22",
  );
  // A step that worked has no output here, whatever came with it.
  expect(keptStep({ ...step('ls'), error: 'a.txt' }, [])).toEqual({
    kind: 'tool',
    label: 'ls',
    failed: 0,
    error: null,
  });
  expect(keptStep(step(''), []).label).toBe('tool call');
});

it('keeps multiline model thinking steps, masks secrets, and clips very long notes', () => {
  const thought = {
    id: 't1',
    kind: 'thinking' as const,
    label: 'First line\n\n\nSecond line with TOKEN=hunter2 and secret-vault-value',
    failed: false,
    error: null,
  };
  const kept = keptStep(thought, ['secret-vault-value']);
  expect(kept).toEqual({
    kind: 'thinking',
    label: 'First line\n\nSecond line with TOKEN=[masked] and [masked]',
    failed: 0,
    error: null,
  });
  const long = keptStep({ ...thought, label: 'a'.repeat(2_000) }, []);
  expect(long.label.endsWith('…')).toBe(true);
  expect(long.label.length).toBeLessThanOrEqual(1_501);
  expect(keptStep({ ...thought, label: '   \n  ' }, []).label).toBe('');
});

it.each([
  ['mysql --password hunter2 shop'],
  ['mysql --password=hunter2 shop'],
  ['curl -u ann:hunter2 https://shop.example'],
  ['git clone https://ann:hunter2@git.example/shop.git'],
  ['git clone https://hunter2@git.example/shop.git'],
  ['curl -H "Authorization: Basic hunter2"'],
  ['curl -H "X-Api-Key: hunter2"'],
  ['SHOP_TOKEN=hunter2 node send.js'],
  ["$env:DB_PASSWORD = 'hunter2'; node send.js"],
  ['{"apiKey": "hunter2"}'],
  ['-----BEGIN PRIVATE KEY-----\nhunter2\n-----END PRIVATE KEY-----'],
  ['hunter2\n-----END RSA PRIVATE KEY-----\nnpm failed'],
  ['set my-api-key hunter2'],
  ['docker login --password-stdin --token hunter2'],
])('takes the secret out of %s', (text) => {
  const kept = keptStep(step(text, `cannot run: ${text}`), []);
  expect(JSON.stringify(kept)).not.toContain('hunter2');
  expect(JSON.stringify(kept)).toContain('[masked]');
});

it('takes out the keys the bot was given, also where the text is cut', () => {
  const key = 'plain words nobody would take for a key';
  const at = (before: number) => keptStep(step(`echo ${'x'.repeat(before)}${key} end`), [key]);
  for (const before of [0, 170, 190, 194]) {
    const { label } = at(before);
    expect(label).not.toContain('plain');
  }
  // An error is cut in the middle: near the end of its start, and near the start of its end.
  for (const n of [265, 280, 299])
    for (const text of [
      `${'x'.repeat(n)}${key}${'y'.repeat(900)}`,
      `${'x'.repeat(900)}${key}${'y'.repeat(n)}`,
    ])
      expect(keptStep(step('x', text), [key]).error).not.toMatch(/plain|a key/);
  expect(keptStep(step('echo plain \x1b[31mwords nobody would take for a key'), [key]).label).toBe(
    'echo [masked]',
  );
  // One is a part of another.
  expect(keptStep(step('echo abcdef-ghijkl'), ['abcdef', 'abcdef-ghijkl']).label).toBe(
    'echo [masked]',
  );
});

it('keeps nothing of a file that may hold passwords, nor of what a command writes', () => {
  for (const label of ['cat C:\\shop\\.env', 'type "config/credentials.json"', 'echo a > .env\nb'])
    expect(keptStep(step(label, 'A=hunter2'), [])).toMatchObject({
      label: expect.stringMatching(/^\w+ \(a file for passwords or keys\)$/),
      error: null,
    });
  expect(keptStep(step("cat > notes.txt <<'E'\nmy diary\nE"), []).label).toBe(
    "cat > notes.txt <<'E' …",
  );
});

it('leaves ordinary errors as they are', () => {
  for (const error of [
    'SyntaxError: Unexpected token \'<\', "<!doctype" is not valid JSON',
    'fatal: bad object 98a9968c1f2e3d4c5b6a79880716253443526170',
    'src/keyboard.ts(12,3): error TS2304: Cannot find name',
  ])
    expect(keptStep(step('x', error), []).error).toBe(error);
});

it('is quick with any output, however long', () => {
  const parts = [
    'a',
    '-',
    'a-',
    'key',
    'key-',
    'key ',
    'key="',
    "key='",
    'key=',
    '://a',
    ' -u ',
    '=',
    ' ',
    '\n \t',
  ];
  parts.push(
    '-----BEGIN ',
    '-----END ',
    'authorization ',
    'authorization: ',
    'hf_',
    'eyJaaaaaaaa-',
    'Bearer ',
  );
  const text = (part: string) => part.repeat(20_000 / part.length);
  for (const part of parts)
    for (const start of ['', 'key', ' -u ', '--token ']) {
      const from = performance.now();
      keptStep(step('x', start + text(part)), []);
      // A few ms each. A rule that looks through the rest again at every place takes minutes.
      expect(performance.now() - from, JSON.stringify(start + part)).toBeLessThan(1500);
    }
});
