import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FILES, sayable, Voice } from './voice.js';

let dir: string;
beforeEach(() => (dir = mkdtempSync(path.join(tmpdir(), 'pb-voice-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

class Fake extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  kill = vi.fn();
}
function setup(rest?: number) {
  const program = new Fake();
  const launch = vi.fn(async () => program);
  const voice = new Voice({ source: '', built: '', dir, launch, rest });
  const folder = path.join(dir, 'parakeet-110m-en-1');
  mkdirSync(folder);
  for (const file of FILES) writeFileSync(path.join(folder, file), '');
  const heard = { begun: vi.fn(), speaks: vi.fn(), part: vi.fn(), done: vi.fn(), failed: vi.fn() };
  return { program, voice, heard, launch };
}

it('passes on sentence after sentence, until it is told to end', async () => {
  const { program, voice, heard } = setup();
  const listening = voice.listen(heard);
  await tick();
  program.stdout.write(
    '1\tlistening\n1\tspeaks\n1\tpart\tOpen\n1\ttimes\t496 150\n1\ttext\tOpen Calculator.\n',
  );
  program.stdout.write('1\tspeaks\n1\tnone\n1\tspeaks\n');
  await tick();
  listening.finish();
  program.stdout.write('1\ttext\tAnd Paint.\n1\ttext\tagain\n');
  await tick();
  expect(heard.begun).toHaveBeenCalledTimes(1);
  expect(heard.part).toHaveBeenCalledWith('Open', false);
  expect(heard.speaks).toHaveBeenCalledTimes(3);
  expect(heard.done.mock.calls).toEqual([
    ['Open Calculator.', false, { words: 496, recognise: 150 }],
    // Times belong to one sentence only.
    [null, false, undefined],
    ['And Paint.', true, undefined],
  ]);
  expect(String(program.stdin.read())).toBe('open\t1\ndone\nclose\n');
  // It stays, with the microphone closed, for the next time.
  expect(program.stdin.writableEnded).toBe(false);
  program.emit('exit');
  await tick(150);
  expect(heard.failed).not.toHaveBeenCalled();
});

it('uses the same program again, and does not mix up what was said before', async () => {
  const { program, voice, heard, launch } = setup();
  await voice.prepare();
  voice.listen(heard).cancel();
  const next = { begun: vi.fn(), speaks: vi.fn(), done: vi.fn(), failed: vi.fn() };
  voice.listen(next);
  await tick();
  program.stdout.write('1\ttext\tDelete it\n2\ttext\tOpen Paint.\n');
  await tick();
  expect(launch).toHaveBeenCalledTimes(1);
  expect(heard.done).not.toHaveBeenCalled();
  expect(next.done.mock.calls).toEqual([['Open Paint.', false, undefined]]);

  program.stdout.write('2\tproblem\tno-microphone\n');
  await tick();
  expect(next.failed).toHaveBeenCalledWith(expect.stringMatching(/microphone/i));
  voice.rest();
  await tick();
  expect(program.stdin.writableEnded).toBe(true);
});

it('says when it broke, starts anew the next time, and goes when it is not used', async () => {
  const { program, voice, heard, launch } = setup(30);
  voice.listen(heard);
  await tick();
  program.emit('exit');
  await tick(150);
  expect(heard.failed).toHaveBeenCalledTimes(1);
  voice.listen(heard).cancel();
  await tick();
  expect(launch).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(program.stdin.writableEnded).toBe(true));
});

it('refuses a file that is not the one it expects, and leaves nothing behind', async () => {
  const part = (body: string) => ({
    url: 'https://example.com/silero_vad.int8.onnx',
    sha256: createHash('sha256').update('good').digest('hex'),
    size: body.length,
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  for (const [body, why] of [
    ['evil', /not the file/],
    ['good', /is missing/],
  ] as const) {
    const voice = new Voice({
      source: '',
      built: '',
      dir,
      parts: [part(body)],
      get: async () => new Response(body),
    });
    await voice.install();
    expect(voice.status()).toMatchObject({ state: 'none', problem: expect.stringMatching(why) });
    expect(readdirSync(dir)).toEqual([]);
  }
  expect(existsSync(dir)).toBe(true);
});

it('installs Vietnamese separately, checks each file and keeps both models ready', async () => {
  const { voice: english } = setup();
  const checkpoint: Record<string, string> = {
    'encoder.int8.onnx': 'encoder-epoch-12-avg-8.int8.onnx',
    'decoder.int8.onnx': 'decoder-epoch-12-avg-8.onnx',
    'joiner.int8.onnx': 'joiner-epoch-12-avg-8.int8.onnx',
  };
  const parts = FILES.map((file) => {
    const data = checkpoint[file] ?? file;
    return {
      url: 'https://example.com/' + data,
      sha256: createHash('sha256').update(data).digest('hex'),
      size: data.length,
    };
  });
  const get = vi.fn(async (url: string) => new Response(path.basename(url)));
  const voice = new Voice({ source: '', built: '', dir, parts, get }, 'vi');
  expect(english.ready).toBe(true);
  expect(voice.ready).toBe(false);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  get.mockResolvedValueOnce(new Response('wrong file'));
  await voice.install();
  expect(voice.status()).toMatchObject({
    state: 'none',
    problem: expect.stringMatching(/expected/),
  });
  expect(readdirSync(dir)).toEqual(['parakeet-110m-en-1']);
  await voice.install();
  expect(voice.status()).toMatchObject({ state: 'ready', problem: null });
  expect(english.ready).toBe(true);
  const folder = path.join(dir, 'zipformer-vi-1');
  expect(readFileSync(path.join(folder, 'decoder.onnx'), 'utf8')).toBe(
    checkpoint['decoder.int8.onnx'],
  );
  expect(existsSync(path.join(folder, 'decoder.int8.onnx'))).toBe(false);
  await voice.install();
  expect(get).toHaveBeenCalledTimes(parts.length + 1);
});

it('installs the any-language model under the names the helper expects, with no joiner', async () => {
  const names: Record<string, string> = {
    'base-encoder.int8.onnx': 'encoder.int8.onnx',
    'base-decoder.int8.onnx': 'decoder.int8.onnx',
    'base-tokens.txt': 'tokens.txt',
  };
  const parts = [
    ...Object.keys(names),
    'sherpa-onnx-c-api.dll',
    'onnxruntime.dll',
    'silero_vad.int8.onnx',
  ].map((name) => ({
    url: 'https://example.com/' + name,
    sha256: createHash('sha256').update(name).digest('hex'),
    size: name.length,
  }));
  const voice = new Voice(
    {
      source: '',
      built: '',
      dir,
      parts,
      get: async (url: string) => new Response(path.basename(new URL(url).pathname)),
    },
    'auto',
  );
  await voice.install();
  expect(voice.status()).toMatchObject({ state: 'ready', problem: null });
  const folder = path.join(dir, 'whisper-base-multi-1');
  for (const [from, to] of Object.entries(names))
    expect(readFileSync(path.join(folder, to), 'utf8')).toBe(from);
  expect(existsSync(path.join(folder, 'joiner.int8.onnx'))).toBe(false);
});

it('sends Vietnamese hints before opening the mic and keeps screen accents intact', async () => {
  const { program, heard } = setup();
  const voice = new Voice({ source: '', built: '', dir, launch: async () => program }, 'vi');
  const listening = voice.listen(heard);
  await tick();
  expect(String(program.stdin.read())).toMatch(/^names\tDỪNG\/.*\/ĐỪNG\/.*\nopen\t1\n$/);
  voice.expect(['Tìm kiếm'.normalize('NFD'), 'TÌM KIẾM', 'Bỏ', '7-Zip', 'A/B', 'x:y+z']);
  await tick();
  const line = String(program.stdin.read());
  expect(line).toContain('/TÌM KIẾM/BỎ\n');
  expect(line).not.toMatch(/7|A\/B|X Y|TÌM KIẾM\/TÌM KIẾM/);
  program.stdout.write('1\tlistening\n1\tspeaks\n1\ttimes\t432 42\n1\ttext\tđừng bấm nút gửi\n');
  await tick();
  expect(heard.done).toHaveBeenCalledWith('đừng bấm nút gửi', false, { words: 432, recognise: 42 });
  listening.cancel();
  voice.rest();
  const many = sayable(
    Array.from(
      { length: 500 },
      (_, i) => 'Lưu ' + String.fromCharCode(65 + (i % 26), 65 + Math.floor(i / 26)),
    ),
    'vi',
  );
  expect(many).toHaveLength(300);
  expect(many).toContain('DỪNG');
});

it('tells the program which names to expect, also one that starts later', async () => {
  const { program, voice, heard } = setup();
  voice.expect(['Grok', '7-Zip']);
  await voice.prepare();
  await tick();
  expect(String(program.stdin.read())).toBe('names\tGrok\n');
  voice.expect(['Grok']);
  voice.expect(['Paint', 'Grok']);
  voice.listen(heard);
  await tick();
  expect(String(program.stdin.read())).toBe('names\tPaint/Grok\nopen\t1\n');
});

it('leaves out names that would make the recognition forget all of them', () => {
  expect(
    sayable([
      'Save as…',
      'Notepad++',
      'Straße',
      '4K Tokkit',
      'a/b',
      'Save',
      'save',
      'Sign-in',
      'OK',
    ]),
  ).toEqual(['Save', 'Sign in']);
  expect(sayable(['a name of far too many words', 'x'.repeat(50)])).toEqual([]);
  const many = Array.from(
    { length: 900 },
    (_, i) => `N${'abcdefghij'[i % 10]}${'x'.repeat(i / 30)}`,
  );
  expect(sayable(many).length).toBeLessThanOrEqual(300);
});
