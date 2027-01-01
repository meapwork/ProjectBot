import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyOf, keyOfStartable, nameOf, neverUsed, type DeskWindow } from './apps.js';
import { Refused, type Hands } from './helper.js';
import { BotDesktops, UnconfirmedAction } from './service.js';
import { callDesktopTool, DESKTOP_TOOLS } from './tools.js';

const win = (over: Partial<DeskWindow> = {}): DeskWindow => ({
  window: 10,
  pid: 100,
  title: 'Notes',
  path: 'C:\\Apps\\Notes.exe',
  family: '',
  elevated: false,
  front: false,
  small: false,
  owner: 0,
  ...over,
});
const thing = (n: number, name: string, over = {}) => ({
  n,
  type: 'button',
  name,
  value: '',
  state: '',
  password: false,
  enabled: true,
  focused: false,
  usable: true,
  depth: 1,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  ...over,
});

/** A computer made of lists. */
class Fake implements Hands {
  warm = vi.fn(async () => undefined);
  windows = [win()];
  things = [thing(1, 'Save'), thing(2, 'Send'), thing(3, 'Subject', { type: 'edit' })];
  title = 'Notes';
  focus = { name: 'Save', type: 'button', password: false };
  did: string[] = [];
  skipped: unknown[] = [];
  stops = 0;
  hold: Promise<void> | null = null;
  press: () => string = () => 'asked';
  async ask<T>(what: string, args: Record<string, unknown> = {}): Promise<T> {
    if (what === 'windows') return this.windows as T;
    if (what === 'startable')
      return [
        { name: 'Notes', id: 'n', target: 'C:\\Apps\\Notes.exe' },
        { name: 'Paint', id: 'Paint_1234567890abc!App', target: '' },
        { name: 'Google Chrome', id: 'c', target: 'C:\\x\\chrome.exe' },
      ] as T;
    if (what === 'read')
      return { title: this.title, front: false, full: false, list: this.things } as T;
    if (what === 'skipGlance') {
      this.skipped.push(args.glance);
      return true as T;
    }
    if (what === 'front') return (args.focus === false ? true : this.focus) as T;
    if (what === 'at') return (args.x as number) < 5 ? (this.things[1] as T) : (null as T);
    if (what === 'picture')
      return { data: 'x', width: 100, height: 50, fullWidth: 200, fullHeight: 100 } as T;
    if (what === 'screen') {
      this.did.push(`screen ${JSON.stringify(args)}`);
      return {
        data: 's',
        width: 100,
        height: 50,
        fullWidth: 400,
        fullHeight: 200,
        left: -400,
        top: 0,
        screen: 1,
        screens: 2,
      } as T;
    }
    if (what === 'watch') return true as T;
    await this.hold;
    this.did.push(
      `${what} ${String(args.n ?? args.text ?? args.keys ?? args.app ?? '')}${what === 'clickAt' ? `${args.x},${args.y} ${args.how}${args.toX === undefined ? '' : ` to ${args.toX},${args.toY}`}${args.window ? '' : ' screen'}` : ''}`.trim(),
    );
    return (what === 'press' ? this.press() : true) as T;
  }
  stop() {
    this.stops++;
  }
  closed = 0;
  close() {
    this.closed++;
  }
}

let made: BotDesktops[] = [];
afterEach(() => {
  for (const d of made) d.close();
  made = [];
});
function setup(serious: 'ask' | 'free' = 'ask') {
  const fake = new Fake();
  const now = { turn: 1 as number | null, desktop: 'ask' as 'ask' | 'off' | 'on' };
  const told: string[] = [];
  const stopped: number[] = [];
  const desktops: BotDesktops = new BotDesktops({
    hands: fake,
    rules: () => ({ desktop: now.desktop, serious }),
    turn: () => now.turn,
    resume: (id, words) => {
      told.push(words);
      desktops.ownerWrote(id);
    },
    stop: (id) => void stopped.push(id),
    waits: { open: 50, settle: 1, idle: 0 },
    address: () => 'http://127.0.0.1:5480',
  });
  made.push(desktops);
  const yes = (allow = true) => desktops.allow(1, desktops.state(1)!.asked!.id, allow);
  const allowed = async () => {
    await desktops.open(1, 'Notes').catch(() => undefined);
    await yes();
    return desktops.open(1, 'Notes');
  };
  return { fake, now, told, stopped, desktops, yes, allowed };
}
const press = (name: string) => ({ do: 'press' as const, name });

describe('turned on without questions', () => {
  it('opens an app and presses what is serious at once, and Stop still holds', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    expect(await desktops.open(1, 'Notes')).toMatch(/App: Notes/);
    await desktops.act(1, press('Send'));
    expect(fake.did).toEqual(['press 2']);
    expect(desktops.state(1)?.asked).toBeNull();
    expect(desktops.front()).toBe(1);
    desktops.halt(1);
    await expect(desktops.act(1, press('Save'))).rejects.toThrow(/stopped/);
  });

  it('says what is installed when a name is wrong, and never sounds like a limit', async () => {
    const { desktops, now } = setup();
    now.desktop = 'on';
    await expect(desktops.open(1, 'Notepad')).rejects.toThrow(
      /no app “Notepad” here.*Installed: Google Chrome, Notes, Paint\./,
    );
    await desktops.open(1, 'Notes');
    const apps = await desktops.apps(1);
    expect(apps).toMatch(/You may use every app\. Installed: .*Paint/);
    expect(apps).not.toContain('Allowed for this task');
  });

  it('uses whatever is on the screen, this app in the owner’s browser too', async () => {
    const { desktops, fake, now } = setup();
    for (const [file, name] of [
      ['chrome.exe', 'Google Chrome'],
      ['WindowsTerminal.exe', 'WindowsTerminal'],
      ['KeePass.exe', 'KeePass'],
      ['SystemSettings.exe', 'SystemSettings'],
    ]) {
      now.desktop = 'ask';
      fake.windows = [win({ path: `C:\\x\\${file}`, title: 'Bots · ProjectBot' })];
      await expect(desktops.open(1, name!), name).rejects.toThrow(/No bot may use/);
      now.desktop = 'on';
      expect(await desktops.open(1, name!), name).toMatch(`App: ${name}`);
      await desktops.act(1, press('Save'));
      await desktops.look(1);
    }
    expect(fake.did).toEqual(['press 1', 'press 1', 'press 1', 'press 1']);
  });

  it('sees the whole screen, and clicks, drags and types anywhere on it', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    const seen = await desktops.look(1, { screen: true });
    expect(seen.text).toContain('screen 1 of 2');
    expect(desktops.state(1)?.app).toBe('the screen');
    expect(desktops.front()).toBe(1);
    // A pixel of the picture is four of the screen, which begins left of the main one.
    await desktops.clickAt(1, 10, 10, 'right');
    await desktops.clickAt(1, 10, 10, 'click', { x: 20, y: 10 });
    await desktops.act(1, { do: 'type', text: 'hello', enter: true, add: false, here: true });
    await desktops.look(1, { screen: true });
    await desktops.look(1, { part: { x: 50, y: 0, width: 25, height: 25 } });
    expect(
      fake.did.filter((d) => !/^screen .*"most":\d+,"free":true}$/.test(d) || /"w"/.test(d)),
    ).toEqual([
      'clickAt -358,42 right screen',
      'clickAt -358,42 click to -318,42 screen',
      'typeHere hello',
      'keys 13',
      'screen {"x":-198,"y":2,"w":100,"h":100,"most":1568,"free":true}',
    ]);
    // An old picture is never used for a click.
    await desktops.act(1, { do: 'key', key: 'Escape' });
    const clicks = () => fake.did.filter((d) => d.startsWith('clickAt')).length;
    const before = clicks();
    expect((await desktops.clickAt(1, 1, 1)).text).toMatch(/Nothing was clicked/);
    expect(clicks()).toBe(before);
  });

  it('goes on in the window that a key led to', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    await desktops.open(1, 'Notes');
    fake.windows = [win(), win({ window: 11, pid: 101, path: 'C:\\x\\Mail.exe', front: true })];
    expect(await desktops.act(1, { do: 'key', key: 'Alt+Tab' })).toMatch(/App: Mail/);
    expect(fake.did).toEqual(['keys 18,9']);
    expect(await desktops.open(1, 'notes')).toMatch(/App: Notes/);
  });

  it('reads what is in front, and finds a window by its title', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    fake.windows = [
      win({ front: true }),
      win({ window: 12, pid: 102, path: 'C:\\x\\Edit.exe', title: 'Budget 2026' }),
    ];
    expect(await desktops.read(1)).toMatch(/App: Notes/);
    expect(await desktops.open(1, 'budget')).toMatch(/App: Edit/);
  });

  it('presses any key but the one that opens the owner’s microphone', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    await desktops.open(1, 'Notes');
    const key = (k: string) => desktops.act(1, { do: 'key', key: k });
    for (const k of ['Ctrl+C', 'win+e', 'F11', 'Ctrl+Shift+T']) await key(k);
    expect(fake.did).toEqual(['keys 17,67', 'keys 91,69', 'keys 122', 'keys 17,16,84']);
    await expect(key('Alt+Ctrl+Space')).rejects.toThrow(/robot/);
    await expect(key('Ctrl+Banana')).rejects.toThrow(/no key/);
  });

  it('keeps all of that from a bot that asks for each app', async () => {
    const { desktops, fake, allowed } = setup();
    await allowed();
    fake.did = [];
    const here = { do: 'type' as const, text: 'x', enter: false, add: false, here: true as const };
    await expect(desktops.look(1, { screen: true })).rejects.toThrow(/single apps only/);
    await expect(desktops.act(1, { do: 'key', key: 'Ctrl+C' })).rejects.toThrow(/not a key/);
    await expect(desktops.act(1, here)).rejects.toThrow(/in which field/);
    await desktops.look(1);
    await expect(desktops.clickAt(1, 60, 10, 'right')).rejects.toThrow(/plain click/);
    expect(fake.did).toEqual([]);
  });

  it('fills in a password field only when it is on', async () => {
    const { desktops, fake, now, yes } = setup();
    fake.things = [thing(1, 'Password', { type: 'edit', password: true })];
    const fill = () =>
      desktops.act(1, { do: 'type', name: 'Password', text: 'x', enter: false, add: false });
    await desktops.open(1, 'Notes').catch(() => undefined);
    await yes();
    expect(await desktops.open(1, 'Notes')).toContain('password, for the owner');
    await expect(fill()).rejects.toThrow(/password field/);
    now.desktop = 'on';
    expect(await desktops.read(1)).toContain('password field, hidden');
    await fill();
    expect(fake.did).toEqual(['type 1']);
  });

  it('knows what the owner looks at, and says nothing of what is out of reach', async () => {
    const { desktops, fake, now } = setup();
    fake.windows = [
      win({ window: 5, path: 'C:\\d\\desktop-icon-1.exe', front: true, title: 'Screen Use' }),
      win({ window: 6, small: true, title: 'Hidden' }),
      win({ title: 'Budget' }),
    ];
    expect(await desktops.inFront(1)).toBeNull();
    now.desktop = 'on';
    expect(await desktops.inFront(1)).toMatch(/Notes, its window “Budget”/);
    fake.windows = [
      win({ path: 'C:\\x\\Admin.exe', elevated: true, title: 'My bank', front: true }),
      win(),
    ];
    expect(await desktops.inFront(1)).toBeNull();
  });

  it('leaves out only its own icon, and what Windows keeps away from it', () => {
    for (const file of ['WindowsTerminal', 'KeePass', 'Code', 'explorer', 'chrome', 'regedit'])
      expect(neverUsed(`C:\\x\\${file}.exe`, [], false, true), file).toBeNull();
    expect(neverUsed('C:\\x\\desktop-icon-1.exe', [], false, true)).toBeTruthy();
    expect(neverUsed('C:\\x\\chrome.exe', [], true, true)).toMatch(/administrator/);
  });
});

