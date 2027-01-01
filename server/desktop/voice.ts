import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { promisify } from 'node:util';
import type { VoiceLanguage } from '../../shared/screenUse.js';
import { buildProgram } from './helper.js';

// Screen Use, voice: fetches what recognises speech on this computer once, when the owner asks for it, and keeps
// scripts/desktop-voice.cs ready, with the microphone closed until they press the shortcut. Nothing that is said leaves the computer.

const exec = promisify(execFile);
const MODELS = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const LIBRARY = 'sherpa-onnx-v2.0.4-win-x64-shared-MT-Release-no-tts-lib.tar.bz2';
/** Exactly these files: another one behind the same address is refused. scripts/desktop-voice.cs knows how version
 *  2.0.4 lays out its settings, so a newer library needs a change there too. */
const COMMON = [
  {
    url: `${MODELS}/v2.0.4/${LIBRARY}`,
    sha256: 'cb82aa455d4058ab68b64ba0db79f35aabc407c93b679608116555ea1b6a18ae',
    size: 8_477_986,
  },
  {
    url: `${MODELS}/asr-models/silero_vad.int8.onnx`,
    sha256: 'c36d490aff5ab924ca6c7aeec4d8f6bd3d22db6fa17611b9c5b17eae58ac3a20',
    size: 212_860,
  },
];
const WHISPER = 'https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main';
const MODELS_BY_LANGUAGE = {
  en: {
    folder: 'parakeet-110m-en-1',
    parts: [
      {
        url: `${MODELS}/asr-models/sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8.tar.bz2`,
        sha256: 'f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b',
        size: 108_035_095,
      },
    ],
  },
  vi: {
    folder: 'zipformer-vi-1',
    parts: [
      {
        url: `${MODELS}/asr-models/sherpa-onnx-zipformer-vi-int8-2025-04-20.tar.bz2`,
        sha256: '48d0fdc9b3515eb9b00c4dfec2883207ee5ebe5c95b1959e7afce87fc3391938',
        size: 60_181_038,
      },
    ],
  },
  // Whisper base hears the language itself and needs no hint (PB-117). Its files are fetched one by one,
  // each checked against the size and hash below, so a changed file at the same address is refused.
  auto: {
    folder: 'whisper-base-multi-1',
    parts: [
      {
        url: `${WHISPER}/base-encoder.int8.onnx`,
        sha256: '0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11',
        size: 29_120_534,
      },
      {
        url: `${WHISPER}/base-decoder.int8.onnx`,
        sha256: '9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d',
        size: 130_672_026,
      },
      {
        url: `${WHISPER}/base-tokens.txt`,
        sha256: 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126',
        size: 816_730,
      },
    ],
  },
};
// The Vietnamese archive names its training checkpoint. Keep its decoder at full precision.
const VI_FILES: Record<string, string> = {
  'encoder.int8.onnx': 'encoder-epoch-12-avg-8.int8.onnx',
  'decoder.onnx': 'decoder-epoch-12-avg-8.onnx',
  'joiner.int8.onnx': 'joiner-epoch-12-avg-8.int8.onnx',
};
export const FILES = [
  'sherpa-onnx-c-api.dll',
  'onnxruntime.dll',
  'encoder.int8.onnx',
  'decoder.int8.onnx',
  'joiner.int8.onnx',
  'tokens.txt',
  'silero_vad.int8.onnx',
];
const VI_INSTALLED = FILES.map((f) => (f === 'decoder.int8.onnx' ? 'decoder.onnx' : f));
const AUTO_FILES: Record<string, string> = {
  'encoder.int8.onnx': 'base-encoder.int8.onnx',
  'decoder.int8.onnx': 'base-decoder.int8.onnx',
  'tokens.txt': 'base-tokens.txt',
};
const AUTO_INSTALLED = FILES.filter(
  (f) => f in AUTO_FILES || !f.includes('.onnx') || f.includes('vad'),
);
/** The model that was fetched before this one. It is removed once the new one is there. */
const BEFORE = 'moonshine-tiny-en-1';
/** Loading the model takes seconds, and it needs about 250 MB. So long after the last use it goes. */
const REST_MS = 30 * 60_000;
/** The program itself cuts a sentence after 45 seconds. */
const LONGEST_MS = 70_000;

