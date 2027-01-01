import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScreenTimes, VoiceLanguage } from '../../shared/screenUse.js';
import type { TeamThread } from '../../shared/team.js';
import { openDb } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { TeamError } from '../team/service.js';
import { neverUsed } from './apps.js';
import { type IconBot, type IconTeam, plainWords, ScreenIcon } from './icon.js';
import { registerScreenUseRoutes } from './routes.js';
import type { DirectDriveResult } from '../realtime/service.js';
import { UnconfirmedAction, type Firsts, type PlainOutcome } from './service.js';
import type { Heard } from './voice.js';

/** The program, as lines. */
class Fake extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  lines: string[] = [];
  ended = false;
  constructor(private readonly taken: (keys: string) => boolean) {
    super();
    this.stdin.on('data', (d) => {
      for (const line of String(d).split('\n').filter(Boolean)) {
        this.lines.push(line);
        if (line === 'talk') this.say('talk');
        if (line.startsWith('key\t')) this.say('key', this.taken(line) ? 'taken' : 'ok');
      }
    });
    this.stdin.on('end', () => (this.ended = true));
  }
  say(...parts: string[]) {
    this.stdout.write(`${parts.join('\t')}\n`);
  }
  last(what: string) {
    return this.lines.filter((l) => l.startsWith(`${what}\t`)).at(-1);
  }
}

let db: ReturnType<typeof openDb>;
beforeEach(() => (db = openDb(':memory:')));
afterEach(() => {
  for (const icon of icons.splice(0)) icon.close();
  db.close();
});
const icons: ScreenIcon[] = [];
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function setup(taken: (keys: string) => boolean = () => false, quiet = 60_000) {
  const programs: Fake[] = [];
  const thread = { state: 'idle', desktop: null } as unknown as TeamThread;
  const now = {
    front: null as number | null,
    outcome: null as string | null,
    seen: 'In front: Notes',
    opened: null as string | null,
    plain: null as PlainOutcome | null,
    elsewhere: false,
    first: undefined as Firsts | undefined,
    rule: 'ask' as 'ask' | 'on',
  };
  const team = {
    bots: (): IconBot[] => [
      { id: 1, name: 'Atlas', project: 'Shop', rules: { desktop: 'off' as const }, thread: 10 },
      { id: 2, name: 'Fern', project: 'Shop', rules: { desktop: now.rule }, thread: 20 },
    ],
    thread: () => ({ name: 'Fern', thread }),
    send: vi.fn((..._: [number, string, string, boolean]) => 5),
    ready: vi.fn(),
    turnOn: vi.fn(),
    glance: vi.fn(
      async (
        _: number,
        suggest?: (names: string[]) => void,
        title?: (text: string) => void,
        _signal?: AbortSignal,
      ): Promise<string | null> => {
        title?.(now.seen);
        suggest?.(['Notes', 'Save']);
        return now.seen;
      },
    ),
    openEarly: vi.fn(async (..._: [number, string, (info: string) => void]) => now.opened),
    names: vi.fn(async (_: number) => ['Notes']),
    plainly: vi.fn(async (..._: [number, unknown]) => now.plain),
    drive: undefined as IconTeam['drive'],
    place: () => 20,
    prepare: async () => undefined,
    answer: vi.fn(),
    stop: vi.fn(),
    outcome: () => now.outcome,
    first: () => now.first,
    began: () => Date.now(),
    elsewhere: () => now.elsewhere,
    allow: vi.fn(async () => undefined),
    front: () => now.front,
  } satisfies IconTeam;
  function microphone() {
    const mic = {
      names: [] as string[],
      heard: null as Heard | null,
      skip: vi.fn(),
      finish: vi.fn(),
      cancel: vi.fn(),
      ready: true,
      outdated: false,
      rest: vi.fn(),
      status: () => ({
        state: mic.ready ? ('ready' as const) : ('none' as const),
        percent: 0,
        problem: null,
      }),
      install: vi.fn(async () => {}),
      prepare: vi.fn(async () => {}),
      expect: (names: string[]) => {
        mic.names = names;
      },
      listen: (heard: Heard) => {
        mic.heard = heard;
        return mic;
      },
    };
    return mic;
  }
  const voices = { en: microphone(), vi: microphone(), auto: microphone() };
  const times = { add: vi.fn((_: ScreenTimes) => undefined) };
  const icon = new ScreenIcon(db, {
    times,
    voices,
    team,
    source: '',
    dir: '',
    address: () => 'http://127.0.0.1:5480',
    available: true,
    launch: async () => {
      programs.push(new Fake(taken));
      return programs.at(-1)!;
    },
    waits: { look: 10, again: 1, quiet },
  });
  icons.push(icon);
  return { icon, programs, thread, now, team, mic: voices.en, voices, times };
}
const asked = { id: 'q1', kind: 'app' as const, text: 'May it use Notes?', about: 'Notes' };

it('is off until it is turned on, and ends when it is turned off', async () => {
  const { icon, programs } = setup();
  await icon.start();
  expect(programs).toEqual([]);
  expect((await icon.configure({ on: true })).on).toBe(true);
  expect(programs).toHaveLength(1);
  // The first bot that may use apps, when none was chosen.
  expect(programs[0]!.last('bot')).toBe('bot\tFern\thttp://127.0.0.1:5480/bots?chat=20');
  await icon.configure({ on: false });
  await tick();
  expect(programs[0]!.ended).toBe(true);
});

it('starts in one press for a chosen bot, and listens at once', async () => {
  const { icon, team, mic, programs } = setup();
  const now = await icon.configure({ bot: 1, on: true, use: true, listen: true });
  expect(now).toMatchObject({ on: true, bot: 1 });
  expect(team.turnOn).toHaveBeenCalledWith(1);
  // The robot is told first, and asks for the microphone itself: so it shows that it is open.
  expect(programs[0]!.lines).toContain('talk');
  await vi.waitFor(() => expect(mic.heard).not.toBeNull());
  // Another press goes on listening, with the same robot.
  await icon.configure({ bot: 2, on: true, use: true, listen: true });
  expect(programs).toHaveLength(1);
  expect(mic.cancel).not.toHaveBeenCalled();
});

it('remembers the language while off and loads only the chosen model on startup', async () => {
  const { icon, voices, programs, now } = setup();
  expect(icon.status().language).toBe('en');
  now.rule = 'on';
  await icon.configure({ language: 'vi' });
  expect(voices.vi.install).not.toHaveBeenCalled();
  expect(voices.vi.prepare).not.toHaveBeenCalled();
  expect(programs).toEqual([]);
  expect(setup().icon.status().language).toBe('vi');
  await icon.configure({ on: true });
  expect(voices.en.prepare).not.toHaveBeenCalled();
  expect(voices.vi.prepare).toHaveBeenCalledOnce();
  expect(programs[0]!.last('say')).toContain('Mở máy tính');
  await icon.configure({ fast: false });
  expect(icon.status().language).toBe('vi');
});