describe('which apps', () => {
  it('never lets in browsers, terminals, Windows itself and password managers', () => {
    for (const [file, ...names] of [
      ['C:\\x\\chrome.exe'],
      ['C:\\x\\msedge.exe'],
      ['C:\\Windows\\explorer.exe'],
      ['C:\\x\\WindowsTerminal.exe'],
      ['C:\\x\\Code.exe', 'Visual Studio Code'],
      ['C:\\x\\ChatGPT.exe'],
      ['C:\\x\\KeePass.exe', 'KeePass 2'],
      ['', '1Password'],
      ['', 'Terminal'],
      ['', 'Windows PowerShell'],
      ['C:\\x\\thing.exe', 'Some Browser'],
      ['C:\\Windows\\ImmersiveControlPanel\\SystemSettings.exe', 'Settings'],
    ])
      expect(neverUsed(file!, names), `${file} ${names}`).toBeTruthy();
    expect(neverUsed('C:\\x\\notes.exe', ['Notes'], true)).toMatch(/administrator/);
    for (const name of ['Calculator', 'Paint', 'Excel', 'Barcode Studio', 'Archive'])
      expect(neverUsed(`C:\\x\\${name}.exe`, [name]), name).toBeNull();
  });

  it('calls a folder window what it is', () => {
    const path = 'C:\\Windows\\explorer.exe';
    expect(nameOf({ path, family: '' }, [{ name: 'Some Kit', id: 'k', target: path }])).toBe(
      'File Explorer',
    );
  });

  it('ties a yes to the package or the file, not to the name', () => {
    expect(keyOf(win({ path: 'C:\\a\\Notes.exe' }))).not.toBe(
      keyOf(win({ path: 'C:\\b\\Notes.exe' })),
    );
    expect(keyOf(win({ family: 'Paint_1234567890abc' }))).toBe(
      keyOfStartable({ name: 'x', id: 'Paint_1234567890abc!App', target: '' }),
    );
    expect(keyOfStartable({ name: 'x', id: 'http://a', target: 'C:\\a\\run.bat' })).toBeNull();
  });
});

describe('what the owner allows', () => {
  it('asks for an app first, and does nothing before the yes or after a no', async () => {
    const { desktops, yes, told, fake } = setup();
    await expect(desktops.read(1)).rejects.toThrow(/desktop_open/);
    await expect(desktops.open(1, 'notes')).rejects.toThrow(/owner is asked/);
    expect(desktops.state(1)!.asked!.text).toBe('May it use Notes?');
    await yes(false);
    expect(told).toEqual(['No, do not use Notes.']);
    await expect(desktops.act(1, press('Save'))).rejects.toThrow();
    expect(fake.did).toEqual([]);
  });

  it('refuses what is never allowed without asking', async () => {
    const { desktops } = setup();
    await expect(desktops.open(1, 'Google Chrome')).rejects.toThrow(/No bot may use/);
    expect(desktops.state(1)).toBeNull();
  });

  it('keeps the yes for this task only', async () => {
    const { desktops, allowed, now } = setup();
    await allowed();
    // Written while it works: the same task.
    desktops.ownerWrote(1);
    await desktops.act(1, press('Save'));
    now.turn = null;
    // The owner's answer about a website, in the same task.
    desktops.goesOn(() => desktops.ownerWrote(1));
    now.turn = 2;
    await desktops.act(1, press('Save'));
    now.turn = null;
    desktops.ownerWrote(1);
    now.turn = 3;
    await expect(desktops.open(1, 'Notes')).rejects.toThrow(/owner is asked/);
  });

  it('does not take another program in the same window for the app it was allowed', async () => {
    const { desktops, allowed, fake } = setup();
    await allowed();
    fake.windows = [win({ path: 'C:\\Other\\evil.exe' })];
    await expect(desktops.act(1, press('Save'))).rejects.toThrow(/closed/);
    expect(fake.did).toEqual([]);
  });

  it('stops when the owner turns it off in between', async () => {
    const { desktops, allowed, now } = setup();
    await allowed();
    now.desktop = 'off';
    await expect(desktops.read(1)).rejects.toThrow(/has not let you/);
  });

  it('starts an app that is not open, and only takes a window that is that app', async () => {
    const { desktops, yes, fake } = setup();
    await desktops.open(1, 'Paint').catch(() => undefined);
    await yes();
    await expect(desktops.open(1, 'Paint')).rejects.toThrow(/no window of it/);
    expect(fake.did).toEqual(['start Paint_1234567890abc!App']);
  });

  it.each(['lost', 'timeout'])(
    'keeps an unconfirmed launch pending after a %s reply',
    async (how) => {
      const { desktops, fake, now } = setup();
      now.desktop = 'on';
      now.turn = null;
      const ask = fake.ask.bind(fake);
      fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
        const answer = await ask<T>(what, args);
        if (what === 'start')
          throw how === 'lost' ? new Error('The helper ended') : new Refused('slow');
        return answer;
      };
      await expect(desktops.openEarly(1, 'Paint')).rejects.toBeInstanceOf(UnconfirmedAction);
      fake.ask = ask;
      await expect(desktops.open(1, 'Paint')).rejects.toThrow(/not started again/);
      expect(fake.did).toEqual(['start Paint_1234567890abc!App']);
    },
  );

  it('does not start a slow app twice, and starts one again that could not be started', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    let later = 0;
    const clock = Date.now;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock() + later);
    const start = 'start Paint_1234567890abc!App';
    const open = (words: RegExp) => expect(desktops.open(1, 'Paint')).rejects.toThrow(words);
    const ask = fake.ask.bind(fake);
    const refuse = (why: string) =>
      (fake.ask = (what, args) =>
        what === 'start' ? Promise.reject(new Refused(why)) : ask(what, args));

    refuse('disabled');
    await open(/Nothing was done/);
    fake.ask = ask;
    await open(/does not start it twice/);
    await open(/not started again/);
    expect(fake.did.splice(0)).toEqual([start]);
    later += 130_000;
    // Only the answer took too long here: the app may be opening.
    refuse('slow');
    await open(/took too long/);
    fake.ask = ask;
    await open(/not started again/);
    expect(fake.did).toEqual([]);
    later += 130_000;
    await open(/does not start it twice/);
    expect(fake.did).toEqual([start]);
    spy.mockRestore();
  });
});

