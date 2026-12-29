// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { installKeepWriting } from './keepWriting';

let stop: () => void;
let dialog: HTMLDialogElement;
beforeEach(() => {
  stop = installKeepWriting();
  document.body.innerHTML =
    '<dialog><input type="text" value="Atlas"><input type="search"><textarea></textarea></dialog>';
  dialog = document.querySelector('dialog')!;
});
afterEach(() => stop());

/** True: the browser would close it. */
const escape = () => dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
const write = (selector: string, text: string) => {
  const field = dialog.querySelector<HTMLInputElement>(selector)!;
  field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  field.value = text;
};

it('keeps a form with something written once, and closes it the second time', () => {
  write('textarea', 'Build what I ask for');
  expect(escape()).toBe(false);
  expect(dialog.querySelector('[role=alert]')?.textContent).toContain('Press again');
  expect(escape()).toBe(true);
});

it('closes at once when nothing much was written, or only searched for', () => {
  write('textarea', '');
  write('[type=text]', 'Atlas');
  write('[type=search]', 'a long search for something');
  expect(escape()).toBe(true);
});

it('starts anew when the same dialog is opened again', () => {
  write('textarea', 'Build what I ask for');
  dialog.dispatchEvent(new Event('close'));
  expect(escape()).toBe(true);
});