it('ignores a late download after switching back or closing the robot', async () => {
  const { icon, voices } = setup();
  voices.vi.ready = false;
  let finish!: () => void;
  voices.vi.install.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await icon.configure({ on: true });
  await icon.configure({ language: 'vi' });
  expect(voices.vi.install).toHaveBeenCalledOnce();
  await icon.configure({ language: 'en' });
  finish();
  await tick();
  expect(voices.vi.prepare).not.toHaveBeenCalled();
  expect(icon.status()).toMatchObject({ language: 'en', voice: { state: 'ready' } });
  await icon.configure({ language: 'vi' });
  icon.close();
  finish();
  await tick();
  expect(voices.vi.prepare).not.toHaveBeenCalled();
});

it('takes the first shortcut nobody has, and says when a chosen one is taken', async () => {
  const { icon, programs } = setup((line) => line.endsWith(`\t${0x20}`));
  const first = await icon.configure({ on: true });
  expect(first).toMatchObject({ shortcut: 'Ctrl+Alt+S', taken: false });
  expect(await icon.configure({ shortcut: 'Ctrl+Alt+Space' })).toMatchObject({
    shortcut: 'Ctrl+Alt+Space',
    taken: true,
  });
  expect(programs[0]!.last('key')).toBe(`key\t3\t${0x20}`);
});

it('sends what is written, shows the answer, and rests again', async () => {
  const { icon, programs, team, thread, now } = setup();
  await icon.configure({ on: true });
  const [program] = programs;
  program!.say('write', 'Add\\nit up');
  await tick();
  expect(team.send).toHaveBeenCalledWith(
    20,
    'Add\nit up',
    expect.stringMatching(/In front: Notes$/),
    false,
  );
  thread.state = 'working';
  await tick();
  expect(program!.last('state')).toBe('state\tWorking\t1\t1');
  const said = program!.lines.length;
  await tick(60);
  // Nothing is said twice.
  expect(program!.lines).toHaveLength(said);
  thread.state = 'idle';
  now.outcome = 'It is 336.\tReally.';
  await tick();
  expect(program!.last('say')).toBe('say\tIt is 336.\\tReally.');
  expect((icon as unknown as { looking: unknown }).looking).toBeNull();
});