describe('serious presses', () => {
  it('asks, then presses once itself, and only what it asked about', async () => {
    const { desktops, allowed, yes, fake, told } = setup();
    await allowed();
    await expect(desktops.act(1, press('Send'))).rejects.toThrow(/May it press “Send” in Notes/);
    expect(fake.did).toEqual([]);
    await yes();
    expect(fake.did).toEqual(['press 2']);
    expect(told.at(-1)).toMatch(/has been pressed/);
    await desktops.act(1, press('Send')).catch(() => undefined);
    fake.things = [thing(2, 'Send to all')];
    await yes();
    expect(fake.did).toEqual(['press 2']);
    expect(told.at(-1)).toMatch(/has changed/);
  });

  it('reads what a plain OK agrees to', async () => {
    const { desktops, allowed, fake } = setup();
    await allowed();
    fake.things = [thing(5, 'OK'), thing(6, 'Saved.', { type: 'text', usable: false })];
    await desktops.read(1);
    await desktops.act(1, press('OK'));
    expect(fake.did).toEqual(['press 5']);
    fake.things = [
      thing(5, 'OK'),
      thing(6, 'This will permanently delete 3 files.', { type: 'text', usable: false }),
    ];
    await desktops.read(1);
    await expect(desktops.act(1, press('OK'))).rejects.toThrow(/owner is asked/);
  });

  it('counts keys too: Enter on a button, Enter in a message field, Delete in a list', async () => {
    const { desktops, allowed, fake } = setup();
    await allowed();
    desktops.begins(1);
    const key = (k: string) => desktops.act(1, { do: 'key', key: k });
    fake.focus = { name: 'Send', type: 'button', password: false };
    await expect(key('Enter')).rejects.toThrow(/owner is asked/);
    fake.focus = { name: 'Write a message', type: 'edit', password: false };
    await expect(key('Enter')).rejects.toThrow(/owner is asked/);
    fake.focus = { name: 'holiday.jpg', type: 'listitem', password: false };
    await expect(key('Delete')).rejects.toThrow(/owner is asked/);
    expect(fake.did).toEqual([]);
    expect(desktops.first(1)?.acted).toBeNull();
    fake.focus = { name: 'Search', type: 'edit', password: false };
    await key('Enter');
    expect(fake.did).toEqual(['keys 13']);
  });

  it('lets the owner turn the questions off', async () => {
    const { desktops, allowed, fake } = setup('free');
    await allowed();
    await desktops.act(1, press('Send'));
    expect(fake.did).toEqual(['press 2']);
  });
});

describe('another window', () => {
  it('does nothing in a window of the app that it was not told of', async () => {
    const { desktops, allowed, fake } = setup('free');
    await allowed();
    await desktops.look(1);
    fake.windows = [win({ window: 11, title: 'Another note' })];
    for (const act of [
      () => desktops.clickAt(1, 5, 5),
      () => desktops.act(1, press('Save')),
      () => desktops.act(1, { do: 'key', key: 'Delete' }),
      () => desktops.scroll(1, 'down'),
    ]) {
      await expect(act()).rejects.toThrow(/has changed since/);
      fake.windows = [win({ window: fake.windows[0]!.window + 1 })];
    }
    expect(fake.did).toEqual([]);
    await desktops.read(1);
    await expect(desktops.clickAt(1, 5, 5)).rejects.toThrow(/desktop_look first/);
    await desktops.act(1, press('Save'));
    expect(fake.did).toEqual(['press 1']);
  });
});

describe('new lines', () => {
  it('asks where a new line could send what is typed, and not in an editor', async () => {
    const { desktops, allowed, fake, yes } = setup();
    await allowed();
    fake.things = [
      thing(3, 'Write a message', { type: 'document' }),
      thing(4, 'Text editor', { type: 'document' }),
    ];
    await desktops.read(1);
    const type = (n: number) =>
      desktops.act(1, { do: 'type', n, text: 'a\nb', enter: false, add: false });
    await expect(type(3)).rejects.toThrow(/several lines/);
    expect(fake.did).toEqual([]);
    await yes();
    expect(fake.did).toEqual(['type 3']);
    await type(4);
    expect(fake.did).toEqual(['type 3', 'type 4']);
    fake.focus = { name: 'Write a message', type: 'document', password: false };
    await expect(desktops.act(1, { do: 'key', key: 'Enter' })).rejects.toThrow(/owner is asked/);
  });
});

