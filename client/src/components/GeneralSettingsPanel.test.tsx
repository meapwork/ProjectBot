// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import { readComposerPrefs } from '../composerPrefs';
import { readChatTextSize } from '../chatText';
import { readThemePreference } from '../theme';
import { GeneralSettingsPanel } from './GeneralSettingsPanel';

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'saveTheme').mockResolvedValue({ theme: 'dark' });
  window.matchMedia ??= (() =>
    ({
      matches: false,
      media: '',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('updates theme and composer input preferences from grouped settings cards', async () => {
  render(<GeneralSettingsPanel />);

  const spellSwitch = screen.getByRole('switch', {
    name: 'Check spelling while typing',
  }) as HTMLInputElement;
  const ctrlSwitch = screen.getByRole('switch', {
    name: /Send message with .* Enter/,
  }) as HTMLInputElement;

  expect(spellSwitch.checked).toBe(true);
  expect(ctrlSwitch.checked).toBe(false);

  fireEvent.click(spellSwitch);
  fireEvent.click(ctrlSwitch);
  expect(readComposerPrefs()).toEqual({ spellCheck: false, ctrlEnterSend: true });

  fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Dark' }));
  await waitFor(() => expect(readThemePreference()).toBe('dark'));
  expect(api.saveTheme).toHaveBeenCalledWith('dark');
});

it('changes the chat text size on this device and clears it back to Medium', async () => {
  render(<GeneralSettingsPanel />);
  expect(document.documentElement.dataset.chatText).toBeUndefined();

  fireEvent.click(screen.getByRole('button', { name: 'Chat text size' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Large' }));
  expect(readChatTextSize()).toBe('large');
  expect(document.documentElement.dataset.chatText).toBe('large');

  fireEvent.click(screen.getByRole('button', { name: 'Chat text size' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Medium' }));
  expect(readChatTextSize()).toBe('medium');
  expect(document.documentElement.dataset.chatText).toBeUndefined();
});
