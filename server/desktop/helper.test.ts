import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { DeskWindow, Startable } from './apps.js';
import { buildProgram, canBuild, Helper, type Hands } from './helper.js';
import { BotDesktops } from './service.js';

// The real helper on a real window, a small app of our own (fixture.cs). It needs a desktop somebody is signed in to.
const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-desk-'));
const possible = canBuild() && !process.env.CI;

describe.skipIf(!possible)('desktop control on a real window', () => {
  let file = '';
  let helper: Helper;
  let app: ChildProcess | null = null;
  let desktops: BotDesktops;
  const told: string[] = [];
  let turn: number | null = 1;
  let stops = 0;

  beforeAll(async () => {
    [file] = await Promise.all([buildProgram(path.resolve('server/desktop/fixture.cs'), dir)]);
    helper = new Helper(path.resolve('scripts/desktop-helper.cs'), dir, () => void stops++);
  }, 60_000);
  afterEach(() => {
    app?.kill();
    app = null;
    desktops?.close();
  });
  afterAll(async () => {
    helper?.close();
    await new Promise((r) => setTimeout(r, 500));
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows can hold a program for a while after it ended. The folder of all tests is removed later.
    }
  });

  /** Only our own window is seen, whatever else is open on this computer. */
  const hands = (): Hands => ({
    ask: async <T>(what: string, args?: Record<string, unknown>) => {
      if (what === 'startable') return [{ name: 'Desk test', id: 'x', target: file }] as T;
      const answer = await helper.ask<unknown>(what, args);
      return (
        what === 'windows'
          ? (answer as DeskWindow[]).filter((w) => w.path.toLowerCase() === file.toLowerCase())
          : answer
      ) as T;
    },
    stop: () => helper.stop(),
    close: () => undefined,
  });
  let rule: 'ask' | 'on' = 'ask';
  const begin = async (mode = '') => {
    told.length = 0;
    rule = 'ask';
    turn = 1;
    app = spawn(file, [mode], { stdio: 'ignore' });
    desktops = new BotDesktops({
      hands: hands(),
      rules: () => ({ desktop: rule, serious: 'ask' }),
      turn: () => turn,
      resume: (_, words) => void told.push(words),
      stop: () => undefined,
    });
    for (let i = 0; i < 100; i++) {
      const all = await helper.ask<DeskWindow[]>('windows');
      if (all.some((w) => w.pid === app!.pid && w.title === 'Desk test')) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await expect(desktops.open(1, 'desk test')).rejects.toThrow(/owner is asked/);
    await desktops.allow(1, desktops.state(1)!.asked!.id, true);
    return desktops.open(1, 'desk test');
  };

  it('reads a window, presses, types, and never touches the password', async () => {
    const page = await begin();
    expect(page).toMatch(/- \[\d+\] button "Add"/);
    expect(page).toMatch(/- \[\d+\] button "Details"/);
    expect(page).toContain('"Not now" (off)');
    expect(page).toContain('(password, for the owner)');
    expect(page).not.toContain('hunter2');
    expect(await desktops.act(1, { do: 'press', name: 'Add' })).toContain('Added 1');
    const typed = await desktops.steps(1, [
      { do: 'type', name: 'Name', text: 'Zoë 🌱', enter: false, add: false },
      { do: 'press', name: 'Add' },
    ]);
    expect(typed).toContain('Zoë 🌱');
    expect(typed).toContain('Added 2');
    await expect(
      desktops.act(1, { do: 'type', name: 'Secret', text: 'x', enter: false, add: false }),
    ).rejects.toThrow(/password field/);
    const size = (text: string) =>
      desktops.act(1, { do: 'type', name: 'Size', text, enter: false, add: false });
    expect(await size('Large')).toMatch(/combobox "Size": Large[^]*Size Large/);
    await expect(size('Huge')).rejects.toThrow(/no entry/);
    await expect(desktops.look(1)).rejects.toThrow(/password field/);
    await expect(desktops.act(1, { do: 'press', name: 'Not now' })).rejects.toThrow(
      /cannot be used/,
    );
  });

  it('fills in a password and takes a picture once Screen Use is on', async () => {
    await begin();
    rule = 'on';
    expect(await desktops.open(1, 'desk test')).toMatch(
      /\[\d+\] edit "Secret" \(password field, hidden/,
    );
    const typed = await desktops.act(1, {
      do: 'type',
      name: 'Secret',
      text: 'open sesame',
      enter: false,
      add: false,
    });
    expect(typed).toContain('Secret of 11');
    expect(typed).not.toContain('sesame');
    expect((await desktops.look(1)).image.length).toBeGreaterThan(1_000);
  });

  it('asks before what deletes, and before a plain Yes under a question about sending', async () => {
    await begin();
    await expect(desktops.act(1, { do: 'press', name: 'Delete all' })).rejects.toThrow(
      /owner is asked/,
    );
    expect(await desktops.read(1, 'Deleted')).toContain('Nothing here');
    await desktops.allow(1, desktops.state(1)!.asked!.id, true);
    expect(told.at(-1)).toMatch(/^Yes\. It has been pressed/);
    expect(await desktops.read(1)).toContain('Deleted');
    // The dialog keeps the button from answering. It is pressed once, and its window is read with the app's.
    const asked = await desktops
      .act(1, { do: 'press', name: 'Ask' })
      .catch((e: Error) => e.message);
    expect(asked).toMatch(/Send the report|has not said/);
    expect(await desktops.read(1)).toContain('Send the report to everybody?');
    await expect(desktops.act(1, { do: 'press', name: 'Yes' })).rejects.toThrow(/owner is asked/);
    await desktops.allow(1, desktops.state(1)!.asked!.id, false);
    expect(told.at(-1)).toBe('No, do not press that.');
    // A busy computer may not confirm it in time. So it looks, and presses again only while the dialog is there.
    let page = '';
    for (let i = 0; i < 4 && !page.includes('Answered No'); i++) {
      if (!i || page.includes('Send the report'))
        await desktops.act(1, { do: 'press', name: 'No' }).catch(() => undefined);
      page = await desktops.read(1);
    }
    expect(page).toContain('Answered No');
  });

  it('takes a picture of this window and clicks where the picture says', async () => {
    await begin('open');
    const { image, text } = await desktops.look(1);
    expect(Buffer.from(image, 'base64').subarray(0, 2).toString('hex')).toBe('ffd8');
    const [, w, h] = /(\d+) pixels wide and (\d+) high/.exec(text)!.map(Number);
    // The blue area: about a quarter from the left, two thirds down.
    await expect(desktops.clickAt(1, Math.round(w! * 0.22), Math.round(h! * 0.68))).rejects.toThrow(
      /owner is asked/,
    );
    await desktops.allow(1, desktops.state(1)!.asked!.id, true);
    const said = told.at(-1)!;
    // With the owner's hand on the mouse, or another window on top, it must not click. That is right too.
    if (said.startsWith('Yes. ')) expect(await desktops.read(1)).toMatch(/Drawn \d+,\d+/);
    else expect(said).toMatch(/they come first|lies over|to the front/);
  });

  it('uses the whole screen: right click, double click, drag and typing where the cursor is', async (test) => {
    await begin('open');
    rule = 'on';
    await desktops.open(1, 'desk test');
    // The owner may be at the mouse, or have another window there: then nothing is clicked, which is right.
    const sure = <T>(work: Promise<T>) =>
      work.catch((e: Error) => {
        if (/they come first|lies over|to the front/.test(e.message)) test.skip(e.message);
        throw e;
      });
    const { width, fullWidth } = await helper.ask<{ width: number; fullWidth: number }>('screen', {
      most: 1000,
      free: true,
    });
    expect(width).toBe(1000);
    expect(fullWidth).toBeGreaterThan(1000);
    // Before each click on the bare screen it is made sure that our own window lies there.
    const [w] = await hands().ask<DeskWindow[]>('windows');
    const mine = { window: w!.window, pid: w!.pid, free: true };
    const page = await helper.ask<{ left: number; top: number }>('read', mine);
    const picture = await helper.ask<{ fullWidth: number; fullHeight: number }>('picture', {
      ...mine,
      most: 2000,
    });
    const spot = {
      x: Math.round(picture.fullWidth * 0.12),
      y: Math.round(picture.fullHeight * 0.68),
    };
    const refused = (e: Error) => {
      if (/owner-busy|covered|not-front/.test(e.message)) test.skip(e.message);
      throw e;
    };
    const click = async (more: object) => {
      await helper.ask('clickAt', { ...mine, ...picture, ...spot, how: 'hover' }).catch(refused);
      await helper
        .ask('clickAt', { free: true, x: page.left + spot.x, y: page.top + spot.y, ...more })
        .catch(refused);
      return desktops.read(1);
    };
    expect(await click({ how: 'right' })).toMatch(/Right \d+,\d+/);
    expect(await click({ how: 'double' })).toContain('Twice');
    expect(await click({ toX: page.left + spot.x + 100, toY: page.top + spot.y + 10 })).toMatch(
      /Dragged \d+,\d+ to \d+,\d+/,
    );
    const typed = await sure(
      desktops
        .act(1, { do: 'type', name: 'Name', text: 'a', enter: false, add: false })
        .then(() => desktops.act(1, { do: 'press', name: 'Name' }))
        .then(() => desktops.act(1, { do: 'key', key: 'Ctrl+End' }))
        .then(() =>
          desktops.act(1, { do: 'type', text: 'bc', enter: false, add: false, here: true }),
        ),
    );
    expect(typed).toMatch(/"Name": abc/);
    // Without everything, there is no screen to click on.
    await expect(helper.ask('clickAt', { x: 1, y: 1 })).rejects.toThrow(/gone/);
  });

  it('hears Esc twice, also after it was started again, and not when the bot pressed it', async (test) => {
    await begin('open');
    const [w] = (await hands().ask<DeskWindow[]>('windows')).filter((x) => x.title === 'Desk test');
    const esc = (by: Helper) =>
      by.ask('keys', { window: w!.window, pid: w!.pid, keys: [0x1b] }).catch((e: Error) => {
        // Somebody works on this computer, or its window cannot come to the front: no fault of the program.
        if (/owner-busy|not-front/.test(e.message)) test.skip(e.message);
        throw e;
      });
    const heard = async () => {
      for (let i = 0; i < 20 && !stops; i++) await new Promise((r) => setTimeout(r, 50));
      return stops;
    };
    /** Twice means within 0.7 seconds, which a busy computer does not always manage. */
    const twice = async (by: Helper) => {
      for (let i = 0; i < 8; i++) {
        await esc(by);
        const at = Date.now();
        await esc(by);
        if (Date.now() - at < 500) return;
        await new Promise((r) => setTimeout(r, 800));
      }
      throw new Error('This computer is too busy to press Esc twice');
    };
    await helper.ask('watch', { on: true });
    await twice(helper);
    expect(await heard()).toBe(0);
    // Another program's keys are to this one what the owner's are.
    const other = new Helper(path.resolve('scripts/desktop-helper.cs'), dir, () => undefined);
    try {
      await other.ask('windows');
      await new Promise((r) => setTimeout(r, 800));
      await twice(other);
      expect(await heard()).toBeGreaterThan(0);
      stops = 0;
      helper.close();
      await helper.ask('windows');
      await new Promise((r) => setTimeout(r, 800));
      await twice(other);
      expect(await heard()).toBeGreaterThan(0);
    } finally {
      other.close();
      await helper.ask('watch', { on: false });
    }
  });

  it('knows real apps by what is in the window', async () => {
    const all = await helper.ask<Startable[]>('startable');
    expect(all.length).toBeGreaterThan(5);
    for (const w of await helper.ask<DeskWindow[]>('windows'))
      expect(w.path.toLowerCase()).not.toContain('applicationframehost');
  });
});