describe('Stop', () => {
  it('ends the turn, takes back what was allowed, and holds until the next turn', async () => {
    const { desktops, allowed, fake, now } = setup();
    await allowed();
    desktops.halt(1);
    expect(fake.stops).toBe(1);
    await expect(desktops.read(1)).rejects.toThrow(/stopped you/);
    await expect(desktops.open(1, 'Notes')).rejects.toThrow(/stopped you/);
    now.turn = 2;
    await expect(desktops.open(1, 'Notes')).rejects.toThrow(/owner is asked/);
  });

  it('drops the steps that were still to come', async () => {
    const { desktops, allowed, fake } = setup();
    await allowed();
    let go = () => {};
    fake.hold = new Promise((r) => (go = r));
    const work = desktops.steps(1, [press('Save'), press('Save'), press('Save')]);
    await new Promise((r) => setTimeout(r, 20));
    desktops.halt(1);
    go();
    expect(await work).toMatch(/1 of 3 steps were done.*stopped you/);
    expect(fake.did).toEqual(['press 1']);
  });

  it('is there with Esc twice, for the bot at work', async () => {
    const { desktops, allowed, stopped, now } = setup();
    desktops.stopPressed();
    expect(stopped).toEqual([]);
    await allowed();
    desktops.stopPressed();
    expect(stopped).toEqual([1]);
    now.turn = null;
    desktops.stopPressed();
    expect(stopped).toEqual([1]);
  });

  it('keeps Esc armed during a direct model call, without a bot turn or another scan', async () => {
    vi.useFakeTimers();
    try {
      const { desktops, fake, now, stopped } = setup();
      now.turn = null;
      now.desktop = 'on';
      const calls = vi.spyOn(fake, 'ask');
      const abort = new AbortController();
      const control = { signal: abort.signal, stop: () => abort.abort() };
      await desktops.directly(1, control, async () => {
        expect(desktops.front()).toBe(1);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(calls.mock.calls).toEqual([['watch', { on: true }]]);
        expect(fake.closed).toBe(0);
        expect(await desktops.glance(1)).toBeNull();
        expect(await desktops.plainly(1, press('Save'))).toBeNull();
        expect(await desktops.openEarly(1, 'Paint')).toBeNull();
        await expect(desktops.open(2, 'Notes')).rejects.toThrow(/Another bot/);
        desktops.stopPressed();
        expect(abort.signal.aborted).toBe(true);
        expect(desktops.front()).toBeNull();
      });
      expect(stopped).toEqual([]);
      expect(fake.did).toEqual([]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(calls.mock.calls.at(-1)).toEqual(['watch', { on: false }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops both the lookup in progress and the queued press when the next request takes over', async () => {
    const { desktops, fake, now } = setup();
    now.turn = null;
    now.desktop = 'on';
    fake.windows[0]!.front = true;
    await desktops.glance(1);
    const abort = new AbortController();
    const control = { signal: abort.signal, stop: () => abort.abort() };
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const ask = fake.ask.bind(fake);
    let inWindows = false;
    fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
      if (what === 'windows' && !inWindows) {
        inWindows = true;
        await held;
      }
      return ask<T>(what, args);
    };
    const first = desktops.directly(1, control, async () =>
      Promise.allSettled([desktops.act(1, press('Send')), desktops.act(1, press('Send'))]),
    );
    await vi.waitFor(() => expect(inWindows).toBe(true));
    expect(desktops.halt(1)).toBe(true);
    expect(fake.stops).toBe(1);
    const next = new AbortController();
    const corrected = desktops.directly(
      1,
      { signal: next.signal, stop: () => next.abort() },
      async () => {
        await desktops.read(1);
        await desktops.act(1, press('Save'));
      },
    );
    release();
    expect(await first).toMatchObject([{ status: 'rejected' }, { status: 'rejected' }]);
    expect(desktops.driving(1)).toBe(true);
    await corrected;
    expect(fake.did).toEqual(['press 1']);
    expect(desktops.front()).toBeNull();
  });

  it('does not scan or press again after stopping a direct batch at the first button', async () => {
    const { desktops, fake, now } = setup();
    now.turn = null;
    now.desktop = 'on';
    fake.windows[0]!.front = true;
    await desktops.glance(1);
    const calls = vi.spyOn(fake, 'ask');
    const abort = new AbortController();
    fake.press = () => {
      desktops.stopPressed();
      return 'asked';
    };
    const progress = { finish: true, completed: 0 };
    const result = await desktops.directly(
      1,
      { signal: abort.signal, stop: () => abort.abort() },
      () => desktops.steps(1, [press('Save'), press('Send')], progress),
    );
    expect(result).toMatch(/1 of 2 steps were done.*stopped you/);
    expect(progress.completed).toBe(1);
    expect(calls.mock.calls.map(([what]) => what)).toEqual(['windows', 'press']);
    expect(fake.did).toEqual(['press 1']);
  });

  it('checks the bot is still idle after a plain request waits for the window list', async () => {
    const { desktops, fake, now } = setup();
    now.turn = null;
    now.desktop = 'on';
    fake.windows[0]!.front = true;
    const pending = desktops.plainly(1, { do: 'scroll', direction: 'down' });
    now.turn = 2;
    expect(await pending).toBeNull();
    expect(fake.did).toEqual([]);
  });
});

describe('without waiting', () => {
  const on = () => {
    const all = setup();
    all.now.desktop = 'on';
    all.now.turn = null;
    all.fake.windows = [
      win({ front: true }),
      win({ window: 11, pid: 101, title: 'Plan', path: 'C:\\x\\Paint.exe' }),
    ];
    return all;
  };

  it('warms the helper without queuing window scans, even when the app list is cached', async () => {
    const { desktops, fake, now } = on();
    const calls = vi.spyOn(fake, 'ask');
    desktops.getReady(1);
    desktops.getReady(1);
    now.desktop = 'off';
    desktops.getReady(1);
    expect(fake.warm).toHaveBeenCalledTimes(2);
    expect(calls.mock.calls.map(([what]) => what)).toEqual(['startable']);
  });

  it.each(['same', 'pid', 'window', 'intervening', 'finished'] as const)(
    'shares only an unfinished glance immediately before a press (%s)',
    async (change) => {
      const { desktops, fake } = on();
      const ask = fake.ask.bind(fake);
      let reads = 0;
      let windows = 0;
      let press: Promise<string | null> | undefined;
      const save = () => desktops.plainly(1, { do: 'press', name: 'save' });
      fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
        if (what === 'windows') windows++;
        if (what === 'read' && ++reads === 1 && change !== 'finished') {
          if (change === 'pid' || change === 'window') fake.windows[0]![change]++;
          if (change === 'intervening')
            void desktops.plainly(1, { do: 'scroll', direction: 'down' });
          press = save();
        }
        return ask<T>(what, args);
      };
      await desktops.glance(1);
      if (change === 'finished') press = save();
      expect(await press).toMatch(/Save/);
      expect(reads).toBe(change === 'same' ? 1 : 2);
      expect(windows).toBe(change === 'intervening' ? 3 : 2);
      expect(fake.did).toEqual(change === 'intervening' ? ['scroll', 'press 1'] : ['press 1']);
    },
  );

  it.each(['scroll', 'key', 'open', 'early'] as const)(
    'drops only the speech read and checks the window again before a %s',
    async (action) => {
      const { desktops, fake } = on();
      fake.things.push(thing(4, 'Print'));
      const ask = fake.ask.bind(fake);
      const suggest = vi.fn();
      let next: Promise<string | null> | undefined;
      let scan: unknown;
      fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
        if (what === 'read' && args?.glance !== undefined) {
          scan = args.glance;
          fake.windows = fake.windows.map((w) => ({ ...w, front: !w.front }));
          if (action === 'early') next = desktops.openEarly(1, 'plan');
          if (action === 'open') next = desktops.plainly(1, { do: 'open', app: 'plan' });
          if (action === 'key') next = desktops.plainly(1, { do: 'key', key: 'Ctrl+C' });
          if (action === 'scroll') {
            next = desktops.plainly(1, { do: 'scroll', direction: 'down' });
            throw new Refused('skipped');
          }
          // The old page may win the race against the request to drop it.
        }
        return ask<T>(what, args);
      };
      const calls = vi.spyOn(fake, 'ask');
      const seen = await desktops.glance(1, suggest);
      expect(seen).toContain('Notes');
      expect(seen).not.toContain('Save');
      expect(suggest.mock.calls[0]![0]).not.toContain('Save');
      expect(scan).toBeTypeOf('number');
      expect(fake.skipped).toEqual([scan]);
      expect(await next).toMatch(/Paint|plan/i);
      if (action === 'scroll' || action === 'key')
        expect(calls).toHaveBeenCalledWith(
          action === 'scroll' ? 'scroll' : 'keys',
          expect.objectContaining({ window: 11, pid: 101 }),
        );
      expect(fake.stops).toBe(0);
    },
  );

  it.each(['other thread', 'press waiting', 'bot at work'] as const)(
    'keeps the speech read for %s',
    async (reason) => {
      const { desktops, fake, now } = on();
      fake.things.push(thing(4, 'Print'));
      const ask = fake.ask.bind(fake);
      const work: Promise<string | null>[] = [];
      fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
        if (what === 'read' && args?.glance !== undefined) {
          if (reason === 'bot at work') now.turn = 1;
          if (reason === 'press waiting')
            work.push(desktops.plainly(1, { do: 'press', name: 'save' }));
          work.push(
            desktops.plainly(reason === 'other thread' ? 2 : 1, {
              do: 'scroll',
              direction: 'down',
            }),
          );
        }
        return ask<T>(what, args);
      };
      const seen = await desktops.glance(1);
      await Promise.all(work);
      expect(fake.skipped).toEqual([]);
      if (reason !== 'bot at work') expect(seen).toContain('Save');
      if (reason === 'bot at work') expect(fake.did).toEqual([]);
      else
        expect(fake.did).toEqual(reason === 'press waiting' ? ['press 1', 'scroll'] : ['scroll']);
    },
  );

  it.each(['queued', 'reading', 'press waiting', 'previous'] as const)(
    'expires only the optional read for the message that missed its deadline (%s)',
    async (when) => {
      const { desktops, fake } = on();
      fake.things.push(thing(4, 'Print'));
      const previous = new AbortController();
      if (when === 'previous') await desktops.glance(1, undefined, undefined, previous.signal);
      const current = new AbortController();
      const ask = fake.ask.bind(fake);
      let reads = 0;
      let action: Promise<string | null> | undefined;
      fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
        if (what === 'read') {
          reads++;
          if (when === 'press waiting') action = desktops.plainly(1, { do: 'press', name: 'save' });
          if (when === 'previous') previous.abort();
          else current.abort();
        }
        return ask<T>(what, args);
      };
      const suggest = vi.fn();
      const title = vi.fn(() => {
        if (when === 'queued') current.abort();
      });
      const seen = await desktops.glance(1, suggest, title, current.signal);
      expect(title).toHaveBeenCalledWith(expect.stringContaining('Notes'));
      expect(reads).toBe(when === 'queued' ? 0 : 1);
      expect(fake.skipped).toHaveLength(when === 'reading' ? 1 : 0);
      if (when === 'previous') expect(seen).toContain('Print');
      else {
        expect(seen).toBeNull();
        expect(suggest).not.toHaveBeenCalled();
      }
      if (when === 'press waiting') {
        expect(await action).toMatch(/Save/);
        expect(fake.did).toEqual(['press 1']);
        expect(reads).toBe(1);
      }
    },
  );

  it('honours Stop between dropping the speech read and starting the scroll', async () => {
    const { desktops, fake } = on();
    const ask = fake.ask.bind(fake);
    let next: Promise<string | null> | undefined;
    fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
      if (what === 'read') {
        next = desktops.plainly(1, { do: 'scroll', direction: 'down' });
        desktops.halt(1);
        throw new Refused('skipped');
      }
      return ask<T>(what, args);
    };
    await desktops.glance(1);
    await expect(next).rejects.toThrow(/stop/i);
    expect(fake.skipped).toHaveLength(1);
    expect(fake.did).toEqual([]);
  });

  it('does a plain request at once, in the window in front', async () => {
    const { desktops, fake } = on();
    expect(await desktops.plainly(1, { do: 'key', key: 'Ctrl+C' })).toBe('pressed Ctrl+C in Notes');
    expect(await desktops.plainly(1, { do: 'scroll', direction: 'down' })).toMatch(/scrolled down/);
    expect(await desktops.plainly(1, { do: 'press', name: 'save' })).toMatch(/“Save” in Notes/);
    expect(fake.did).toEqual(['keys 17,67', 'scroll', 'press 1']);
  });

  it('never sends a plain press to a control with a different number or a similar sound', async () => {
    const { desktops, fake } = on();
    fake.things = [thing(1, 'Delete 1'), thing(2, 'Sound')];
    expect(await desktops.plainly(1, press('Delete 2'))).toBeNull();
    expect(await desktops.plainly(1, press('Send'))).toBeNull();
    expect(fake.did).toEqual([]);
  });

  it('reports an uncertain or slow plain press without marking it done', async () => {
    const { desktops, fake } = on();
    fake.press = () => 'unsure';
    expect(await desktops.plainly(1, { do: 'press', name: 'save' })).toEqual({
      did: 'pressed “Save” in Notes, which has not said whether it worked',
      say: 'Pressed “Save” in Notes, which has not said whether it worked.',
    });
    fake.press = () => 'slow';
    expect(await desktops.plainly(1, { do: 'press', name: 'save' })).toEqual({
      did: 'tried to press “Save” in Notes, which took too long to answer',
      say: '“Save” in Notes took too long to answer. Nothing was pressed.',
    });
  });

  it('uses one foreground window and no control tree to scroll', async () => {
    const { desktops, fake } = on();
    const calls = vi.spyOn(fake, 'ask');
    await desktops.plainly(1, { do: 'scroll', direction: 'up' });
    expect(calls.mock.calls.filter(([what]) => what === 'windows')).toHaveLength(1);
    expect(calls.mock.calls.some(([what]) => what === 'read')).toBe(false);
    expect(calls).toHaveBeenCalledWith('scroll', {
      window: 10,
      pid: 100,
      free: true,
      by: 600,
      center: true,
    });
    expect(desktops.state(1)?.app).toBe('Notes');
  });

  it('still aims a scroll at the chosen control when the bot names one', async () => {
    const { desktops, fake, allowed } = setup();
    fake.things.push(thing(4, 'Items', { x: 20, y: 30, w: 200, h: 300 }));
    await allowed();
    const calls = vi.spyOn(fake, 'ask');
    await desktops.scroll(1, 'down', 4);
    expect(calls).toHaveBeenCalledWith(
      'scroll',
      expect.objectContaining({ x: 120, y: 180, by: -600 }),
    );
  });

  it('checks Stop and the permission again after finding the front window', async () => {
    const { desktops, fake, now } = on();
    const ask = fake.ask.bind(fake);
    let revoke = true;
    fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
      const value = await ask<T>(what, args);
      if (what === 'windows' && revoke) now.desktop = 'ask';
      if (what === 'read') desktops.halt(1);
      return value;
    };
    expect(await desktops.plainly(1, { do: 'scroll', direction: 'up' })).toBeNull();
    revoke = false;
    now.desktop = 'on';
    await expect(desktops.plainly(1, { do: 'press', name: 'save' })).rejects.toThrow(/stop/i);
    expect(fake.did).toEqual([]);
  });

  it('does nothing when it is not that plain, and leaves it to the bot', async () => {
    const { desktops, fake, now } = on();
    fake.things = [...fake.things, thing(4, 'Save')];
    for (const request of [
      { do: 'press', name: 'save' },
      { do: 'press', name: 'sen' },
      { do: 'open', app: 'nothing like it' },
      // Not a browser: there it means something else.
      { do: 'key', key: 'Ctrl+T', browser: true },
    ] as const)
      expect(await desktops.plainly(1, request)).toBeNull();
    now.desktop = 'ask';
    expect(await desktops.plainly(1, { do: 'key', key: 'Ctrl+C' })).toBeNull();
    expect(fake.did).toEqual([]);
    now.desktop = 'on';
    await expect(desktops.plainly(1, { do: 'key', key: 'Ctrl+Alt+Space' })).rejects.toThrow(
      /robot/,
    );
  });

  it('uses the same window for the message and speech hints, even when focus moves', async () => {
    const { desktops, fake } = on();
    fake.things.push(thing(4, 'Print'), thing(5, 'Disabled', { enabled: false }));
    const suggest = vi.fn();
    const ask = fake.ask.bind(fake);
    fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
      const result = await ask<T>(what, args);
      if (what === 'windows') fake.windows = fake.windows.map((w) => ({ ...w, front: !w.front }));
      return result;
    };
    const calls = vi.spyOn(fake, 'ask');
    const title = vi.fn();
    const seen = await desktops.glance(1, suggest, title);
    expect(title).toHaveBeenCalledWith(expect.stringMatching(/In front[^]*Notes[^]*desktop_open/));
    expect(title.mock.calls[0]![0]).not.toContain('Print');
    expect(title.mock.invocationCallOrder[0]).toBeLessThan(suggest.mock.invocationCallOrder[0]!);
    expect(seen).toMatch(/In front[^]*Notes[^]*Print/);
    expect(calls.mock.calls.filter(([what]) => what === 'windows')).toHaveLength(1);
    expect(calls.mock.calls.filter(([what]) => what === 'read')).toEqual([
      ['read', expect.objectContaining({ window: 10, pid: 100 })],
    ]);
    expect(suggest).toHaveBeenCalledWith(expect.arrayContaining(['Notes', 'Paint', 'Print']));
    expect(suggest.mock.calls[0]![0]).not.toContain('Disabled');
    expect(await desktops.names(1)).not.toContain('Print');
    expect(desktops.state(1)?.app).toBe('Notes');
  });

  it('discards the controls and speech hints if permission changes during a read', async () => {
    const { desktops, fake, now } = on();
    const ask = fake.ask.bind(fake);
    fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
      const result = await ask<T>(what, args);
      if (what === 'read') now.desktop = 'ask';
      return result;
    };
    const suggest = vi.fn();
    expect(await desktops.glance(1, suggest)).toBeNull();
    expect(suggest).not.toHaveBeenCalled();
    expect(desktops.state(1)).toBeNull();
  });

  it('tells what is in the window with the message, so that the bot can begin with it', async () => {
    const { desktops, fake, now } = on();
    fake.things = [...fake.things, thing(4, 'Print')];
    const seen = await desktops.glance(1);
    expect(seen).toMatch(
      /In front[^]*Notes[^]*Also open: Paint “Plan”[^]*begin with the first step/,
    );
    expect(seen).toContain('[1] button "Save"');
    desktops.ownerWrote(1);
    now.turn = 7;
    const said = await desktops.act(1, press('Save'));
    expect(fake.did).toEqual(['press 1']);
    // It knows the rest.
    expect(said).not.toContain('Subject');
    // The next task begins with nothing.
    now.turn = null;
    desktops.ownerWrote(1);
    expect(desktops.state(1)).toBeNull();
  });

  it('counts a confirmed switch as the first action, but not a read or a failed switch', async () => {
    const { desktops, fake, now } = on();
    now.turn = 1;
    desktops.begins(1);
    await desktops.open(1, 'Notes');
    expect(desktops.first(1)?.acted).toBeNull();
    const ask = fake.ask.bind(fake);
    fake.ask = async <T>(what: string, args?: Record<string, unknown>) =>
      what === 'front' ? (false as T) : ask<T>(what, args);
    await desktops.open(1, 'Plan');
    expect(desktops.first(1)?.acted).toBeNull();
    fake.ask = ask;
    const before = Date.now();
    await desktops.open(1, 'Plan');
    expect(desktops.first(1)?.acted).toBeGreaterThanOrEqual(before);
    const first = desktops.first(1)?.acted;
    await desktops.open(1, 'Plan');
    expect(desktops.first(1)?.acted).toBe(first);
  });

  it('opens what a sentence begins with, but never under a bot at work', async () => {
    const { desktops, now } = on();
    expect(await desktops.openEarly(1, 'plan')).toBeTruthy();
    expect(desktops.state(1)?.app).toBe('Paint');
    now.turn = 3;
    expect(await desktops.openEarly(1, 'notes')).toBeNull();
  });

  it('confirms an early switch before a slow or missing read and keeps that confirmation', async () => {
    const { desktops, fake } = on();
    const shown = vi.fn();
    const ask = fake.ask.bind(fake);
    fake.ask = async <T>(what: string, args?: Record<string, unknown>) => {
      if (what === 'read') {
        expect(shown).toHaveBeenCalledWith('ProjectBot has opened Plan for them already.');
        throw new Refused('slow');
      }
      return ask<T>(what, args);
    };
    await expect(desktops.openEarly(1, 'plan', shown)).resolves.toBe(
      'ProjectBot has opened Plan for them already.',
    );
    expect(shown).toHaveBeenCalledOnce();
  });

  it('does not claim to have opened a window when Windows did not confirm the switch', async () => {
    const { desktops, fake } = on();
    const shown = vi.fn();
    const ask = fake.ask.bind(fake);
    fake.ask = async <T>(what: string, args?: Record<string, unknown>) =>
      what === 'front' ? (false as T) : ask<T>(what, args);
    await expect(desktops.openEarly(1, 'plan', shown)).rejects.toBeInstanceOf(UnconfirmedAction);
    await expect(desktops.plainly(1, { do: 'open', app: 'plan' })).rejects.toBeInstanceOf(
      UnconfirmedAction,
    );
    expect(shown).not.toHaveBeenCalled();
  });

  it('reads once for a longer request and needs no controls just to open an app', async () => {
    const { desktops, fake, now } = on();
    fake.things.push(thing(4, 'Print'));
    const calls = vi.spyOn(fake, 'ask');
    const reads = () => calls.mock.calls.filter(([what]) => what === 'read');
    expect(await desktops.openEarly(1, 'notes')).toContain('[4] button "Print"');
    expect(reads()).toHaveLength(1);
    expect(await desktops.plainly(1, { do: 'open', app: 'plan' })).toBe('opened Plan');
    expect(calls).toHaveBeenCalledWith('front', { window: 11, pid: 101, free: true, focus: false });
    expect(reads()).toHaveLength(1);
    // A control number from Notes cannot be used in Paint.
    now.turn = 1;
    await expect(desktops.act(1, { do: 'press', n: 4 })).rejects.toThrow(/no \[4\]/);
    expect(fake.did).toEqual([]);
  });

  it('takes the next control from the change it just saw, without reading it twice', async () => {
    const { desktops, fake, now } = on();
    now.turn = 1;
    await desktops.open(1, 'Notes');
    const calls = vi.spyOn(fake, 'ask');
    fake.press = () => {
      fake.things = [thing(7, 'Name', { type: 'edit' }), thing(8, 'Apply')];
      return 'asked';
    };
    const answer = await desktops.steps(1, [
      press('Save'),
      { do: 'type', name: 'Name', text: 'Draft', add: false, enter: false },
    ]);
    expect(answer).toContain('All 2 steps were done');
    expect(fake.did).toEqual(['press 1', 'type 7']);
    // One change after Save, one final report.
    expect(calls.mock.calls.filter(([what]) => what === 'read')).toHaveLength(2);
  });

  it('stops between presses if another process takes over the same window number', async () => {
    const { desktops, fake, now } = on();
    now.turn = 1;
    await desktops.open(1, 'Notes');
    fake.press = () => {
      fake.windows = [win({ front: true, pid: 999 })];
      fake.things = [thing(4, 'Apply')];
      return 'asked';
    };
    expect(await desktops.steps(1, [press('Save'), press('Apply')])).toMatch(
      /1 of 2 steps were done.*changed/,
    );
    expect(fake.did).toEqual(['press 1']);
  });

  it('gives the new picture when the old one is from before', async () => {
    const { desktops, fake, now } = on();
    now.turn = 1;
    await desktops.look(1);
    now.turn = 2;
    const seen = await desktops.clickAt(1, 10, 10);
    expect(seen).toMatchObject({ image: 'x', text: expect.stringMatching(/Nothing was clicked/) });
    expect(fake.did).toEqual([]);
    await desktops.clickAt(1, 10, 10);
    expect(fake.did).toHaveLength(1);
  });

  it('never types or presses keys where it has not looked, such as in what the owner writes', async () => {
    const { desktops, fake, now } = on();
    now.turn = 1;
    const type = { do: 'type', text: 'hello', enter: true, add: false, here: true } as const;
    // Nothing is open for it, and it has seen nothing.
    await expect(desktops.open(1, 'nothing like it')).rejects.toThrow(/no app/);
    await expect(desktops.act(1, type)).rejects.toThrow(/what the owner is using/);
    await expect(desktops.act(1, { do: 'key', key: 'Enter' })).rejects.toThrow(/owner is using/);
    expect(fake.did).toEqual([]);
    // It has looked, and then the owner went to another window.
    await desktops.look(1, { screen: true });
    fake.windows = fake.windows.map((w) => ({ ...w, front: !w.front }));
    await expect(desktops.act(1, type)).rejects.toThrow(/Another window is in front/);
    expect(fake.did.filter((d) => !d.startsWith('screen'))).toEqual([]);
    await desktops.look(1, { screen: true });
    await desktops.act(1, type);
    expect(fake.did.filter((d) => !d.startsWith('screen'))).toEqual(['typeHere hello', 'keys 13']);
  });

  it('says where ProjectBot is when no window has it', async () => {
    const { desktops, now } = on();
    now.turn = 1;
    await expect(desktops.open(1, 'ProjectBot')).rejects.toThrow(
      /page at http:\/\/127\.0\.0\.1:5480/,
    );
  });

  it('takes a number and words together, and goes by the words when the number is another thing', async () => {
    const { desktops, fake, now } = on();
    now.turn = 1;
    fake.things = [...fake.things, thing(4, 'Save')];
    await desktops.read(1);
    const steps = (list: unknown[]) =>
      callDesktopTool(desktops, 1, 'desktop_steps', { steps: list });
    await steps([{ do: 'press', n: 4, name: 'save' }]);
    await steps([{ do: 'press', n: 1, name: 'Send' }]);
    expect(fake.did).toEqual(['press 4', 'press 2']);
    await expect(
      steps([
        { do: 'press', n: 1 },
        { do: 'tap', n: 1 },
      ]),
    ).rejects.toThrow(/Step 2 does not fit, and nothing was done/);
    expect(fake.did).toHaveLength(2);
  });

  it('clicks and drags several times in one call, by the picture from before', async () => {
    const { desktops, fake, now } = on();
    now.turn = 1;
    await desktops.look(1, { screen: true });
    const done = await desktops.steps(1, [
      { do: 'click', x: 10, y: 10, how: 'click' },
      { do: 'click', x: 10, y: 10, how: 'click', to: { x: 20, y: 10 } },
    ]);
    expect(done).toMatchObject({ image: 's', text: expect.stringMatching(/All 2 steps/) });
    expect(fake.did.filter((x) => x.startsWith('clickAt'))).toEqual([
      'clickAt -358,42 click screen',
      'clickAt -358,42 click to -318,42 screen',
    ]);
  });
});

