import { expect, it } from 'vitest';
import { appCalled, opensFirst, plainRequest } from './plain.js';

it('knows a plain request, with what people say around it', () => {
  for (const [said, is] of [
    ['Open Calculator.', { do: 'open', app: 'calculator' }],
    ['Okay, can you open the Calculator app for me please?', { do: 'open', app: 'calculator' }],
    ['Scroll down a bit more.', { do: 'scroll', direction: 'down' }],
    ['Copy that.', { do: 'key', key: 'Ctrl+C' }],
    ['Now paste it here', { do: 'key', key: 'Ctrl+V' }],
    ['Press enter.', { do: 'key', key: 'Enter' }],
    ['Press page down', { do: 'key', key: 'Pagedown' }],
    ['Go back.', { do: 'key', key: 'Alt+Left', browser: true }],
    ['Click the Save button.', { do: 'press', name: 'save' }],
  ] as const)
    expect(plainRequest(said), said).toEqual(is);
});

it('leaves everything else to the bot', () => {
  for (const said of [
    'Open Calculator and work out 48 times 7.',
    'Do not open Calculator.',
    'Open the file from yesterday.',
    'Open my bank website.',
    'Click the second one in the list.',
    'Scroll down until you see the prices.',
    'Copy this to a new sheet.',
    'Save it as a PDF.',
    'What is on my screen?',
    'Delete it.',
    'Yes.',
    '',
  ])
    expect(plainRequest(said), said).toBeNull();
});

it('hears the app while the sentence goes on', () => {
  expect(opensFirst('Open Calculator and')).toBe('calculator');
  expect(opensFirst('Okay, open Notepad, then write')).toBe('notepad');
  for (const said of ['Open Calculator', 'Open', 'Do not open Calculator and', 'Open the file in'])
    expect(opensFirst(said), said).toBeNull();
});

it('takes an app only when there is one of that name', () => {
  const all = ['Calculator', 'Google Chrome', 'Chrome Remote Desktop', 'Notepad', 'Notepad++'];
  expect(appCalled('calculator', [], all)).toBe('Calculator');
  expect(appCalled('notepad', [], all)).toBe('Notepad');
  expect(appCalled('chrome', [], all)).toBeNull();
  expect(appCalled('chrome', ['Google Chrome'], all)).toBe('Google Chrome');
  expect(appCalled('calc', [], all)).toBeNull();
});

it('knows an app by its sound, when only one sounds like it', () => {
  const all = ['Grok', 'PyCharm', 'DaVinci Resolve', 'Paint', 'Spotify', 'Obsidian', 'Slack'];
  expect(appCalled('grock', [], all)).toBe('Grok');
  expect(appCalled('pi charm', [], all)).toBe('PyCharm');
  expect(appCalled('devincy resolve', [], all)).toBe('DaVinci Resolve');
  // Another word, or too short to be sure.
  for (const other of ['print', 'pain', 'spot', 'ok']) expect(appCalled(other, [], all)).toBeNull();
  expect(appCalled('slick', [], [...all, 'Slick'])).toBe('Slick');
  expect(appCalled('sleek', [], [...all, 'Slick'])).toBeNull();
});