export interface VoiceProgram {
  stdin: Writable;
  stdout: Readable;
  kill(): unknown;
  on(event: 'exit' | 'error', done: () => void): unknown;
}
export interface Listening {
  /** Never mind the sentence that is being said. It goes on listening. */
  skip(): void;
  /** That was all: what is being said is written down, and then it ends. */
  finish(): void;
  /** It ends now. Nothing is said about it any more. */
  cancel(): void;
}
/** Milliseconds from the last word until its words were known, and how much of that was working them out. */
export interface VoiceTimes {
  words: number;
  recognise: number;
}
/** More would be found where nobody said them. */
const MOST_NAMES = 300;
// Zipformer's vocabulary is upper case. Keep accents, especially the difference between
// "dừng" (stop) and "đừng" (don't). These hints must work even before a window has been read.
const VI_HINTS =
  'DỪNG/DỪNG LẠI/ĐỪNG/KHÔNG/HỦY BỎ/THÔI DỪNG LẠI/DỪNG NGAY/CUỘN/CUỘN XUỐNG/CUỘN LÊN/CUỘN TRANG/CHỌN TẤT CẢ/SAO CHÉP/DÁN/HOÀN TÁC/LƯU TỆP/CHUYỂN CỬA SỔ/MỞ/MÁY TÍNH/BẤM/NHẤN/NÚT/PHÍM/THẺ/QUAY LẠI/TẢI LẠI/TRANG/ENTER/NOTEPAD/GOOGLE CHROME/CHROME/PROJECTBOT'.split(
    '/',
  );
const VI_LETTERS = /^[A-Z ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ]+$/u;

export interface Heard {
  /** The microphone is open. */
  begun(): void;
  /** Somebody begins a sentence. */
  speaks(): void;
  /** What was understood so far. `paused`: nothing is being said at the moment, but the sentence may go on. */
  part?(words: string, paused: boolean): void;
  /** A sentence is over; null when it had no words. `last`: it no longer listens. */
  done(words: string | null, last: boolean, times?: VoiceTimes): void;
  failed(why: string): void;
}

/** The names that can be looked for in what is said: one with a digit or another strange sign would make the library
 *  forget them all. */