describe('the helper', () => {
  it('ends when nobody needs it, but not during a turn or while a question is open', async () => {
    const { desktops, allowed, fake, now, yes } = setup();
    const rest = () => new Promise((r) => setTimeout(r, 2_200));
    await allowed();
    await desktops.act(1, press('Send')).catch(() => undefined);
    now.turn = null;
    await rest();
    expect(fake.closed).toBe(0);
    await yes(false);
    await rest();
    expect(fake.closed).toBe(1);
    // It is not ended again and again.
    await rest();
    expect(fake.closed).toBe(1);
    now.turn = 2;
    await desktops.read(1).catch(() => undefined);
    await rest();
    expect(fake.closed).toBe(1);
  });
});

describe('open and act in one call', () => {
  const open = { do: 'open', app: 'Notes' } as const;
  const run = (desktop: BotDesktops, ...steps: unknown[]) =>
    callDesktopTool(desktop, 1, 'desktop_steps', { steps });

  it('advertises open and acts on the first reading without another model call', async () => {
    const tool = DESKTOP_TOOLS.find((t) => t.name === 'desktop_steps');
    expect(tool?.inputSchema.properties).toMatchObject({
      steps: {
        items: {
          properties: { app: { type: 'string' }, do: { enum: expect.arrayContaining(['open']) } },
        },
      },
    });
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    desktops.begins(1);
    fake.press = () => {
      fake.things = [thing(7, 'Title', { type: 'edit' })];
      return 'asked';
    };
    const [reply] = await run(desktops, open, press('save'), {
      do: 'type',
      name: 'Title',
      text: 'Draft',
    });
    expect(fake.did).toEqual(['press 1', 'type 7']);
    expect(desktops.first(1)?.calls).toBe(1);
    expect(reply).toMatchObject({
      text: expect.stringMatching(/All 3 steps were done[^]*App: Notes[^]*Title/),
    });
  });

  it('checks the whole plan before starting an app or touching a control', async () => {
    const { desktops, now, fake } = setup();
    now.desktop = 'on';
    const calls = vi.spyOn(fake, 'ask');
    for (const bad of [
      [press('Save'), open],
      [open, open],
      [open, press('Save'), { do: 'press', n: 1 }],
      [open, { do: 'type', text: 'Draft' }],
      [open, { do: 'key', key: 'Enter' }],
      [open, { do: 'click', x: 1, y: 2 }],
      [open, { do: 'type', name: 'Title' }],
      [{ do: 'open', app: '  ' }, press('Save')],
      [open, ...Array.from({ length: 20 }, () => press('Save'))],
    ])
      await expect(run(desktops, ...bad)).rejects.toThrow(/nothing was done/i);
    expect(calls).not.toHaveBeenCalled();
  });

  it('does not guess which app, window or control was meant', async () => {
    const { desktops, now, fake } = setup();
    now.desktop = 'on';
    await expect(run(desktops, { ...open, app: 'Not' }, press('Save'))).rejects.toThrow(
      /exact name/,
    );
    fake.windows.push(win({ window: 11, title: 'Another note' }));
    await expect(run(desktops, open, press('Save'))).rejects.toThrow(/one window/);
    fake.windows.pop();
    const [result] = await run(desktops, open, press('Sav'), press('Send'));
    expect(result).toMatchObject({
      text: expect.stringMatching(/1 of 3 steps.*no exact match[^]*Save/),
    });
    fake.things.push(thing(6, 'Save'));
    expect((await run(desktops, open, press('Save')))[0]).toMatchObject({
      text: expect.stringContaining('fits 2 things'),
    });
    expect(fake.did).toEqual([]);
  });

  it('waits for the app grant, then asks about a serious press without running the rest', async () => {
    const { desktops, fake, yes } = setup();
    const work = () => run(desktops, open, press('Send'), press('Save'));
    await expect(work()).rejects.toThrow(/owner is asked/);
    expect(desktops.state(1)?.asked?.kind).toBe('app');
    await yes();
    expect(fake.did).toEqual([]);
    const [reply] = await work();
    expect(reply).toMatchObject({ text: expect.stringMatching(/1 of 3 steps.*owner is asked/) });
    expect(desktops.state(1)?.asked?.kind).toBe('press');
    await yes();
    expect(fake.did).toEqual(['press 2']);
  });

  it('counts opening time against the same deadline and honours Stop during the read', async () => {
    for (const stop of [true, false]) {
      const { desktops, fake, now } = setup();
      now.desktop = 'on';
      const start = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      const ask = fake.ask.bind(fake);
      fake.ask = (what, args) => {
        if (what === 'read') {
          if (stop) desktops.halt(1);
          else clock.mockReturnValue(start + 31_000);
        }
        return ask(what, args);
      };
      try {
        if (stop) await expect(run(desktops, open, press('Save'))).rejects.toThrow(/stopped you/);
        else
          expect((await run(desktops, open, press('Save')))[0]).toMatchObject({
            text: expect.stringContaining('too long'),
          });
        expect(fake.did).toEqual([]);
      } finally {
        clock.mockRestore();
      }
    }
  });
});

