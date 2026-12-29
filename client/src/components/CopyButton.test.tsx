// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderText } from './SessionChat';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('copies a block of code as it is, also on a page without the clipboard', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const { rerender } = render(<div>{renderText('Run this:\n```sh\nnpm test\n```')}</div>);
  expect(document.querySelector('.chat-code-lang')?.textContent).toBe('sh');
  const button = screen.getByRole('button', { name: 'Copy code' });
  fireEvent.click(button);
  await screen.findByText('Copied');
  expect(writeText).toHaveBeenCalledWith('npm test');

  vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
  let taken = '';
  document.execCommand = vi.fn(() => {
    taken = (document.activeElement as HTMLTextAreaElement).value;
    return false;
  });
  button.focus();
  fireEvent.click(button);
  await screen.findByText('Could not copy');
  expect(taken).toBe('npm test');
  expect(document.activeElement).toBe(button);

  rerender(<div>{renderText('```\nplain line\n```')}</div>);
  expect(document.querySelector('.chat-code-lang')?.textContent).toBe('Code');
});