export function sayable(names: string[], language: VoiceLanguage = 'en'): string[] {
  const found = new Map<string, string>();
  if (language === 'vi') for (const word of VI_HINTS) found.set(word, word);
  for (const name of names) {
    const one = name
      .replace(/’/g, "'")
      .replace(/[-_&.,:()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (one.length > 40 || one.split(' ').length > 4) continue;
    if (language === 'vi') {
      const word = one.normalize('NFC').toUpperCase();
      if (word.length >= 2 && VI_LETTERS.test(word) && !found.has(word)) found.set(word, word);
    } else if (one.length >= 3 && /^[a-z' ]+$/i.test(one) && !found.has(one.toLowerCase()))
      found.set(one.toLowerCase(), one);
    if (found.size === MOST_NAMES) break;
  }
  return [...found.values()];
}

export class Voice {
  private names: string;
  private fetching: { got: number } | null = null;
  private problem: string | null = null;
  private program: Promise<VoiceProgram> | null = null;
  private resting: ReturnType<typeof setTimeout> | null = null;
  /** The number of this time of listening, and who is told about it. */
  private time = 0;
  private told: ((what: string, words: string) => void) | null = null;
  private gone: ((which: Promise<VoiceProgram>) => void) | null = null;

  constructor(
    private readonly options: {
      /** scripts/desktop-voice.cs, where to build it, and where its model goes. */
      source: string;
      built: string;
      dir: string;
      launch?: () => Promise<VoiceProgram>;
      get?: (url: string) => Promise<Response>;
      parts?: typeof COMMON;
      rest?: number;
    },
    private readonly language: VoiceLanguage = 'en',
  ) {
    this.names = sayable([], language).join('/');
  }

  private get folder(): string {
    return path.join(this.options.dir, MODELS_BY_LANGUAGE[this.language].folder);
  }
  private get parts() {
    return this.options.parts ?? [...COMMON, ...MODELS_BY_LANGUAGE[this.language].parts];
  }
  private get files() {
    return this.language === 'vi'
      ? VI_INSTALLED
      : this.language === 'auto'
        ? AUTO_INSTALLED
        : FILES;
  }
  get ready(): boolean {
    return this.files.every((file) => existsSync(path.join(this.folder, file)));
  }
  /** The owner had voice before, with the model of an older version. */
  get outdated(): boolean {
    return this.language === 'en' && !this.ready && existsSync(path.join(this.options.dir, BEFORE));
  }
  status(): { state: 'none' | 'fetching' | 'ready'; percent: number; problem: string | null } {
    const all = this.parts.reduce((sum, p) => sum + p.size, 0);
    return {
      state: this.fetching ? 'fetching' : this.ready ? 'ready' : 'none',
      percent: this.fetching ? Math.min(99, Math.round((this.fetching.got / all) * 100)) : 0,
      problem: this.problem,
    };
  }

  /** Fetches and unpacks it. Half of it is never left behind as if it were whole. */
  async install(): Promise<void> {
    if (this.fetching || this.ready) return;
    const progress = (this.fetching = { got: 0 });
    this.problem = null;
    const work = path.join(this.options.dir, `.fetching-${this.language}-${process.pid}`);
    try {
      rmSync(work, { recursive: true, force: true });
      const out = path.join(work, 'out');
      const whole = path.join(work, 'whole');
      mkdirSync(out, { recursive: true });
      mkdirSync(whole);
      for (const part of this.parts) {
        const file = path.join(work, path.basename(part.url));
        writeFileSync(file, await this.fetch(part, progress));
        if (file.endsWith('.tar.bz2'))
          // Windows' own tar, by its full path: another one may be first in PATH.
          await exec(
            path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'),
            ['-xf', file, '-C', out],
            { windowsHide: true, timeout: 120_000 },
          );
        else renameSync(file, path.join(out, path.basename(file)));
      }
      const there = readdirSync(out, { recursive: true, encoding: 'utf8' });
      for (const name of this.files) {
        const source =
          this.language === 'vi'
            ? (VI_FILES[name] ?? name)
            : this.language === 'auto'
              ? (AUTO_FILES[name] ?? name)
              : name;
        const found = there.find((file) => path.basename(file) === source);
        if (!found) throw new Error(`${name} is missing in what was fetched`);
        copyFileSync(path.join(out, found), path.join(whole, name));
      }
      rmSync(this.folder, { recursive: true, force: true });
      renameSync(whole, this.folder);
      if (this.language === 'en')
        rmSync(path.join(this.options.dir, BEFORE), { recursive: true, force: true });
    } catch (e) {
      this.problem = `Voice could not be fetched: ${(e as Error).message}`;
      console.error('[screen use]', this.problem);
    } finally {
      this.fetching = null;
      rmSync(work, { recursive: true, force: true });
    }
  }
  private async fetch(part: (typeof COMMON)[number], progress: { got: number }): Promise<Buffer> {
    const res = await (this.options.get ?? fetch)(part.url);
    if (!res.ok || !res.body) throw new Error(`the download answered ${res.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      progress.got += chunk.length;
      if (size > part.size) break;
      chunks.push(chunk);
    }
    const all = Buffer.concat(chunks);
    if (size !== part.size || createHash('sha256').update(all).digest('hex') !== part.sha256)
      throw new Error('it is not the file that was expected');
    return all;
  }

  /** What is on the screen and may be named next, the nearest first. */
  expect(names: string[]): void {
    const next = sayable(names, this.language).join('/');
    if (next === this.names) return;
    this.names = next;
    void this.program?.then((p) => p.stdin.write(`names\t${next}\n`)).catch(() => undefined);
  }
  /** Has the program and its model loaded before the first sentence, which would wait for them. The microphone stays
   *  closed. */
  async prepare(): Promise<void> {
    if (!this.ready || this.program) return;
    const starting = this.start();
    await starting;
    if (this.program === starting && !this.told) this.restLater();
  }
  /** Ends the program: the icon is gone. */
  rest(): void {
    if (this.resting) clearTimeout(this.resting);
    this.resting = null;
    const { program } = this;
    this.program = null;
    void program?.then((p) => p.stdin.end()).catch(() => undefined);
  }
  private restLater(): void {
    if (this.resting) clearTimeout(this.resting);
    this.resting = setTimeout(() => this.rest(), this.options.rest ?? REST_MS);
    this.resting.unref();
  }
  private start(): Promise<VoiceProgram> {
    if (this.program) return this.program;
    const starting: Promise<VoiceProgram> = (this.options.launch ?? this.launch)().then(
      (program) => {
        const gone = () => {
          if (this.program === starting) this.program = null;
          this.gone?.(starting);
        };
        program.stdin.on('error', () => undefined);
        if (this.names) program.stdin.write(`names\t${this.names}\n`);
        // What it said last may still be on its way.
        program.on('exit', () => setTimeout(gone, 100));
        program.on('error', gone);
        createInterface({ input: program.stdout }).on('line', (line) => {
          const [time, what = '', words = ''] = line.split('\t');
          // What it says about an earlier time of listening comes too late.
          if (Number(time) === this.time) this.told?.(what, words);
        });
        return program;
      },
    );
    this.program = starting;
    starting.catch(() => {
      if (this.program === starting) this.program = null;
    });
    return starting;
  }

  /** Listens sentence after sentence, with the microphone open, until it is told to end. */
  listen(heard: Heard): Listening {
    const time = ++this.time;
    let program: VoiceProgram | null = null;
    let over = false;
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tell = (what: string) => program?.stdin.write(`${what}\n`);
    /** A sentence that gets no words is a program that hangs. */
    const wait = (on: boolean) => {
      if (timer) clearTimeout(timer);
      timer = on
        ? setTimeout(() => {
            this.program = null;
            program?.kill();
            end(() => heard.failed('It took too long to understand that.'));
          }, LONGEST_MS)
        : null;
      timer?.unref();
    };
    const end = (then: () => void) => {
      if (over) return;
      over = true;
      wait(false);
      if (this.time === time) {
        this.told = this.gone = null;
        tell('close');
        this.restLater();
      }
      then();
    };
    if (this.resting) clearTimeout(this.resting);
    this.resting = null;
    wait(true);
    const starting = this.start();
    this.gone = (which) => {
      if (which === starting) end(() => heard.failed('Voice ended before it understood that.'));
    };
    let times: VoiceTimes | undefined;
    this.told = (what, words) => {
      if (what === 'listening') {
        wait(finished);
        heard.begun();
      } else if (what === 'speaks') {
        wait(true);
        heard.speaks();
      } else if (what === 'part' || what === 'pause') heard.part?.(words, what === 'pause');
      else if (what === 'text' || what === 'none') {
        wait(false);
        const said = what === 'text' ? words : null;
        const took = times;
        times = undefined;
        if (finished) end(() => heard.done(said, true, took));
        else heard.done(said, false, took);
      } else if (what === 'times') {
        const [since, worked] = words.split(' ').map(Number);
        if (since! >= 0 && worked! >= 0) times = { words: since!, recognise: worked! };
      } else if (what === 'problem')
        end(() =>
          heard.failed(
            words === 'no-microphone'
              ? 'No microphone can be used. Look in Windows Settings, Privacy & security, Microphone.'
              : `Voice does not work here: ${words}`,
          ),
        );
    };
    void starting.then(
      (started) => {
        if (over) return;
        program = started;
        tell(`open\t${time}`);
        if (finished) tell('done');
      },
      (e: Error) => end(() => heard.failed(e.message)),
    );
    return {
      skip: () => {
        if (!over) tell('skip');
      },
      finish: () => {
        if (over || finished) return;
        finished = true;
        wait(true);
        tell('done');
      },
      cancel: () => end(() => undefined),
    };
  }
  private launch = async (): Promise<VoiceProgram> => {
    const file = await buildProgram(this.options.source, this.options.built, ['-codepage:65001']);
    const args =
      this.language === 'vi'
        ? [this.folder, '--vi']
        : this.language === 'auto'
          ? [this.folder, '--multi']
          : [this.folder];
    return spawn(file, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  };
}