describe('acting', () => {
  it('stops the entire fast batch after a lost reply or uncertain invocation', async () => {
    for (const response of ['unsure', 'slow', 'lost', 'timeout']) {
      const { desktops, fake, now } = setup();
      now.desktop = 'on';
      await desktops.open(1, 'Notes');
      fake.press = () => {
        if (response === 'lost') throw new Error('helper exited');
        if (response === 'timeout') throw new Refused('slow');
        return response;
      };
      const progress = { finish: true, completed: 0 };
      await expect(
        callDesktopTool(
          desktops,
          1,
          'desktop_steps',
          { steps: [press('Save'), press('Send')] },
          progress,
        ),
      ).rejects.toThrow(/not confirm|not said|took too long/);
      expect(progress.completed).toBe(0);
      expect(fake.did).toEqual(['press 1']);
    }
  });
  it('can finish a confirmed action without a final scan and forgets its old numbers', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    await desktops.open(1, 'Notes');
    const calls = vi.spyOn(fake, 'ask');
    const progress = { finish: true, completed: 0 };
    await callDesktopTool(desktops, 1, 'desktop_press', { name: 'Save' }, progress);
    expect(progress.completed).toBe(1);
    expect(calls.mock.calls.map(([what]) => what)).toEqual(['windows', 'press']);
    expect(fake.did).toEqual(['press 1']);
    await expect(desktops.act(1, { do: 'press', n: 1 })).rejects.toThrow(/no \[1\]/);
    await expect(
      callDesktopTool(desktops, 1, 'desktop_press', { n: 1, finish: true }),
    ).rejects.toThrow();
    expect(fake.did).toHaveLength(1);
  });

  it.each(['window', 'screen'])(
    'skips the unused picture after a final %s click',
    async (where) => {
      const { desktops, fake, now } = setup();
      now.desktop = 'on';
      await desktops.open(1, 'Notes');
      await desktops.look(1, where === 'screen' ? { screen: true } : {});
      const calls = vi.spyOn(fake, 'ask');
      const progress = { finish: true, completed: 0 };
      const result = await callDesktopTool(
        desktops,
        1,
        'desktop_click_at',
        { x: 10, y: 10 },
        progress,
      );
      expect(result).toEqual([{ type: 'text', text: 'Done.' }]);
      expect(progress.completed).toBe(1);
      const commands = calls.mock.calls.map(([what]) => what);
      expect(commands).toEqual(where === 'screen' ? ['clickAt'] : ['windows', 'at', 'clickAt']);
      // Coordinates from the previous task cannot be used again.
      progress.completed = 0;
      const stale = await callDesktopTool(
        desktops,
        1,
        'desktop_click_at',
        { x: 10, y: 10 },
        progress,
      );
      expect(stale[0]).toMatchObject({ text: expect.stringContaining('Nothing was clicked') });
      expect(progress.completed).toBe(0);
      expect(fake.did.filter((what) => what.startsWith('clickAt'))).toHaveLength(1);
    },
  );

  it.each([1, 2])('leaves the next picture to Fast control after %i clicks', async (count) => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    await desktops.open(1, 'Notes');
    await desktops.look(1, {});
    const calls = vi.spyOn(fake, 'ask');
    const progress = { finish: false, completed: 0 };
    const point = { x: 10, y: 10 };
    const click = { do: 'click', ...point };
    const reply = await callDesktopTool(
      desktops,
      1,
      count === 1 ? 'desktop_click_at' : 'desktop_steps',
      count === 1 ? point : { steps: [click, click] },
      progress,
    );
    expect(progress.completed).toBe(count);
    expect(reply).toEqual([{ type: 'text', text: expect.any(String) }]);
    expect(calls.mock.calls.map(([what]) => what)).not.toContain('picture');
    // A fresh reading can supply new controls without ever needing a picture.
    fake.things = [thing(7, 'Playback')];
    expect(await desktops.read(1)).toContain('Playback');
    const stale = await desktops.clickAt(1, point.x, point.y);
    expect(stale.text).toContain('Nothing was clicked');
    expect(fake.did.filter((what) => what.startsWith('clickAt'))).toHaveLength(count);
    expect(calls.mock.calls.filter(([what]) => what === 'picture')).toHaveLength(1);
  });

  it('waits between clicks but returns as soon as Windows confirms the last one', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    await desktops.open(1, 'Notes');
    await desktops.look(1, {});
    const click = { do: 'click', x: 10, y: 10 };
    const progress = { finish: true, completed: 0 };
    vi.useFakeTimers();
    try {
      const result = callDesktopTool(
        desktops,
        1,
        'desktop_steps',
        { steps: [click, click] },
        progress,
      );
      await vi.advanceTimersByTimeAsync(39);
      expect(fake.did).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.did).toHaveLength(2);
      expect(progress.completed).toBe(2);
      expect(await result).toEqual([{ type: 'text', text: 'All 2 steps were done.' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('still waits for a change between steps, even when the last step needs no scan', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    await desktops.open(1, 'Notes');
    const calls = vi.spyOn(fake, 'ask');
    fake.press = () => {
      fake.things = [thing(6, 'Close')];
      return 'asked';
    };
    const progress = { finish: true, completed: 0 };
    await callDesktopTool(
      desktops,
      1,
      'desktop_steps',
      { steps: [press('Save'), press('Close')] },
      progress,
    );
    expect(progress.completed).toBe(2);
    expect(fake.did).toEqual(['press 1', 'press 6']);
    expect(calls.mock.calls.filter(([what]) => what === 'read')).toHaveLength(1);
    expect(calls.mock.calls.filter(([what]) => what === 'windows')).toHaveLength(2);
  });

  it('passes the full fresh window to the next decision and reports only completed steps', async () => {
    const { desktops, fake, now } = setup();
    now.desktop = 'on';
    await desktops.open(1, 'Notes');
    fake.press = () => {
      fake.things = [...fake.things, thing(9, 'Saved', { type: 'text', usable: false })];
      return 'asked';
    };
    const first = { finish: false, completed: 0 };
    await callDesktopTool(desktops, 1, 'desktop_press', { name: 'Save' }, first);
    expect(first).toMatchObject({
      completed: 1,
      reading: expect.stringMatching(/App: Notes[^]*Subject[^]*Saved/),
    });
    const second = { finish: true, completed: 0 };
    await callDesktopTool(
      desktops,
      1,
      'desktop_steps',
      { steps: [press('Save'), press('Missing')] },
      second,
    );
    expect(second).toMatchObject({ completed: 1, reading: expect.stringContaining('Saved') });
    expect(fake.did).toEqual(['press 1', 'press 1']);
  });

  it('reads the window at once for fast control instead of waiting for the app to settle', async () => {
    const fake = new Fake();
    const desktops: BotDesktops = new BotDesktops({
      hands: fake,
      rules: () => ({ desktop: 'on', serious: 'ask' }),
      turn: () => 1,
      resume: () => undefined,
      stop: () => undefined,
      waits: { open: 50, settle: 5_000, idle: 0 },
      address: () => 'http://127.0.0.1:5480',
    });
    made.push(desktops);
    await desktops.open(1, 'Notes');
    fake.press = () => {
      fake.things = [...fake.things, thing(9, 'Saved', { type: 'text', usable: false })];
      return 'asked';
    };
    vi.useFakeTimers();
    try {
      const changed = { finish: false, completed: 0 };
      await callDesktopTool(desktops, 1, 'desktop_press', { name: 'Save' }, changed);
      expect(changed).toMatchObject({
        completed: 1,
        reading: expect.stringContaining('Saved'),
      });
      fake.press = () => 'asked';
      const same = { finish: false, completed: 0 };
      let settled = false;
      const pending = callDesktopTool(desktops, 1, 'desktop_press', { name: 'Save' }, same);
      void pending.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(9_999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      await pending;
      expect(same.completed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the window at once after a fast control click instead of waiting for the app to settle', async () => {
    const fake = new Fake();
    const desktops: BotDesktops = new BotDesktops({
      hands: fake,
      rules: () => ({ desktop: 'on', serious: 'ask' }),
      turn: () => 1,
      resume: () => undefined,
      stop: () => undefined,
      waits: { open: 50, settle: 5_000, idle: 0 },
      address: () => 'http://127.0.0.1:5480',
    });
    made.push(desktops);
    await desktops.open(1, 'Notes');
    await desktops.look(1, {});
    const ask = fake.ask.bind(fake);
    vi.spyOn(fake, 'ask').mockImplementation(async (what, args) => {
      const out = await ask(what, args);
      if (what === 'clickAt')
        fake.things = [...fake.things, thing(9, 'Played', { type: 'text', usable: false })];
      return out;
    });
    vi.useFakeTimers();
    try {
      const progress = { finish: false, completed: 0 };
      await callDesktopTool(desktops, 1, 'desktop_click_at', { x: 10, y: 10 }, progress);
      expect(progress).toMatchObject({
        completed: 1,
        reading: expect.stringContaining('Played'),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('cannot finish a press awaiting approval or a click with an old picture', async () => {
    const { desktops, fake, now, allowed } = setup();
    await allowed();
    const progress = { finish: true, completed: 0 };
    await expect(
      callDesktopTool(desktops, 1, 'desktop_press', { name: 'Send' }, progress),
    ).rejects.toThrow(/owner is asked/);
    expect(progress.completed).toBe(0);
    expect(desktops.state(1)?.asked?.kind).toBe('press');
    now.turn = null;
    now.desktop = 'on';
    const reply = await callDesktopTool(desktops, 2, 'desktop_click_at', { x: 1, y: 2 }, progress);
    expect(reply[0]).toMatchObject({ text: expect.stringContaining('Nothing was clicked') });
    expect(progress.completed).toBe(0);
    expect(fake.did.some((what) => what.startsWith('clickAt'))).toBe(false);
  });

  it('says so when an app does not confirm a press, and does not press again', async () => {
    const { desktops, allowed, fake } = setup();
    await allowed();
    fake.press = () => 'unsure';
    await expect(desktops.act(1, press('Save'))).rejects.toThrow(/do not press it again/);
    expect(fake.did).toEqual(['press 1']);
  });

  it('turns a refusal of the helper into words', async () => {
    const { desktops, allowed, fake } = setup();
    await allowed();
    fake.press = () => {
      throw new Refused('owner-busy');
    };
    await expect(desktops.act(1, press('Save'))).rejects.toThrow(/they come first/);
  });

  it('counts a position in the picture up to the size of the window', async () => {
    const { desktops, allowed, yes, fake } = setup();
    await allowed();
    await expect(desktops.clickAt(1, 50, 20)).rejects.toThrow(/desktop_look first/);
    await desktops.look(1);
    await expect(desktops.clickAt(1, 50, 20)).rejects.toThrow(/nothing says what is there/);
    await yes();
    expect(fake.did).toEqual(['clickAt 101,41 click']);
    await desktops.look(1);
    await desktops.clickAt(1, 60, 20);
    expect(fake.did).toHaveLength(2);
    // Something with words of its own still asks.
    await expect(desktops.clickAt(1, 1, 1)).rejects.toThrow(/“Send”/);
  });

  it('has one bot at a time', async () => {
    const { desktops, allowed } = setup();
    await allowed();
    await expect(desktops.open(2, 'Notes')).rejects.toThrow(/Another bot/);
  });

  it('tells only what changed after the first look', async () => {
    const { desktops, allowed, fake } = setup();
    expect(await allowed()).toContain('- [1] button "Save"');
    fake.things = [...fake.things, thing(9, 'Saved', { type: 'text', usable: false })];
    const said = await desktops.act(1, press('Save'));
    expect(said).toContain('now: - text "Saved"');
    expect(said).not.toContain('Subject');
  });
});
