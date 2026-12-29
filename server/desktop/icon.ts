import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import {
  type Place,
  type ScreenTimes,
  type ScreenUse,
  type Shortcut,
  SHORTCUTS,
} from '../../shared/screenUse.js';
import type { BotAsk, BotRules, TeamThread } from '../../shared/team.js';
import type { AskAnswer } from '../agents/structured/channel.js';
import type { Db } from '../db.js';
import { getSetting, setSetting } from '../store.js';
import type { TeamService } from '../team/service.js';
import { targetsOf } from '../team/store.js';
import { buildProgram, canBuild } from './helper.js';
import type { ScreenLatency } from './latency.js';
import { SCREEN, type BotDesktops, type Firsts } from './service.js';
import { opensFirst, plainRequest, type Plain } from './plain.js';
import type { Listening, Voice, VoiceTimes } from './voice.js';

// Screen Use, the floating icon (docs/DESKTOP.md): starts scripts/desktop-icon.cs, tells it what to show, and does what
// the owner presses there. Nothing runs by the clock here either, except while a bot is at work.

const KEY = 'screen_use';
interface Saved {
  on: boolean;
  /** Null until the owner chose one: then the first that no other program has is taken. */
  shortcut: Shortcut | 'none' | null;
  place: Place | { x: number; y: number };
  bot: number | null;
  /** The first thing to say was shown. */
  tried: boolean;
  /** On the fastest model, in a thread of its own. */
  fast: boolean;
}
const FIRST: Saved = {
  on: false,
  shortcut: null,
  place: 'top',
  bot: null,
  tried: false,
  fast: true,
};
const LOOK_MS = 300;
/** So many ends within a minute, and it stays away until the owner turns it on again. */
const MAX_ENDS = 3;
const ANSWER_CHARS = 500;
const FRONT_MS = 1_500;
/** An app that is only now starting takes longer. The bot would have to wait for it just the same. */
const OPEN_MS = 3_000;
/** The microphone closes when nobody spoke for so long, no bot works and no question is open. */
const QUIET_MS = 60_000;
/** Said alone, these are for the bot at work and no message to it. */
const STOP = /^\W*(?:stop|stop it|stop that|cancel|cancel that|never mind)\W*$/i;
/** What a noise is taken for, or a sound that people make while they think. */
const NOISE = /^\W*(?:so|you|the|a|and|but|uh+|um+|hm+|mm+|oh|ah|huh|bye)?\W*$/i;
/** Said to somebody at work, these change nothing, and are not worth stopping it for. */
const NOD = /^\W*(?:ok|okay|yes|yeah|yep|good|great|nice|cool|thanks|thank you)\W*$/i;
/** One word over and over is what the model makes of a hum. */
const HUM = /^\W*([\p{L}\d]+)(?:\W+\1){3,}\W*$/iu;
/** The work can be seen, so there is nothing to read: only the word under the robot says it, for a moment. */
const DONE = /^\W*(?:it is |it['’]s |all )?done\W*$/i;
const DONE_MS = 2_000;
/** What a bot answers when it was not meant. It is not shown. */
const SILENT = /^[\s.…]*$/;
const AT_ROBOT =
  'They said or wrote this at the robot over their screen, and they are not in this chat. Do it yourself, now, on their screen with the desktop_ tools, and use the programs and the browser they have there, ProjectBot’s own pages too. Use desktop_steps for known actions. If you also need to open the app and know the exact control names, put open first in that call. Your own browser is only for when they ask for it. Your answer pops up over their work, so give one only when they need it: what they asked to know, or what went wrong. Then it is one short plain sentence, without how you found it, what you tried or what you think. It is a new request, also when they said the same words before: then do it once more. Always do the work first, with the tools, in this turn. When you have done it and it can be seen on the screen, answer only “Done”, and never say so without having done it. Ask only when you cannot go on without an answer. A word may have been heard wrongly: take what makes sense. When it is clearly not meant for you, such as talk with somebody else, do nothing and answer only “…”.';
const MEANWHILE =
  'You were at work on what they asked before when this came, and that was stopped for it. It adds to that work or changes it: go on from what the screen shows now, and do nothing twice.';
const STOPPED = 'Stopped.';
const NOT_DONE =
  'You answered “Done” to this just now, but you had done nothing on the screen for it. Do it now with the desktop_ tools. If it was so already, say that in one short sentence, and not “Done”.';
const MODS: Record<string, number> = { Alt: 1, Ctrl: 2, Shift: 4 };

export interface IconBot {
  id: number;
  name: string;
  project: string;
  rules: Pick<BotRules, 'desktop'>;
  thread: number;
}
const sameBot = (a: IconBot, b: IconBot | null) =>
  a.id === b?.id && a.thread === b.thread && a.rules.desktop === b.rules.desktop;

/** The app and window title can arrive well before a slow control tree. */
interface Reading {
  title(): string | null;
  full: Promise<string | null>;
}

interface Sentence {
  bot: IconBot;
  seen: Reading;
  early?: { app: string; opened: Promise<string | null> };
  ahead?: {
    request: string;
    did: Promise<string | null>;
    at: number;
    /** The window after the action, if they go on speaking. */
    after?: Promise<Reading | null>;
  };
}

interface IconRequest {
  bot: IconBot;
  text: string;
  heard: number;
  voice?: VoiceTimes;
  sentence?: Sentence;
}

export interface IconTeam {
  bots(): IconBot[];
  thread(id: number): { name: string; thread: TeamThread } | null;
  /** Turns Screen Use on for that bot. */
  turnOn(bot: number): void;
  /** `instead`: what it is doing now is stopped for this. */
  send(thread: number, text: string, context: string, instead: boolean): number;
  /** What the owner looks at now and what is in it, in words for the bot. */
  glance(
    thread: number,
    suggest?: (names: string[]) => void,
    title?: (text: string) => void,
  ): Promise<string | null>;
  /** Opens an app while the owner still speaks, and says what is in it. Null: there is no such app. */
  openEarly(thread: number, app: string): Promise<string | null>;
  /** Does what needs no bot, and says what that was. Null: nothing was done, and the bot gets it. */
  plainly(thread: number, request: Plain): Promise<string | null>;
  /** The names on the screen that may come up in what is said. */
  names(thread: number): Promise<string[]>;
  /** The thread for what is said at the robot: one of its own on the fastest model, or the bot's main one. */
  place(bot: number, fast: boolean): number;
  /** Builds what works in the apps. */
  prepare(): Promise<void>;
  stop(thread: number): void;
  /** The owner is speaking: what takes seconds to start can start now. */
  ready(thread: number): void;
  /** Answers what a bot waits for in its own chat. */
  answer(thread: number, ask: string, answer: AskAnswer): void;
  /** How the newest work since that message ended; null while it goes on. */
  outcome(thread: number, since: number): string | null;
  /** When the bot first looked at the screen and first did something there, since the last message. */
  first(thread: number): Firsts | undefined;
  /** When its CLI began with that message. */
  began(message: number): number | null;
  /** Whether the bot used anything but the desktop tools for it, such as the board or its own browser. */
  elsewhere(thread: number, since: number): boolean;
  allow(thread: number, id: string, yes: boolean): Promise<void>;
  front(): number | null;
}
export interface IconProgram {
  stdin: Writable;
  stdout: Readable;
  on(event: 'exit' | 'error', done: () => void): unknown;
}

/** The card shows plain words, and an answer comes with Markdown. */
export const plainWords = (text: string) =>
  text
    .replace(/```[^\n]*\n?/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)(.+?)\1/g, '$2')
    .replace(/^\s{0,3}(?:#{1,6}|>)\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Every question can be answered at the robot. What a yes is given to must be seen whole, so a long one cannot. */
const answerable = (ask: BotAsk) =>
  ask.kind === 'question'
    ? ask.questions.length > 0
    : !ask.files?.length && ask.detail.length <= 1_200;
const OPTIONS = 6;

const BY_HAND = 'This needs a press: a voice is not enough.';

const pack = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\r/g, '').replace(/\n/g, '\\n');
const unpack = (s: string) =>
  s.replace(/\\(.)/g, (_, c: string) => (c === 't' ? '\t' : c === 'n' ? '\n' : c));

export class ScreenIcon {
  private program: IconProgram | null = null;
  private starting = false;
  private closed = false;
  private taken = false;
  private problem: string | null = null;
  private ends: number[] = [];
  private again: ReturnType<typeof setTimeout> | null = null;
  private looking: ReturnType<typeof setInterval> | null = null;
  private told = new Map<string, string>();
  private asks: { thread: number; id: string } | null = null;
  /** What the owner wrote at the icon, until it is answered. */
  private follows: {
    thread: number;
    since: number;
    heard: number;
    sent: number;
    text: string;
    voice?: VoiceTimes;
    /** It was asked once more, as it had done nothing. */
    again?: true;
  } | null = null;
  private tries: Shortcut[] = [];
  /** The bot's own question, when it is one that can be answered here, and what was answered of it so far. */
  private question: { thread: number; ask: BotAsk; answers: Record<string, string> } | null = null;
  private listening: Listening | null = null;
  private hintVersion = 0;
  /** Work begun while somebody is speaking belongs to that sentence alone. */
  private sentence: Sentence | null = null;
  /** Until the request goes to the bot or finishes here. Stop or a newer request can retire it. */
  private pending: IconRequest | null = null;
  /** What was done without the bot since it last heard something. */
  private did: { bot: IconBot; action: string }[] = [];
  private quiet: ReturnType<typeof setTimeout> | null = null;
  /** A yes is being carried out: until then the bot has nothing to do, and has not answered either. */
  private answering = false;

  constructor(
    private readonly db: Db,
    private readonly options: {
      team: IconTeam;
      /** scripts/desktop-icon.cs and where to put the program. */
      source: string;
      dir: string;
      address: () => string | null;
      available?: boolean;
      launch?: () => Promise<IconProgram>;
      waits?: { look: number; again: number; quiet?: number };
      /** Only in development: keeps how long each part took. */
      times?: Pick<ScreenLatency, 'add'>;
      voice: Pick<
        Voice,
        'ready' | 'outdated' | 'rest' | 'status' | 'install' | 'prepare' | 'listen' | 'expect'
      >;
    },
  ) {}

  private get available(): boolean {
    return this.options.available ?? canBuild();
  }
  private saved(): Saved {
    return { ...FIRST, ...getSetting<Partial<Saved>>(this.db, KEY) };
  }
  private bot(): IconBot | null {
    const bots = this.options.team.bots();
    const { bot } = this.saved();
    const chosen =
      bots.find((b) => b.id === bot) ??
      bots.find((b) => b.rules.desktop === 'on') ??
      bots.find((b) => b.rules.desktop === 'ask') ??
      bots[0];
    if (!chosen) return null;
    const { on, fast } = this.saved();
    // Only where it is used: a bot that never works here gets no thread for it.
    const own = on && chosen.rules.desktop === 'on';
    return own ? { ...chosen, thread: this.options.team.place(chosen.id, fast) } : chosen;
  }

  status(): ScreenUse {
    const { on, shortcut, place, fast } = this.saved();
    return {
      available: this.available,
      on,
      shortcut: shortcut ?? SHORTCUTS[0],
      taken: on && this.taken,
      place: typeof place === 'string' ? place : null,
      fast,
      bot: this.bot()?.id ?? null,
      bots: this.options.team.bots().map((b) => ({
        id: b.id,
        name: b.name,
        project: b.project,
        apps: b.rules.desktop !== 'off',
      })),
      problem: this.problem,
      measures: !!this.options.times,
      voice: this.options.voice.status(),
    };
  }

  async configure({
    use,
    practice,
    listen,
    ...patch
  }: Partial<Pick<Saved, 'on' | 'shortcut' | 'bot' | 'fast'>> & {
    place?: Place;
    use?: true;
    practice?: true;
    /** As if its shortcut was pressed. */
    listen?: true;
  }) {
    setSetting(this.db, KEY, { ...this.saved(), ...patch });
    const bot = this.bot();
    if (use && bot) this.options.team.turnOn(bot.id);
    if (patch.on === false) this.end();
    if (patch.on) {
      this.ends = [];
      this.problem = null;
      // It is meant to be spoken to, so its voice comes with it.
      if (!this.options.voice.ready) this.fetchVoice();
      await this.start();
    }
    if (this.program) {
      if (patch.shortcut) this.askShortcut();
      if (patch.place) this.sendPlace();
      this.look();
      if (practice) this.practise();
      if (listen) {
        // The robot asks for the microphone then, as after a press on it. It must never be open without showing it.
        this.told.delete('talk');
        this.tell('talk');
      }
      // Its answer about the shortcut is a few milliseconds away.
      if (patch.on || patch.shortcut) await new Promise((r) => setTimeout(r, 400));
    }
    return this.status();
  }

  /** Fetches what voice needs. Its progress is in the status. */
  fetchVoice(): ScreenUse {
    void this.options.voice
      .install()
      .then(() => this.options.voice.prepare())
      .catch((e: Error) => console.error('[screen use]', e.message))
      .finally(() => this.look());
    return this.status();
  }

  // ---- the program ---------------------------------------------------------------------------

  async start(): Promise<void> {
    if (!this.available || this.program || this.starting || this.closed || !this.saved().on) return;
    this.starting = true;
    try {
      const program = await (this.options.launch ?? this.launch)();
      if (this.closed || !this.saved().on) return void program.stdin.end();
      this.program = program;
      this.told.clear();
      const ended = () => {
        if (this.program !== program) return;
        this.program = null;
        this.pending = null;
        this.stopLooking();
        this.deafen();
        this.ended();
      };
      program.on('exit', ended);
      program.on('error', ended);
      program.stdin.on('error', () => undefined);
      createInterface({ input: program.stdout }).on('line', (line) => {
        if (this.program === program) this.heard(line.split('\t').map(unpack));
      });
      this.sendPlace();
      this.askShortcut();
      this.look();
      // These take seconds to build or load. The icon is there already, so nobody waits for them.
      if (this.options.voice.outdated) this.fetchVoice();
      void this.options.voice
        .prepare()
        .then(() => this.options.team.prepare())
        // Its CLI takes seconds to start, and the first request would wait for it.
        .then(() => {
          const now = this.bot();
          if (now?.rules.desktop === 'on') this.options.team.ready(now.thread);
        })
        .catch((e: Error) => console.error('[screen use]', e.message));
    } catch (e) {
      this.problem = (e as Error).message;
      console.error('[screen use]', this.problem);
    } finally {
      this.starting = false;
    }
  }
  private launch = async (): Promise<IconProgram> => {
    const file = await buildProgram(this.options.source, this.options.dir, []);
    return spawn(file, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  };
  private ended(): void {
    if (this.closed || !this.saved().on) return;
    const now = Date.now();
    this.ends = [...this.ends.filter((at) => now - at < 60_000), now];
    if (this.ends.length >= MAX_ENDS) {
      this.problem =
        'The icon ended several times, so it stays away. Turn it off and on to try again.';
      return;
    }
    this.again = setTimeout(
      () => void this.start(),
      (this.options.waits?.again ?? 1_000) * this.ends.length,
    );
    this.again.unref();
  }
  private end(): void {
    if (this.again) clearTimeout(this.again);
    this.stopLooking();
    const { program } = this;
    this.program = null;
    this.follows = this.asks = this.question = null;
    this.pending = null;
    this.did = [];
    this.deafen();
    this.options.voice.rest();
    // It goes when nobody can write to it any more.
    program?.stdin.end();
  }
  close(): void {
    this.closed = true;
    this.end();
  }

  /** Says a thing only when it is different from what was said last. */
  private tell(what: string, ...parts: (string | number)[]): void {
    const line = [what, ...parts.map((p) => pack(String(p)))].join('\t');
    if (!this.program || this.told.get(what) === line) return;
    this.told.set(what, line);
    this.program.stdin.write(`${line}\n`);
  }
  private sendPlace(): void {
    const { place } = this.saved();
    if (typeof place === 'string') this.tell('place', place);
    else this.tell('place', 'own', place.x, place.y);
  }
  private askShortcut(): void {
    const { shortcut } = this.saved();
    this.tries = shortcut === null ? [...SHORTCUTS.slice(1)] : [];
    this.sendKey(shortcut ?? SHORTCUTS[0]);
  }
  private sendKey(shortcut: Shortcut | 'none'): void {
    this.told.delete('key');
    // Before it is asked: the answer can come at once.
    this.trying = shortcut;
    const keys = shortcut === 'none' ? [] : shortcut.split('+');
    const key = keys.pop();
    this.tell(
      'key',
      keys.reduce((sum, k) => sum + MODS[k]!, 0),
      key === undefined ? 0 : key === 'Space' ? 0x20 : key.charCodeAt(0),
    );
  }
  private trying: Shortcut | 'none' = 'none';

  // ---- what the owner does there -------------------------------------------------------------

  private heard([what, value = '', other = '']: string[]): void {
    const { team } = this.options;
    try {
      if (what === 'key') {
        const next = value === 'taken' ? this.tries.shift() : undefined;
        if (next) return this.sendKey(next);
        this.taken = value === 'taken';
        // The one that was found stays, also when the other program is not running next time.
        if (!this.taken && this.saved().shortcut === null)
          setSetting(this.db, KEY, { ...this.saved(), shortcut: this.trying });
        this.look();
      } else if (what === 'at') {
        const place = { x: Number(value), y: Number(other) };
        if (Number.isInteger(place.x) && Number.isInteger(place.y))
          setSetting(this.db, KEY, { ...this.saved(), place });
      } else if (what === 'off') void this.configure({ on: false });
      else if (what === 'write') {
        this.said(value);
      } else if (what === 'talk') this.listen();
      else if (what === 'talked') this.listening?.finish();
      else if (what === 'hush') {
        this.listening?.skip();
        this.sentence = null;
      } else if (what === 'pick') {
        const option = this.part()?.options[Number(other)];
        if (option && value === this.askKey()) this.said(option.label);
      } else if (what === 'stop') {
        const thread = team.front() ?? this.follows?.thread;
        this.pending = null;
        this.follows = null;
        // First the work. With nothing to stop, it is the listening that ends.
        if (thread !== undefined) team.stop(thread);
        else this.deafen();
      } else if (what === 'yes' || what === 'no') {
        const { asks, question } = this;
        if (question?.ask.kind === 'approval' && question.ask.id === value) {
          this.question = null;
          return team.answer(question.thread, value, { allow: what === 'yes' });
        }
        if (!asks || asks.id !== value) return;
        this.answering = true;
        void team
          .allow(asks.thread, asks.id, what === 'yes')
          .catch((e: Error) => this.say(e.message))
          .finally(() => {
            this.answering = false;
            this.look();
          });
      }
    } catch (e) {
      this.say((e as Error).message);
    }
    this.look();
  }
  /** A slow scan from an earlier sentence must never replace the names for a newer one. */
  private hintsFor(bot: IconBot): (names: string[]) => void {
    const version = ++this.hintVersion;
    return (names) => {
      if (version !== this.hintVersion || !this.listening || !sameBot(bot, this.bot())) return;
      const { team, voice } = this.options;
      voice.expect(['ProjectBot', ...team.bots().map((b) => b.name), ...names]);
    };
  }
  private whatIsSeen(thread: number, suggest?: (names: string[]) => void): Reading {
    let title: string | null = null;
    const full = this.options.team
      .glance(thread, suggest, (text) => {
        title = text;
      })
      .catch((e: Error) => {
        console.error('[screen use] what is in front:', e.message);
        return null;
      });
    return { title: () => title, full };
  }

  /** The part of the open question that is next: a bot can ask several things at once. */
  private part() {
    const { question } = this;
    return question?.ask.kind === 'question'
      ? question.ask.questions.find((q) => !(q.id in question.answers))
      : undefined;
  }
  private askKey(): string {
    const { question } = this;
    return question ? `${question.ask.id}#${Object.keys(question.answers).length}` : '';
  }

  /** What the owner wrote or said: the answer to the question that is open, or something new. */
  private said(words: string, sentence?: Sentence, voice?: VoiceTimes): void {
    const text = words.trim();
    if (!text) return;
    const { team } = this.options;
    const { question } = this;
    const asked = this.part();
    if (question && asked) {
      question.answers[asked.id] = text;
      if (this.part()) return;
      this.question = null;
      return team.answer(question.thread, question.ask.id, {
        allow: true,
        answers: question.answers,
      });
    }
    const bot = this.bot();
    if (!bot || (sentence && !sameBot(sentence.bot, bot))) return;
    const request = { bot, text, heard: Date.now(), voice, sentence };
    this.pending = request;
    const free = bot.rules.desktop === 'on' && !this.follows && team.front() === null;
    void this.handle(request, free).catch((e: Error) => {
      if (this.pending !== request) return;
      this.pending = null;
      this.say(e.message);
    });
  }
  private current(request: IconRequest): boolean {
    if (this.pending !== request) return false;
    if (this.program && sameBot(request.bot, this.bot())) return true;
    this.pending = null;
    return false;
  }
  private remember(bot: IconBot, action: string): void {
    this.did = [...this.did, { bot, action }].slice(-5);
  }
  private async handle(request: IconRequest, free: boolean): Promise<void> {
    const { bot, text, heard, voice, sentence } = request;
    const plain = free ? plainRequest(text) : null;
    const ahead = sentence?.ahead;
    const same = ahead && plain && ahead.request === JSON.stringify(plain) ? ahead : null;
    if (ahead && !same) {
      const did = await ahead.did;
      if (!this.current(request)) return;
      if (did) {
        this.remember(bot, did);
        // The previous reading predates the scroll or switch. Never open the same app again.
        const after = await ahead.after;
        if (this.current(request)) return this.give(request, after ?? this.whatIsSeen(bot.thread));
        return;
      }
    }
    const early = sentence?.early;
    if (!plain) {
      const opened = early ?? (free ? this.opened(bot.thread, text) : undefined);
      return this.give(request, sentence?.seen, opened?.opened);
    }
    this.say('');
    let did: string | null;
    if (same) did = await same.did;
    else if (plain.do === 'open' && early?.app === plain.app)
      did = (await early.opened) ? `opened ${plain.app}` : null;
    else did = await this.plainly(bot.thread, plain);
    if (!this.current(request)) return;
    if (!did) return this.give(request, sentence?.seen);
    this.pending = null;
    // Below nothing when it was done before the sentence was sure to be over.
    const took = (same?.at || Date.now()) - heard;
    console.log(`[screen use] did it at once after ${took} ms`);
    const all = (voice?.words ?? 0) + took;
    this.keepTimes({
      kind: 'plain',
      ...voice,
      ...(!same && { screen: took }),
      act: all,
      done: all,
    });
    this.remember(bot, did);
    this.showDone();
  }
  private plainly(thread: number, request: Plain): Promise<string | null> {
    return this.options.team.plainly(thread, request).catch((e: Error) => {
      console.error('[screen use] at once:', e.message);
      return null;
    });
  }
  /** What does no harm when the sentence goes on after all: another window in front, or another part of the page. */
  private atPause(sentence: Sentence, words: string): void {
    const plain = /[.!?]$/.test(words) ? plainRequest(words) : null;
    if (sentence.early || (plain?.do !== 'open' && plain?.do !== 'scroll')) return;
    const ahead = {
      request: JSON.stringify(plain),
      at: 0,
      did: this.plainly(sentence.bot.thread, plain),
    };
    void ahead.did.then(() => (ahead.at = Date.now()));
    sentence.ahead = ahead;
  }
  /** An app that is named first is opened while the rest is said. */
  private opened(thread: number, words: string): Sentence['early'] {
    const app = opensFirst(words);
    if (!app) return;
    const opened = this.options.team.openEarly(thread, app).catch((e: Error) => {
      console.error('[screen use] opening early:', e.message);
      return null;
    });
    return { app, opened };
  }
  private showDone(): void {
    this.tell('state', 'Done', 0, 0);
    this.waitForQuiet();
    setTimeout(() => this.look(), DONE_MS).unref();
  }
  private async give(
    request: IconRequest,
    seen?: Reading,
    early?: Promise<string | null>,
  ): Promise<void> {
    const { team } = this.options;
    const { bot, text, heard, voice } = request;
    // It had the time of the whole sentence. The message does not wait much longer for it.
    const wait = early ? OPEN_MS : FRONT_MS;
    // Never fall back to the window from before an early switch.
    let reading = early ? undefined : seen;
    const read = () => (reading ??= this.whatIsSeen(bot.thread)).full;
    const known = early
      ? early.then((opened) => opened ?? (this.current(request) ? read() : null))
      : read();
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<string | null>((resolve) => {
      timer = setTimeout(() => resolve(reading?.title() ?? null), wait).unref();
    });
    const front = await Promise.race([known, late]).finally(() => clearTimeout(timer));
    if (!this.current(request)) return;
    // Only what was asked here is stopped for it. Work from the chat goes on, and this waits for it.
    const instead = this.follows?.thread === bot.thread;
    this.say('');
    const actions = this.did.filter((item) => sameBot(item.bot, bot)).map((item) => item.action);
    const context = [
      bot.rules.desktop === 'off' ? null : AT_ROBOT,
      instead && MEANWHILE,
      actions.length > 0 &&
        `Since your last answer ProjectBot did this for them at once: ${actions.join('; ')}.`,
      front,
    ]
      .filter(Boolean)
      .join('\n');
    const since = team.send(bot.thread, text, context, instead);
    this.pending = null;
    this.did = [];
    this.follows = { thread: bot.thread, since, heard, sent: Date.now(), text, voice };
    this.look();
  }

  /** A sentence that was heard. Not every sound is one. */
  private spoken(words: string, sentence: Sentence | undefined, voice?: VoiceTimes): void {
    if (STOP.test(words)) return this.heard(['stop']);
    // A question may have come up while it was said.
    this.look();
    if (this.part()) return this.said(words);
    // A yes to an app or a command is given by hand. The card says so.
    if (this.asks || this.question) return;
    if (NOISE.test(words) || HUM.test(words) || (this.follows && NOD.test(words))) return;
    this.said(words, sentence, voice);
  }

  /** Opens the microphone. It stays open while the bot works, so that more can be said, until it is closed or nobody
   *  speaks for a while. */
  private listen(): void {
    if (this.listening) return;
    const { voice, team } = this.options;
    const bot = this.bot();
    if (!voice.ready || !bot) {
      this.deafen();
      return this.say(
        !bot
          ? 'Make a bot first.'
          : voice.status().state === 'fetching'
            ? 'Getting what understands your voice, once. Press again in a minute.'
            : 'Voice is not set up. See Settings, AI tools, Screen Use.',
      );
    }
    team.ready(this.question?.thread ?? bot.thread);
    void team
      .names(bot.thread)
      .then(this.hintsFor(bot))
      .catch((e: Error) => console.error('[screen use] names:', e.message));
    const pressed = Date.now();
    this.listening = voice.listen({
      begun: () => {
        this.keepTimes({ kind: 'microphone', open: Date.now() - pressed });
        this.told.delete('listens');
        this.tell('listens');
        this.waitForQuiet();
      },
      speaks: () => {
        this.tell('speaks', '1');
        const now = this.bot();
        this.sentence = now
          ? { bot: now, seen: this.whatIsSeen(now.thread, this.hintsFor(now)) }
          : null;
        if (now) team.ready(now.thread);
      },
      part: (words, paused) => {
        const { sentence } = this;
        const free = !this.follows && !this.question && !this.asks && team.front() === null;
        if (
          !sentence ||
          sentence.bot.rules.desktop !== 'on' ||
          !free ||
          !sameBot(sentence.bot, this.bot())
        )
          return;
        const { ahead, bot } = sentence;
        if (ahead) {
          // While they finish the sentence, read what the action in the pause left on screen.
          if (!ahead.after && ahead.request !== JSON.stringify(plainRequest(words)))
            ahead.after = ahead.did.then((did) =>
              did &&
              (sentence === this.sentence || sentence === this.pending?.sentence) &&
              sameBot(bot, this.bot())
                ? this.whatIsSeen(bot.thread, this.hintsFor(bot))
                : null,
            );
          return;
        }
        sentence.early ??= this.opened(bot.thread, words);
        if (paused) this.atPause(sentence, words);
      },
      done: (words, last, times) => {
        if (!this.listening) return;
        const sentence = this.sentence ?? undefined;
        this.sentence = null;
        this.tell('speaks', '');
        if (last) this.deafen();
        else this.waitForQuiet();
        try {
          if (words) this.spoken(words, sentence, times);
        } catch (e) {
          this.say((e as Error).message);
        }
        this.look();
      },
      failed: (why) => {
        this.deafen();
        this.say(why);
      },
    });
  }
  private waitForQuiet(): void {
    if (this.quiet) clearTimeout(this.quiet);
    this.quiet = null;
    if (!this.listening) return;
    this.quiet = setTimeout(() => {
      const busy = this.sentence || this.pending || this.follows || this.question || this.asks;
      if (busy || this.options.team.front() !== null) this.waitForQuiet();
      else this.deafen();
    }, this.options.waits?.quiet ?? QUIET_MS);
    this.quiet.unref();
  }
  /** Closes the microphone. */
  private deafen(): void {
    if (this.quiet) clearTimeout(this.quiet);
    this.quiet = null;
    this.listening?.cancel();
    this.listening = null;
    this.sentence = null;
    this.told.delete('heard');
    this.told.delete('speaks');
    this.tell('heard');
  }
  /** Something harmless to say first. No bot starts until the owner says it. */
  private practise(): void {
    const { shortcut } = this.saved();
    const how =
      this.taken || shortcut === null || shortcut === 'none'
        ? 'Click the robot'
        : `Press ${shortcut.split('+').join(' + ')}`;
    setSetting(this.db, KEY, { ...this.saved(), tried: true });
    this.say(`Try it. ${how} and say: “Open Calculator and work out 48 times 7.”`);
  }
  /** The words beside the robot. They go by themselves after a while. */
  private say(text: string): void {
    if (text) this.told.delete('say');
    // There is time to answer.
    this.waitForQuiet();
    this.tell('say', text.length > ANSWER_CHARS ? `${text.slice(0, ANSWER_CHARS).trim()} …` : text);
  }

  // ---- what it shows -------------------------------------------------------------------------

  /** Called when something may have changed, and now and then while a bot is at work. */
  look(): void {
    if (!this.program) return;
    const { team } = this.options;
    const bot = this.bot();
    if (this.pending && !sameBot(this.pending.bot, bot)) this.pending = null;
    const front = team.front();
    const shown = front ?? this.follows?.thread ?? null;
    const at = shown === null ? null : team.thread(shown);
    const home = this.options.address();
    const chat = shown ?? bot?.thread;
    this.tell('voice', this.options.voice.ready ? 1 : 0);
    this.tell(
      'bot',
      bot?.name ?? '',
      home ? `${home}/bots${chat === undefined ? '' : `?chat=${chat}`}` : '',
    );
    const desktop = at?.thread.desktop ?? null;
    const asked = desktop?.asked ?? null;
    const waits = !asked && this.follows && at?.thread.state === 'needs-you' ? at : null;
    const ask = waits?.thread.asks?.[0] ?? null;
    const here = !!ask && answerable(ask);
    this.question =
      ask && here && shown !== null
        ? {
            thread: shown,
            ask,
            answers: this.question?.ask.id === ask.id ? this.question.answers : {},
          }
        : null;
    const part = this.part();
    this.asks = asked && shown !== null ? { thread: shown, id: asked.id } : null;
    if (asked)
      this.tell(
        'ask',
        asked.id,
        asked.text,
        asked.kind === 'app'
          ? `${at!.name} can then read and use everything in ${asked.about}, until this task is done. Its AI tool sends what it reads to its provider. ${BY_HAND}`
          : `Look at the window first if you are not sure what it does. ${BY_HAND}`,
        asked.kind === 'app' ? 'Allow for this task' : 'Allow once',
      );
    else if (part)
      this.tell(
        'ask',
        this.askKey(),
        part.question,
        [
          ask!.questions.length > 1 &&
            `${ask!.questions.indexOf(part) + 1} of ${ask!.questions.length}.`,
          part.several && 'You can name more than one.',
          part.options.length > OPTIONS && 'There are more answers than these.',
          part.options.length > 0 && 'Press one, or say it in your own words.',
        ]
          .filter(Boolean)
          .join(' '),
        '',
        ...part.options.slice(0, OPTIONS).map((o) => o.label.slice(0, 60)),
      );
    else if (ask && here) this.tell('ask', ask.id, ask.title, `${ask.detail}\n${BY_HAND}`, 'Allow');
    else if (waits)
      this.tell('ask', 'chat', `${waits.name} has a question for you in its chat.`, '', '');
    else this.tell('ask', '', '', '', '');

    const works = at?.thread.state === 'working';
    this.tell(
      'state',
      works
        ? desktop?.app
          ? desktop.app === SCREEN
            ? 'On your screen'
            : `In ${desktop.app.slice(0, 22)}`
          : 'Working'
        : '',
      works ? 1 : 0,
      works || asked ? 1 : 0,
    );
    if (this.follows && !asked && !waits && !this.answering) {
      const outcome = team.outcome(this.follows.thread, this.follows.since);
      if (outcome !== null) {
        const { thread, heard, sent, text, voice, again, since: asked } = this.follows;
        const first = team.first(thread);
        // Sending looks again at once, so this one must be over by then.
        const times = this.follows;
        this.follows = null;
        if (
          DONE.test(outcome) &&
          first &&
          first.acted === null &&
          !again &&
          bot &&
          // A card it made or a page it used is work too, and must not be done twice.
          !team.elsewhere(thread, asked)
        ) {
          // It says so, and has touched nothing. A quick model does that now and then.
          const since = team.send(thread, text, `${AT_ROBOT}\n${NOT_DONE}`, false);
          this.follows = { thread, since, heard, sent, text, voice, again: true };
          console.log('[screen use] it had done nothing, and was asked again');
          return this.keepLooking();
        }
        this.logTimes(times, outcome);
        if (DONE.test(outcome)) {
          this.showDone();
          return this.stopLooking();
        }
        if (!SILENT.test(outcome)) this.say(plainWords(outcome));
      }
    }
    if (this.follows || front !== null) this.keepLooking();
    else {
      this.stopLooking();
      const { tried, shortcut } = this.saved();
      if (!tried && shortcut !== null && this.options.voice.ready && bot?.rules.desktop === 'on')
        this.practise();
    }
  }
  /** How long it took, for docs/DESKTOP.md and for finding what is slow. Never what was said. */
  private logTimes(
    { thread, heard, sent, since, voice }: NonNullable<ScreenIcon['follows']>,
    outcome: string,
  ): void {
    const first = this.options.team.first(thread);
    const after = (at?: number | null) => (at ? `${at - heard} ms` : 'never');
    console.log(
      `[screen use] looked after ${after(first?.looked)}, acted after ${after(first?.acted)}, done after ${after(Date.now())}`,
    );
    const began = this.options.team.began(since);
    if (!first || !began || outcome === STOPPED) return;
    const now = Date.now();
    const lead = voice?.words ?? 0;
    const answer = first.looked ? Math.max(0, first.looked - began) : undefined;
    this.keepTimes({
      kind: 'bot',
      ...voice,
      trips: first.calls + 1,
      prepare: sent - heard,
      start: Math.max(0, began - sent),
      answer,
      model: Math.max(0, now - began - first.screen - (answer ?? 0)),
      screen: first.screen,
      act: first.acted ? lead + first.acted - heard : undefined,
      done: lead + now - heard,
    });
  }
  private keepTimes(times: Omit<ScreenTimes, 'at'>): void {
    this.options.times?.add({ at: new Date().toISOString(), ...times });
  }
  private keepLooking(): void {
    this.looking ??= setInterval(() => this.look(), this.options.waits?.look ?? LOOK_MS);
    this.looking.unref();
  }
  private stopLooking(): void {
    if (this.looking) clearInterval(this.looking);
    this.looking = null;
  }
}

/** The name of the thread for what is said at the robot. The owner sees it among the bot's threads. */
const THREAD = 'Screen Use';
/** Seconds count here, and most steps are small. A tool that is not in this list uses the bot's own model. */
const FASTEST: Record<string, { model: string; reasoningEffort: string | null }> = {
  claude: { model: 'haiku', reasoningEffort: 'low' },
};

/** What the icon asks of the bots. */
export function iconTeam(team: TeamService, desktops: BotDesktops): IconTeam {
  const { store } = team;
  return {
    bots: () =>
      store.projectsWithAgents().flatMap((p) =>
        store.agents(p.projectId).map((a) => ({
          id: a.id,
          name: a.name,
          project: p.projectName,
          rules: team.rulesOfAgent(a.id),
          thread: store.mainThread(a.id).id,
        })),
      ),
    thread: (id) => {
      const thread = store.thread(id);
      const name = thread && store.agent(thread.agent_id)?.name;
      return thread && name ? { name, thread: team.threadView(thread) } : null;
    },
    turnOn: (id) => {
      const bot = store.agent(id);
      if (!bot || team.rulesOfAgent(id).desktop === 'on') return;
      const { name, title, instructions, targets, switchAtPercent } = team.view(bot);
      const rules = { ...team.rulesOfAgent(id), desktop: 'on' as const };
      team.updateAgent(id, { name, title, instructions, targets, switchAtPercent, rules });
    },
    send: (thread, text, context, instead) => {
      desktops.begins(thread);
      const { id } = team.sendAsOwner(thread, text, [], context || null);
      // It may have ended just now, or only be starting: then this is next anyway.
      if (instead) void team.now(id).catch(() => undefined);
      return id;
    },
    glance: (thread, suggest, title) => desktops.glance(thread, suggest, title),
    openEarly: (thread, app) => desktops.openEarly(thread, app),
    plainly: (thread, request) => desktops.plainly(thread, request),
    names: (thread) => desktops.names(thread),
    place: (id, fast) => {
      const main = store.mainThread(id).id;
      if (!fast) return main;
      const agent = store.agent(id)!;
      const { providerId, accountId } = targetsOf(agent)[0];
      const target = FASTEST[providerId];
      if (!target) return main;
      const own = store.threads(id).find((t) => t.title === THREAD && !t.is_main && !t.archived_at);
      if (own) return own.id;
      const made = team.createThread(id, THREAD);
      team.chooseModel(made.id, { providerId, accountId, ...target });
      return made.id;
    },
    prepare: () => desktops.prepare(),
    stop: (thread) => void team.stopTurn(thread).catch(() => undefined),
    ready: (thread) => void team.getReady(thread).catch(() => undefined),
    answer: (thread, ask, answer) => void team.answerAsk(thread, ask, answer),
    outcome: (thread, since) => {
      if (store.inFlight(thread) || store.queue(thread).length) return null;
      const m = store
        .history(thread, null, 5)
        .filter((x) => x.id >= since && x.to_thread === thread)
        .sort((a, b) => b.id - a.id)[0];
      if (!m) return 'That message is gone.';
      if (m.status === 'completed') return m.answer?.trim() || 'Done.';
      if (m.status === 'failed') return `It did not work: ${m.reason ?? 'no reason was given'}`;
      return STOPPED;
    },
    began: (message) => Date.parse(store.message(message)?.started_at ?? '') || null,
    first: (thread) => desktops.first(thread),
    elsewhere: (thread, since) =>
      store
        .history(thread, null, 20)
        .filter((m) => m.id >= since && m.to_thread === thread)
        .some((m) =>
          store.steps.of(m.id).some(({ label }) => !/^ToolSearch\b|\bdesktop_/.test(label)),
        ),
    allow: (thread, id, yes) => desktops.allow(thread, id, yes),
    front: () => desktops.front(),
  };
}