describe('listening', () => {
  const open = async (quiet?: number, language: VoiceLanguage = 'en') => {
    const all = setup(undefined, quiet);
    all.now.rule = 'on';
    await all.icon.configure({ on: true, language });
    all.mic = all.voices[language];
    const program = all.programs[0]!;
    const say = async (words: string) => {
      all.mic.heard!.speaks();
      await tick();
      all.mic.heard!.done(words, false);
      await tick();
    };
    program.say('talk');
    await tick();
    all.mic.heard!.begun();
    await tick();
    const sent = () => all.team.send.mock.calls.map((c) => c.slice(1));
    return { ...all, program, say, sent };
  };

  it('closes the mic on a language change and rejects late words from the previous mic', async () => {
    const { icon, program, voices, mic, team, sent } = await open();
    mic.heard!.speaks();
    await icon.configure({ language: 'vi' });
    expect(mic.cancel).toHaveBeenCalledOnce();
    expect(mic.rest).toHaveBeenCalledOnce();
    expect(program.lines).toContain('heard');
    expect(voices.vi.heard).toBeNull();
    program.say('talk');
    await tick();
    const current = voices.vi.heard!;
    current.begun();
    current.speaks();
    await icon.configure({ language: 'vi' });
    mic.heard!.done('Click Save.', true);
    mic.heard!.failed('Late error');
    expect(voices.vi.cancel).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
    expect(team.plainly).not.toHaveBeenCalled();
    current.done('nhấn nút lưu', false);
    await tick();
    expect(team.plainly).toHaveBeenCalledExactlyOnceWith(20, { do: 'press', name: 'lưu' });
    expect(sent()[0]![0]).toBe('nhấn nút lưu');
  });

  it('passes on Any language transcripts in their original scripts and ignores actual noise', async () => {
    const { team, say, sent, thread } = await open(undefined, 'auto');
    thread.state = 'working';
    const requests = [
      'この画面を説明してください。',
      'افتح الإعدادات',
      'Посмотри на экран.',
      '打开设置。',
      'เขียนข้อความนี้',
      'यह क्या है?',
      '不要 stop。',
      '🚫 stop',
      '把 yes 翻译成中文。',
    ];
    for (const words of requests) await say(words);
    for (const noise of ['…', 'Hmm.', '♪', 'ừ', '啊 啊 啊 啊', 'Good.', 'Cảm ơn!'])
      await say(noise);
    expect(sent().map(([words]) => words)).toEqual(requests);
    expect(team.stop).not.toHaveBeenCalled();
    expect(team.plainly).not.toHaveBeenCalled();
  });

  it('only stops Any language work for a whole stop phrase', async () => {
    const { team, mic, say, sent, thread } = await open(undefined, 'auto');
    thread.state = 'working';
    await say('Đừng dừng lại.');
    await say('请把「stop」写下来');
    expect(team.stop).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(2);
    await say('DỪNG LẠI!'.normalize('NFD'));
    expect(team.stop).toHaveBeenCalledExactlyOnceWith(20);
    expect(mic.cancel).not.toHaveBeenCalled();
    await say('Stop.');
    expect(mic.cancel).toHaveBeenCalledOnce();
  });

  it('waits for the whole multilingual request before opening an app', async () => {
    const { mic, team, sent } = await open(undefined, 'auto');
    mic.heard!.speaks();
    mic.heard!.part!('Open Paint.', true);
    mic.heard!.done('Open Paint, じゃない。', false);
    await tick();
    expect(team.openEarly).not.toHaveBeenCalled();
    expect(team.plainly).not.toHaveBeenCalled();
    expect(sent()[0]![0]).toBe('Open Paint, じゃない。');
  });

  it('skips unused Whisper hints while keeping the window and both sets of local shortcuts', async () => {
    const { mic, team, now, sent, say } = await open(undefined, 'auto');
    now.plain = 'scrolled in Notes';
    mic.heard!.speaks();
    mic.heard!.part!('Kéo xuống.', true);
    mic.heard!.part!('Scroll down.', true);
    mic.heard!.part!('Open Paint and', true);
    expect(team.openEarly).not.toHaveBeenCalled();
    expect(team.plainly).not.toHaveBeenCalled();
    mic.heard!.done('Kéo xuống.'.normalize('NFD'), false);
    await tick();
    expect(team.plainly).toHaveBeenCalledExactlyOnceWith(20, { do: 'scroll', direction: 'down' });
    await say('Scroll up.');
    expect(team.plainly).toHaveBeenLastCalledWith(20, { do: 'scroll', direction: 'up' });
    await say('Đừng bấm nút gửi.');
    expect(team.plainly).toHaveBeenCalledTimes(2);
    expect(team.names).not.toHaveBeenCalled();
    expect(team.glance).toHaveBeenCalledTimes(3);
    expect(team.glance.mock.calls.every(([, hint]) => hint === undefined)).toBe(true);
    expect(mic.names).toEqual([]);
    expect(sent()).toEqual([['Đừng bấm nút gửi.', expect.stringContaining(now.seen), false]]);
  });

  it('only takes a complete Vietnamese command, with its accents, at the end of speech', async () => {
    const { mic, team, now, sent, times } = await open(undefined, 'vi');
    now.plain = 'scrolled down in Notes';
    mic.heard!.speaks();
    for (const part of ['Open Notes and', 'Scroll down.', 'kéo xuống', 'bấm nút lưu'])
      mic.heard!.part!(part, true);
    expect(team.openEarly).not.toHaveBeenCalled();
    expect(team.plainly).not.toHaveBeenCalled();
    mic.heard!.done('Kéo xuống'.normalize('NFD'), false, { words: 450, recognise: 45 });
    await tick();
    expect(team.plainly).toHaveBeenCalledExactlyOnceWith(20, { do: 'scroll', direction: 'down' });
    expect(sent()).toEqual([]);
    expect(times.add).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'plain', words: 450, recognise: 45 }),
    );
    expect(JSON.stringify(times.add.mock.calls)).not.toContain('xuống');
    mic.heard!.speaks();
    mic.heard!.done('đừng bấm nút gửi', false);
    await tick();
    expect(team.plainly).toHaveBeenCalledOnce();
    expect(sent()[0]![0]).toBe('đừng bấm nút gửi');
  });

  it('distinguishes dừng from đừng and ignores Vietnamese noise and acknowledgements while working', async () => {
    const { mic, team, say, sent, thread } = await open(undefined, 'vi');
    for (const sound of ['ừ', 'ừm', 'ờ', '…', 'à à à à']) await say(sound);
    expect(sent()).toEqual([]);
    thread.state = 'working';
    await say('đừng dừng lại');
    expect(sent()[0]![0]).toBe('đừng dừng lại');
    for (const nod of ['Vâng', 'cảm ơn', 'Được rồi.']) await say(nod);
    expect(sent()).toHaveLength(1);
    expect(team.stop).not.toHaveBeenCalled();
    await say('DỪNG!'.normalize('NFD'));
    expect(team.stop).toHaveBeenCalledExactlyOnceWith(20);
    expect(mic.cancel).not.toHaveBeenCalled();
    await say('dừng lại');
    expect(mic.cancel).toHaveBeenCalledOnce();
    expect(team.plainly).not.toHaveBeenCalled();
  });

  it('does not take a Vietnamese answer for permission to use an app', async () => {
    const { team, thread, now, say, sent } = await open(undefined, 'vi');
    now.front = 20;
    thread.desktop = { app: null, doing: null, asked, allowed: [] };
    await say('vâng');
    await say('bấm nút cho phép');
    expect(team.allow).not.toHaveBeenCalled();
    expect(team.plainly).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it('stays open after a sentence, and has the next one done instead', async () => {
    const { program, say, sent, team, thread, mic } = await open();
    expect(team.ready).toHaveBeenCalledWith(20);
    expect(program.lines).toContain('listens');
    thread.state = 'working';
    await say('Open Calculator.');
    // It shows that it hears somebody, never what.
    expect(program.lines).toContain('speaks\t1');
    expect(program.last('speaks')).toBe('speaks\t');
    const shown = program.lines.filter((line) => !line.includes('Try it.'));
    expect(shown.join('\n')).not.toContain('Calculator');
    await say('No, open Paint.');
    expect(sent()).toEqual([
      [
        'Open Calculator.',
        expect.stringMatching(/robot over their screen[^]*In front: Notes$/),
        false,
      ],
      ['No, open Paint.', expect.stringMatching(/You were at work[^]*In front: Notes$/), true],
    ]);
    expect(mic.cancel).not.toHaveBeenCalled();
    program.say('talked');
    await tick();
    expect(mic.finish).toHaveBeenCalled();
    mic.heard!.done(null, true);
    await tick();
    expect(program.lines.at(-1)).toBe('heard');
  });

  it('does a plain request itself, and tells the bot with the next one', async () => {
    const { say, sent, team, now, program } = await open();
    now.plain = 'opened Notes';
    await say('Open Notes.');
    expect(team.plainly).toHaveBeenCalledWith(20, { do: 'open', app: 'notes' });
    expect(program.last('state')).toBe('state\tDone\t0\t0');
    expect(sent()).toEqual([]);
    await say('Write down what I need for the trip.');
    expect(sent()[0]![1]).toMatch(/ProjectBot did this for them at once: opened Notes\./);
    // It was not as plain as it sounded.
    now.outcome = 'Done';
    await tick();
    now.plain = now.outcome = null;
    await say('Click the thing.');
    expect(sent()[1]![0]).toBe('Click the thing.');
  });

  it('reports an uncertain plain press without retrying it or showing Done', async () => {
    const { say, sent, team, now, program } = await open();
    now.plain = {
      did: 'pressed “Save” in Notes, which has not said whether it worked',
      say: 'Pressed “Save” in Notes, which has not said whether it worked.',
    };
    await say('Click Save.');
    expect(team.plainly).toHaveBeenCalledWith(20, { do: 'press', name: 'save' });
    expect(sent()).toEqual([]);
    expect(program.last('state')).not.toBe('state\tDone\t0\t0');
    expect(program.last('say')).toBe(
      'say\tPressed “Save” in Notes, which has not said whether it worked.',
    );
    now.plain = null;
    await say('Did that save?');
    expect(sent()[0]![1]).toMatch(
      /ProjectBot did this for them at once: pressed “Save” in Notes, which has not said whether it worked\./,
    );
  });

  it('uses direct Fast Control when enabled, hands off when requested, and stops on Stop', async () => {
    const { say, sent, team, program } = await open();
    const drive = vi.fn(async (): Promise<DirectDriveResult | null> => ({
      kind: 'done',
      summary: 'Done',
      acted: true,
      steps: ['1. press Save -> ok'],
    }));
    team.drive = drive;
    await say('Click Save and close the dialog.');
    expect(drive).toHaveBeenCalledOnce();
    expect(sent()).toEqual([]);
    expect(program.last('state')).toBe('state\tDone\t0\t0');

    // Handoff before any action falls through straight to the bot CLI.
    drive.mockResolvedValueOnce({ kind: 'handoff', acted: false, steps: [] });
    await say('Fix the failing test in server/app.ts.');
    expect(sent()).toHaveLength(1);
    expect(sent()[0]![0]).toBe('Fix the failing test in server/app.ts.');
    expect(sent()[0]![1]).toMatch(/1\. press Save -> ok/);

    // Stop aborts an in-flight direct Fast Control run without closing the mic.
    let capturedSignal: AbortSignal | undefined;
    drive.mockImplementationOnce(
      (_t, _g, opts) =>
        new Promise((resolve) => {
          capturedSignal = opts.signal;
          opts.signal.addEventListener('abort', () =>
            resolve({ kind: 'stopped', acted: false, steps: [] }),
          );
        }),
    );
    const { say: say2, team: team2, program: program2 } = await open();
    team2.drive = drive;
    void say2('Open Settings and change theme.');
    await tick(80);
    expect(capturedSignal?.aborted).toBe(false);
    program2.say('stop');
    await tick();
    expect(capturedSignal?.aborted).toBe(true);
    // Stopping a direct request must not interrupt an unrelated CLI on that thread.
    expect(team2.stop).not.toHaveBeenCalled();
  });

  it('continues only the unfinished work after confirmed steps, without replaying on Done', async () => {
    const { say, sent, team, now, icon, program } = await open();
    team.drive = vi.fn(async (): Promise<DirectDriveResult> => ({
      kind: 'handoff',
      acted: true,
      steps: [
        '1. press Save -> ok',
        '2. press Next -> ok',
        '3. press Attach -> ok',
        '4. press Close -> ok',
      ],
      after: 'App: Files\n- [3] button "Choose"',
      summary: 'needs a file dialog',
    }));
    await say('Save it and attach the file.');
    expect(sent()).toHaveLength(1);
    expect(sent()[0]![0]).toMatch(/^Continue .*Save it and attach the file\./);
    expect(sent()[0]![1]).toMatch(/do not repeat/i);
    expect(sent()[0]![1]).toMatch(/press Save/);
    expect(sent()[0]![1]).toMatch(/press Close/);
    expect(sent()[0]![1]).toContain('button "Choose"');
    expect(sent()[0]![1]).not.toMatch(/In front: Notes|once more|new request/);
    now.first = { looked: null, acted: null, calls: 0, screen: 0 };
    now.outcome = 'Done';
    icon.look();
    expect(sent()).toHaveLength(1);
    expect(program.last('say')).toContain('Check the screen');
    expect(program.last('state')).not.toContain('Done');
  });

  it('never gives an earlier window to a continuation that has no current reading', async () => {
    const { say, sent, team } = await open();
    team.drive = async () => ({ kind: 'handoff', acted: true, steps: ['1. press Save -> ok'] });
    await say('Save it and check the status.');
    expect(sent()[0]![1]).toContain('desktop_read');
    expect(sent()[0]![1]).not.toContain('In front: Notes');
  });

  it.each(['off', 'exit', 'bot', 'permission', 'close'])(
    'cancels a direct request when the robot loses its bot (%s)',
    async (change) => {
      const { program, team, icon, now, say, sent } = await open();
      let finish!: (result: DirectDriveResult) => void;
      let signal!: AbortSignal;
      team.drive = (_, __, options) => {
        signal = options.signal;
        return new Promise((resolve) => (finish = resolve));
      };
      await say('Read me the total.');
      expect(signal.aborted).toBe(false);
      if (change === 'off') await icon.configure({ on: false });
      if (change === 'exit') program.emit('exit');
      if (change === 'bot') await icon.configure({ bot: 1 });
      if (change === 'close') icon.close();
      if (change === 'permission') {
        now.rule = 'ask';
        icon.look();
      }
      expect(signal.aborted).toBe(true);
      finish({ kind: 'handoff', acted: false, steps: [] });
      await tick();
      expect(sent()).toEqual([]);
      expect(team.stop).not.toHaveBeenCalled();
    },
  );

  it('keeps a nod or a partial sentence from acting during direct work, then replaces it once', async () => {
    const { team, now, mic, say, sent, program } = await open();
    const runs: { signal: AbortSignal; finish: (result: DirectDriveResult) => void }[] = [];
    team.drive = (_, __, { signal }) => new Promise((finish) => runs.push({ signal, finish }));
    await say('Find the first price.');
    await say('Thank you.');
    expect(runs).toHaveLength(1);
    expect(runs[0]!.signal.aborted).toBe(false);
    mic.heard!.speaks();
    mic.heard!.part!('Scroll down.', true);
    await tick();
    expect(team.plainly).not.toHaveBeenCalled();
    expect(team.glance).toHaveBeenCalledOnce();
    now.seen = 'The second page';
    mic.heard!.done('Find the second price instead.', false);
    await tick();
    expect(runs).toHaveLength(2);
    expect(runs[0]!.signal.aborted).toBe(true);
    expect(runs[1]!.signal.aborted).toBe(false);
    expect(team.glance).toHaveBeenCalledTimes(2);
    runs[0]!.finish({ kind: 'handoff', acted: false, steps: [] });
    await tick();
    expect(sent()).toEqual([]);
    expect(program.last('state')).toContain('Working');
    runs[1]!.finish({ kind: 'done', summary: 'Five dollars.', acted: false, steps: [] });
    await tick();
    expect(program.last('say')).toContain('Five dollars.');
    expect(team.stop).not.toHaveBeenCalled();
  });

  it('keeps what was confirmed and the earlier goal when a direct task is changed mid-way', async () => {
    const { team, say, sent } = await open();
    const calls: Parameters<NonNullable<IconTeam['drive']>>[] = [];
    team.drive = (_, _goal, options) => {
      calls.push([_, _goal, options]);
      return new Promise((resolve) => {
        options.signal.addEventListener('abort', () =>
          resolve({ kind: 'stopped', acted: true, steps: [] }),
        );
      });
    };
    await say('Find the first price.');
    expect(calls[0]![2].before).toBeUndefined();
    calls[0]![2].confirmed!(['1. press Save -> ok']);
    await say('No, make it blue instead.');
    expect(calls[1]![2].signal.aborted).toBe(false);
    expect(calls[1]![2].before).toEqual({
      goal: 'Find the first price.',
      steps: ['1. press Save -> ok'],
    });
    expect(calls[0]![2].signal.aborted).toBe(true);
    expect(sent()).toEqual([]);
  });

  it('does not carry a direct task past Stop', async () => {
    const { team, say, program } = await open();
    const starts: Parameters<NonNullable<IconTeam['drive']>>[] = [];
    team.drive = (_t, goal, options) => {
      starts.push([_t, goal, options]);
      return new Promise((resolve) => {
        options.signal.addEventListener('abort', () =>
          resolve({ kind: 'stopped', acted: true, steps: [] }),
        );
      });
    };
    await say('Tidy the folder.');
    starts[0]![2].confirmed!(['1. press Rename -> ok']);
    program.say('stop');
    await tick();
    expect(starts[0]![2].signal.aborted).toBe(true);
    await say('Open the menu.');
    expect(starts).toHaveLength(2);
    expect(starts[1]![2].before).toBeUndefined();
  });

  it('hands a finished correction to the bot with the earlier goal, confirmed steps and a fresh window', async () => {
    const { team, mic, say, sent, now } = await open();
    let run = 0;
    team.drive = (_t, _goal, options) => {
      run++;
      if (run === 1) {
        options.confirmed!(['1. press Save -> ok']);
        return new Promise((resolve) => {
          options.signal.addEventListener('abort', () =>
            resolve({ kind: 'stopped', acted: true, steps: [] }),
          );
        });
      }
      return Promise.resolve(null);
    };
    await say('Fill in the form.');
    expect(team.glance).toHaveBeenCalledOnce();
    now.seen = 'In front: New window';
    mic.heard!.speaks();
    await tick();
    mic.heard!.done('No, make it blue instead.', false);
    await tick();
    expect(run).toBe(2);
    expect(team.glance).toHaveBeenCalledTimes(2);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]![0]).toBe('No, make it blue instead.');
    expect(sent()[0]![1]).toContain('Fill in the form.');
    expect(sent()[0]![1]).toContain('press Save');
    expect(sent()[0]![1]).toContain('In front: New window');
    expect(sent()[0]![1]).not.toContain('In front: Notes');
  });

  it('keeps a lost reply out of both automatic fallback paths', async () => {
    const { program, team, say, sent } = await open();
    const drive = vi.fn(async (): Promise<DirectDriveResult> => {
      throw new Error('model disconnected');
    });
    team.drive = drive;
    team.plainly.mockRejectedValueOnce(
      new UnconfirmedAction('Windows did not confirm the action.'),
    );
    await say('Click Save.');
    expect(drive).not.toHaveBeenCalled();
    expect(program.last('say')).toContain('Windows did not confirm');
    await say('Save it then close Notes.');
    expect(drive).toHaveBeenCalledOnce();
    expect(program.last('say')).toContain('Check the screen');
    expect(program.last('state')).not.toContain('Done');
    expect(sent()).toEqual([]);
  });

  it.each([
    ['Open Notes and', 'Open Notes and write hello.'],
    ['Open Notes and', 'Open Notes.'],
    ['Open Notes.', 'Open Notes and write hello.'],
    ['Scroll down.', 'Scroll down and read the article.'],
  ])('does not replay an unconfirmed “%s” when the owner says “%s”', async (part, words) => {
    const { team, mic, sent, program, times } = await open();
    const lost = new UnconfirmedAction('Windows did not confirm the action.');
    const drive = vi.fn(async () => null);
    team.drive = drive;
    team.openEarly.mockRejectedValueOnce(lost);
    team.plainly.mockRejectedValueOnce(lost);
    mic.heard!.speaks();
    mic.heard!.part!(part, true);
    await tick();
    mic.heard!.done(words, false);
    await tick();
    expect(team.openEarly.mock.calls.length + team.plainly.mock.calls.length).toBe(1);
    expect(drive).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
    expect(program.last('say')).toContain(lost.message);
    expect(program.last('state')).not.toContain('Done');
    expect(times.add.mock.calls.map(([sample]) => sample.kind)).toEqual(['microphone']);
  });

  it('does not send a launch on the control scan deadline while Windows has yet to reply', async () => {
    const { team, mic, sent, program } = await open();
    const launch = Promise.withResolvers<string>();
    team.openEarly.mockReturnValueOnce(launch.promise);
    const drive = vi.fn(async () => null);
    team.drive = drive;
    vi.useFakeTimers();
    try {
      mic.heard!.speaks();
      mic.heard!.part!('Open Notes and', false);
      mic.heard!.done('Open Notes and write hello.', false);
      await vi.advanceTimersByTimeAsync(3_001);
      expect(drive).not.toHaveBeenCalled();
      expect(sent()).toEqual([]);
      launch.reject(new UnconfirmedAction('Windows did not confirm the action.'));
      await vi.advanceTimersByTimeAsync(1);
      expect(program.last('say')).toContain('Windows did not confirm');
      expect(drive).not.toHaveBeenCalled();
      expect(sent()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([200, 3_500])(
    'can use a confirmed app after %i ms without waiting for slow controls',
    async (ms) => {
      const { team, mic, sent } = await open();
      const details = Promise.withResolvers<string>();
      const shown = 'ProjectBot has opened Notes for them already.';
      team.openEarly.mockImplementationOnce((_, __, ready) => {
        setTimeout(() => ready(shown), ms);
        return details.promise;
      });
      vi.useFakeTimers();
      try {
        mic.heard!.speaks();
        mic.heard!.done('Open Notes and write hello.', false);
        await vi.advanceTimersByTimeAsync(Math.max(3_000, ms) - 1);
        expect(sent()).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(sent()).toHaveLength(1);
        expect(sent()[0]![1]).toContain(shown);
        details.resolve('Late controls');
        await vi.advanceTimersByTimeAsync(1);
        expect(sent()).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('uses Fast control for a plain miss and for a sentence continued after an early action', async () => {
    const { team, now, mic, say, sent, program } = await open();
    const drive = vi.fn(async (): Promise<DirectDriveResult> => ({
      kind: 'failed',
      acted: false,
      steps: [],
      summary: 'No matching control.',
    }));
    team.drive = drive;
    await say('Click Currency.');
    expect(drive).toHaveBeenCalledOnce();
    expect(program.last('say')).toContain('No matching control.');
    now.plain = 'scrolled down in Notes';
    mic.heard!.speaks();
    mic.heard!.part!('Scroll down.', true);
    await tick();
    now.seen = 'The bottom of Notes';
    mic.heard!.done('Scroll down and find the meeting.', false);
    await tick();
    expect(drive).toHaveBeenLastCalledWith(
      20,
      'Scroll down and find the meeting.',
      expect.objectContaining({
        initial: 'The bottom of Notes',
        recent: ['scrolled down in Notes'],
      }),
    );
    expect(team.plainly).toHaveBeenCalledTimes(2);
    expect(sent()).toHaveLength(0);
  });

  it('only waits for the speech scan once on handoff', async () => {
    const { team, mic, sent } = await open();
    team.drive = async () => ({ kind: 'handoff', acted: false, steps: [] });
    team.glance.mockImplementationOnce((_, __, title) => {
      title?.('In front: Notes');
      return new Promise(() => {});
    });
    mic.heard!.speaks();
    mic.heard!.done('Check the board.', false);
    await vi.waitFor(() => expect(sent()).toHaveLength(1), { timeout: 2500 });
    expect(team.glance).toHaveBeenCalledOnce();
    expect(sent()[0]![1]).toContain('In front: Notes');
  });

  it('does not take Done for an answer when nothing was done', async () => {
    const { say, sent, now, program, team, icon } = await open();
    now.first = { looked: null, acted: null, calls: 0, screen: 0 };
    // As in the app: a message sent is a change, and the icon looks at once.
    team.send.mockImplementation(() => {
      icon.look();
      return 5;
    });
    await say('Draw a line in the picture.');
    now.outcome = 'Done';
    await vi.waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toEqual([
      'Draw a line in the picture.',
      expect.stringMatching(/had done nothing/),
      false,
    ]);
    // Once is enough.
    await vi.waitFor(() => expect(program.last('state')).toBe('state\tDone\t0\t0'));
    expect(sent()).toHaveLength(2);
  });

  it('shows an answer quoting Done in another language without repeating the request', async () => {
    const { say, sent, now, program } = await open(undefined, 'auto');
    now.first = { looked: Date.now(), acted: null, calls: 1, screen: 10 };
    await say('ボタンには何と書いてありますか？');
    now.outcome = '「Done」と書いてあります。';
    await vi.waitFor(() => expect(program.last('say')).toContain(now.outcome));
    expect(sent()).toHaveLength(1);
  });

  it('accepts Done after a successful switch without asking the bot twice', async () => {
    const { say, sent, now, program } = await open();
    await say('Bring the trip plan to the front.');
    now.first = { looked: Date.now(), acted: Date.now(), calls: 1, screen: 12 };
    now.outcome = 'Done';
    await vi.waitFor(() => expect(program.last('state')).toBe('state\tDone\t0\t0'));
    expect(sent()).toHaveLength(1);
  });

  it('takes Done for an answer when the work was not on the screen', async () => {
    const { say, sent, now, program } = await open();
    now.first = { looked: null, acted: null, calls: 0, screen: 0 };
    now.elsewhere = true;
    await say('Make a card for the trip.');
    now.outcome = 'Done';
    await vi.waitFor(() => expect(program.last('state')).toBe('state\tDone\t0\t0'));
    expect(sent()).toHaveLength(1);
  });

  it('tells the voice what is on the screen, so that names are understood', async () => {
    const { mic, team } = await open();
    expect(mic.names).toContain('Notes');
    expect(team.glance).not.toHaveBeenCalled();
    mic.heard!.speaks();
    await vi.waitFor(() =>
      expect(mic.names).toEqual(expect.arrayContaining(['ProjectBot', 'Save'])),
    );
    expect(team.names).toHaveBeenCalledOnce();
    expect(team.glance).toHaveBeenCalledOnce();
  });

  it('ignores speech hints from an older sentence and skips them for typing', async () => {
    const { mic, team, program } = await open();
    let old!: (names: string[]) => void;
    team.glance.mockImplementationOnce(async (_, suggest) => {
      old = suggest!;
      return null;
    });
    mic.heard!.speaks();
    mic.heard!.done(null, false);
    mic.heard!.speaks();
    old(['Stale']);
    expect(mic.names).toContain('Save');
    expect(mic.names).not.toContain('Stale');
    mic.heard!.done(null, true);
    program.say('write', 'What is this?');
    await tick();
    expect(team.glance).toHaveBeenLastCalledWith(
      20,
      undefined,
      expect.any(Function),
      expect.any(AbortSignal),
    );
    expect(team.names).toHaveBeenCalledOnce();
  });

  it('keeps how long each part took, and no word of what was said', async () => {
    const { mic, now, times, say, sent } = await open();
    expect(times.add).toHaveBeenCalledWith(expect.objectContaining({ kind: 'microphone' }));
    now.plain = 'opened Notes';
    mic.heard!.done('Open Notes.', false, { words: 500, recognise: 90 });
    await tick();
    const plain = times.add.mock.calls.at(-1)![0];
    expect(plain).toMatchObject({ kind: 'plain', words: 500, recognise: 90 });
    expect(plain.act).toBeGreaterThanOrEqual(500);
    now.plain = null;
    now.first = { looked: Date.now() + 40, acted: Date.now() + 60, calls: 2, screen: 5 };
    // The times of the sentence before are not this one's.
    await say('Write down the secret word.');
    expect(sent()).toHaveLength(1);
    now.outcome = 'Done';
    await vi.waitFor(() => expect(times.add.mock.calls.at(-1)![0]).toMatchObject({ kind: 'bot' }));
    const bot = times.add.mock.calls.at(-1)![0];
    expect(bot).toMatchObject({ trips: 3, screen: 5 });
    expect(bot.words).toBeUndefined();
    expect(JSON.stringify(times.add.mock.calls)).not.toMatch(/secret|Notes/);
  });

  it('keeps direct timings apart from the CLI, including one-shot answers and a handoff', async () => {
    const { mic, now, times, team, say, sent } = await open();
    let ms = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => ms);
    try {
      let attempt = 0;
      team.drive = async (_, __, { modelTime }) => {
        attempt++;
        ms += 25;
        modelTime?.(125);
        ms += 125;
        if (attempt === 3) return { kind: 'handoff', steps: [], acted: false };
        now.first = { looked: ms, acted: ms + 5, screen: 30, calls: 4 };
        ms += 30;
        if (attempt === 2) {
          modelTime?.(160);
          ms += 160;
        }
        return { kind: 'done', acted: true, steps: ['press Private'], summary: 'Done' };
      };
      mic.heard!.done('Handle my private request.', false, { words: 480, recognise: 100 });
      await tick();
      expect(times.add.mock.calls.at(-1)![0]).toMatchObject({
        kind: 'fast',
        words: 480,
        recognise: 100,
        prepare: 25,
        trips: 1,
        answer: 125,
        screen: 30,
        act: 635,
        done: 660,
      });
      expect(times.add.mock.calls.at(-1)![0].model).toBeUndefined();
      await say('Now do the second thing.');
      expect(times.add.mock.calls.at(-1)![0]).toMatchObject({
        kind: 'fast',
        trips: 2,
        answer: 125,
        model: 160,
        screen: 30,
        act: 155,
        done: 340,
      });
      await say('Read my private board.');
      expect(sent()).toHaveLength(1);
      expect(times.add).toHaveBeenCalledTimes(3);
      now.first = { looked: ms, acted: null, screen: 0, calls: 0 };
      now.outcome = 'One card.';
      await tick();
      const rows = times.add.mock.calls.map(([sample]) => sample);
      expect(rows.map(({ kind }) => kind)).toEqual(['microphone', 'fast', 'fast', 'bot']);
      expect(rows[3]).toMatchObject({ handoff: 150, prepare: 0, done: 150 });
      expect(JSON.stringify(rows)).not.toMatch(/private|notes|card/i);
    } finally {
      clock.mockRestore();
    }
  });

  it('opens an app while the sentence goes on, once, and says so to the bot', async () => {
    const { sent, team, now, mic } = await open();
    now.opened = 'ProjectBot has opened Notes for them already.';
    mic.heard!.speaks();
    mic.heard!.part!('Open Notes and', false);
    mic.heard!.part!('Open Notes and write', false);
    expect(team.openEarly.mock.calls).toEqual([[20, 'notes', expect.any(Function)]]);
    expect(sent()).toEqual([]);
    mic.heard!.done('Open Notes and write hello.', false);
    await tick();
    expect(team.openEarly).toHaveBeenCalledTimes(1);
    expect(sent()[0]![1]).toMatch(/has opened Notes for them already/);
  });

  it('does what is plain and harmless in the pause, once, and tells the bot when they go on', async () => {
    const { sent, team, now, mic, times } = await open();
    now.plain = 'scrolled down in Notes';
    mic.heard!.speaks();
    // Not in the middle of a word, not half a sentence, and never a press or a key.
    mic.heard!.part!('Scroll down.', false);
    mic.heard!.part!('Scroll down', true);
    mic.heard!.part!('Click send.', true);
    mic.heard!.part!('Paste it.', true);
    expect(team.plainly).not.toHaveBeenCalled();
    mic.heard!.part!('Scroll down.', true);
    mic.heard!.part!('Scroll down.', true);
    await tick();
    mic.heard!.done('Scroll down.', false, { words: 500, recognise: 90 });
    await tick();
    expect(team.plainly.mock.calls).toEqual([[20, { do: 'scroll', direction: 'down' }]]);
    expect(times.add.mock.calls.at(-1)![0].act).toBeLessThan(500);
    expect(sent()).toEqual([]);

    mic.heard!.speaks();
    mic.heard!.part!('Scroll down.', true);
    now.seen = 'In front: comments below the article';
    mic.heard!.done('Scroll down and like the first comment.', false);
    await tick();
    expect(team.plainly).toHaveBeenCalledTimes(2);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]![1]).toMatch(/scrolled down in Notes/);
    expect(sent()[0]![1]).toContain('comments below the article');
  });

  it('uses the window opened in the pause once and keeps the timing of the whole sentence', async () => {
    const { sent, team, now, mic, times } = await open();
    now.plain = 'opened Notes';
    now.seen = 'In front: Mail';
    mic.heard!.speaks();
    mic.heard!.part!('Open Notes.', true);
    now.seen = 'In front: Notes, blank document';
    mic.heard!.part!('Open Notes and', false);
    mic.heard!.part!('Open Notes and write', false);
    await tick();
    expect(team.glance).toHaveBeenLastCalledWith(
      20,
      expect.any(Function),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    const reads = team.glance.mock.calls.length;
    mic.heard!.done('Open Notes and write hello.', true, { words: 450, recognise: 80 });
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(team.plainly).toHaveBeenCalledOnce();
    expect(team.openEarly).not.toHaveBeenCalled();
    expect(team.glance).toHaveBeenCalledTimes(reads);
    expect(sent()[0]![1]).toMatch(/opened Notes[^]*blank document/);
    expect(sent()[0]![1]).not.toContain('In front: Mail');
    now.first = { looked: Date.now(), acted: Date.now(), calls: 1, screen: 2 };
    now.outcome = 'Done';
    await vi.waitFor(() =>
      expect(times.add.mock.calls.at(-1)![0]).toMatchObject({
        kind: 'bot',
        words: 450,
        recognise: 80,
      }),
    );
  });

  it('does not reopen the app if the final words are shorter than the partial sentence', async () => {
    const { team, now, mic, sent } = await open();
    now.opened = 'ProjectBot has opened Notes for them already.';
    mic.heard!.speaks();
    mic.heard!.part!('Open Notes and', false);
    mic.heard!.done('Open Notes.', false);
    await tick();
    expect(team.openEarly).toHaveBeenCalledOnce();
    expect(team.plainly).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it.each(['stop', 'off', 'bot', 'permission', 'newer'])(
    'drops a late voice request after a change (%s)',
    async (change) => {
      const { program, team, icon, mic, sent, now } = await open();
      let answer!: (text: string) => void;
      team.glance.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      mic.heard!.speaks();
      mic.heard!.done('What is this?', false);
      if (change === 'stop') program.say('stop');
      if (change === 'off') await icon.configure({ on: false });
      if (change === 'bot') await icon.configure({ bot: 1 });
      if (change === 'permission') now.rule = 'ask';
      if (change === 'newer') program.say('write', 'Show the weather instead.');
      await tick();
      answer('In front: old window');
      await tick();
      expect(sent().map(([text]) => text)).toEqual(
        change === 'newer' ? ['Show the weather instead.'] : [],
      );
    },
  );

  it('uses the title after a switch when the controls take too long and sends only once', async () => {
    const { team, now, mic, sent } = await open();
    now.seen = 'In front: Mail';
    now.plain = 'opened Notes';
    mic.heard!.speaks();
    let finish!: (text: string) => void;
    team.glance.mockImplementationOnce((_, __, title) => {
      title?.('In front: Notes, shopping list');
      return new Promise((resolve) => (finish = resolve));
    });
    mic.heard!.part!('Open Notes.', true);
    mic.heard!.done('Open Notes and find the price.', false);
    await vi.waitFor(() => expect(sent()).toHaveLength(1), { timeout: 5000 });
    expect(sent()[0]![1]).toContain('In front: Notes, shopping list');
    expect(team.glance.mock.calls.at(-1)![3]?.aborted).toBe(true);
    expect(team.glance.mock.calls[0]![3]?.aborted).toBe(false);
    expect(sent()[0]![1]).not.toContain('In front: Mail');
    finish('Late control [8]');
    await tick();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]![1]).not.toContain('Late control');
  });

  it('does not hand a stopped early action to the bot when it finishes late', async () => {
    const { program, team, mic, sent } = await open();
    let finish!: (value: string | null) => void;
    team.plainly.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    mic.heard!.speaks();
    mic.heard!.part!('Scroll down.', true);
    mic.heard!.done('Scroll down and read the article.', false);
    program.say('stop');
    await tick();
    finish(null);
    await tick();
    expect(sent()).toEqual([]);
  });

  it('takes no noise for a message, and no nod while the bot works', async () => {
    const { say, sent, thread } = await open();
    for (const sound of ['So', 'Hmm.', '…', 'Star Star Star Star Star', 'You']) await say(sound);
    expect(sent()).toEqual([]);
    // It may be the answer to what the bot has just said.
    await say('Yes.');
    expect(sent()).toHaveLength(1);
    thread.state = 'working';
    await say('Okay, great.');
    await say('Thank you.');
    expect(sent()).toHaveLength(2);
  });

  it('stops the work first and the listening after it, by word and by hand', async () => {
    const { program, say, sent, team, mic, thread, now } = await open();
    thread.state = 'working';
    await say('Open Paint.');
    await say('Stop.');
    expect(team.stop).toHaveBeenCalledWith(20);
    expect(mic.cancel).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
    now.front = 77;
    program.say('stop');
    await tick();
    expect(team.stop).toHaveBeenLastCalledWith(77);
    expect(mic.cancel).not.toHaveBeenCalled();
    now.front = null;
    program.say('stop');
    await tick();
    expect(mic.cancel).toHaveBeenCalled();
    expect(program.lines).toContain('heard');
  });

  it('means by “this” what was in front when that sentence began', async () => {
    const { program, now, mic, sent } = await open();
    now.seen = 'In front: Mail';
    mic.heard!.speaks();
    await tick();
    now.seen = 'In front: Paint';
    mic.heard!.done('What is this?', false);
    await tick();
    program.say('write', 'And this?');
    await tick();
    expect(sent().map((c) => String(c[1]).split('\n').at(-1))).toEqual([
      'In front: Mail',
      'In front: Paint',
    ]);
  });

  it('closes when nobody speaks for a while, but not while a bot works', async () => {
    const { mic, thread, say, now } = await open(150);
    thread.state = 'working';
    await say('Open Paint.');
    await tick(300);
    expect(mic.cancel).not.toHaveBeenCalled();
    now.outcome = 'Paint is open.';
    thread.state = 'idle';
    await tick(80);
    expect(mic.cancel).not.toHaveBeenCalled();
    await tick(400);
    expect(mic.cancel).toHaveBeenCalled();
  });

  it('takes no word for a yes that is given by hand', async () => {
    const { program, thread, now, say, sent, team } = await open();
    now.front = 20;
    thread.desktop = { app: null, doing: null, asked, allowed: [] };
    await say('Yes.');
    expect(program.last('ask')).toContain('a voice is not enough');
    expect(team.allow).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });
});

it('shows no thoughts: only a finished answer, and just the word when the work can be seen', async () => {
  const { icon, programs, thread, now } = setup();
  await icon.configure({ on: true });
  const [program] = programs;
  const said = () => program!.lines.filter((l) => /^say\t./.test(l));
  const work = async (answer: string) => {
    now.outcome = null;
    program!.say('write', 'Open Paint');
    thread.state = 'working';
    thread.live = 'I will first look for Paint.';
    const follows = () => (icon as unknown as { follows: unknown }).follows;
    await vi.waitFor(() => expect(follows()).not.toBeNull());
    await tick();
    expect(program!.lines.join()).not.toContain('I will first');
    thread.state = 'idle';
    now.outcome = answer;
    await vi.waitFor(() => expect(follows()).toBeNull());
    await tick();
  };
  await work('Done.');
  expect(program!.last('state')).toBe('state\tDone\t0\t0');
  await work('…');
  expect(said()).toEqual([]);
  await work('There is no Paint here.');
  expect(said()).toEqual(['say\tThere is no Paint here.']);
  // It is gone as soon as something else is asked for.
  program!.say('write', 'Then open Notepad');
  now.outcome = null;
  await vi.waitFor(() => expect(program!.last('say')).toBe('say\t'));
});

it('asks everything a bot wants to know at the robot, one after the other', async () => {
  const { icon, programs, team, thread } = setup();
  await icon.configure({ on: true });
  const [program] = programs;
  const question = (id: string, several = false) => ({
    id,
    question: `Which ${id}?`,
    several,
    options: [
      { label: 'The red one', description: '' },
      { label: 'The blue one', description: '' },
    ],
  });
  thread.asks = [
    {
      id: 'a1',
      kind: 'question',
      title: 'Question',
      detail: '',
      questions: [question('car'), question('hat', true)],
    },
  ];
  program!.say('write', 'Buy it');
  thread.state = 'needs-you';
  await tick();
  expect(program!.last('ask')).toBe(
    'ask\ta1#0\tWhich car?\t1 of 2. Press one, or say it in your own words.\t\tThe red one\tThe blue one',
  );
  program!.say('pick', 'a1#0', '1');
  await tick();
  expect(program!.last('ask')).toMatch(/^ask\ta1#1\tWhich hat\?\t2 of 2. You can name more/);
  // A second press on the first one is no answer to the next.
  program!.say('pick', 'a1#0', '0');
  await tick();
  expect(team.answer).not.toHaveBeenCalled();
  program!.say('write', 'Both.');
  await tick();
  expect(team.answer).toHaveBeenCalledWith(20, 'a1', {
    allow: true,
    answers: { car: 'The blue one', hat: 'Both.' },
  });
  expect(team.send).toHaveBeenCalledTimes(1);
});

it('shows once what can be said first, and again when it is asked for', async () => {
  const { icon, programs, team, now } = setup();
  const shown = () => programs.flatMap((p) => p.lines).filter((l) => l.startsWith('say\tTry it.'));
  await icon.configure({ on: true });
  await tick();
  expect(shown()).toEqual([]);
  now.rule = 'on';
  icon.look();
  icon.look();
  await icon.configure({ on: false });
  await icon.configure({ on: true });
  await tick();
  expect(shown()).toEqual([
    'say\tTry it. Press Ctrl + Alt + Space and say “Open Calculator and work out 48 times 7.”',
  ]);
  await icon.configure({ practice: true });
  await tick();
  expect(shown()).toHaveLength(2);
  expect(team.send).not.toHaveBeenCalled();
});

it('shows an answer without its Markdown', () => {
  expect(plainWords('## Done\n**48 × 7 = 336**, see [it](http://x). Use `a_b_c`, 2 * 3 * 4.')).toBe(
    'Done\n48 × 7 = 336, see it. Use a_b_c, 2 * 3 * 4.',
  );
});

it('answers exactly the question that is shown', async () => {
  const { icon, programs, team, thread, now } = setup();
  await icon.configure({ on: true });
  now.front = 20;
  thread.desktop = { app: null, doing: null, asked, allowed: [] };
  icon.look();
  await tick();
  expect(programs[0]!.last('ask')).toContain('ask\tq1\tMay it use Notes?\tFern can then read');
  programs[0]!.say('yes', 'q0');
  await tick();
  expect(team.allow).not.toHaveBeenCalled();
  programs[0]!.say('yes', 'q1');
  await tick();
  expect(team.allow).toHaveBeenCalledWith(20, 'q1', true);
});

it('stops the bot that is at work in an app', async () => {
  const { icon, programs, team, now } = setup();
  await icon.configure({ on: true });
  now.front = 77;
  programs[0]!.say('stop');
  await tick();
  expect(team.stop).toHaveBeenCalledWith(77);
});

it('comes back when it ended, and gives up when it keeps ending', async () => {
  const { icon, programs } = setup();
  await icon.configure({ on: true });
  for (let i = 0; i < 5; i++) {
    programs.at(-1)!.emit('exit');
    await tick();
  }
  expect(programs).toHaveLength(3);
  expect(icon.status().problem).toMatch(/ended several times/);
  expect((await icon.configure({ on: true })).problem).toBeNull();
  expect(programs).toHaveLength(4);
});

it('is set on this computer only, and no bot may use it', async () => {
  const { icon, programs } = setup();
  const app = new Hono();
  app.onError((e, c) =>
    c.json({ error: e.message }, e instanceof TeamError ? (e.status as 403) : 500),
  );
  registerScreenUseRoutes(app, icon);
  const put = (headers: Record<string, string>, body: object = { on: true }) =>
    app.request('/screen-use', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  for (const header of [LAN_HEADER, REMOTE_HEADER]) {
    expect((await put({ [header]: '1' })).status).toBe(403);
    expect((await put({ [header]: '1' }, { language: 'vi' })).status).toBe(403);
    expect(
      (await app.request('/screen-use/voice', { method: 'POST', headers: { [header]: '1' } }))
        .status,
    ).toBe(403);
  }
  expect(programs).toEqual([]);
  expect((await put({}, { language: 'fr' })).status).toBe(400);
  expect(icon.status().language).toBe('en');
  expect(await (await put({}, { language: 'vi' })).json()).toMatchObject({
    on: false,
    language: 'vi',
  });
  expect(await (await app.request('/screen-use')).json()).toMatchObject({ language: 'vi' });
  expect((await put({}, { shortcut: 'Win+L' })).status).toBe(400);
  expect((await put({})).status).toBe(200);
  expect(neverUsed('C:\\data\\desktop-helper\\desktop-icon-0123456789abcdef.exe')).toBeTruthy();
});
