// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Skill } from '../../../shared/skills';
import { Composer } from './Conversation';
import { teamApi } from './teamApi';

const skill = (id: number, name: string, usedBy: Skill['usedBy'] = 'all'): Skill => ({
  id,
  name,
  when: `For ${name}`,
  steps: 'x',
  usedBy,
});
const onSend = vi.fn(async () => undefined);
beforeEach(() => {
  vi.spyOn(teamApi, 'skills').mockResolvedValue([
    skill(1, 'Fix a bug'),
    skill(2, 'Plain words'),
    skill(3, 'Release', [8]),
  ]);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  onSend.mockClear();
  vi.restoreAllMocks();
});
const show = (bots = [7]) => {
  render(
    <MemoryRouter>
      <Composer threadId={5} name="Atlas" projectId={1} bots={bots} idea={null} onSend={onSend} />
    </MemoryRouter>,
  );
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Atlas' });
};
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const names = () =>
  screen.queryAllByRole('option').map((o) => o.querySelector('strong')!.textContent);

it('lists what this bot may use after a slash, and writes it out in words', async () => {
  const box = show();
  type(box, 'and/or');
  expect(teamApi.skills).not.toHaveBeenCalled();
  type(box, '/');
  await waitFor(() => expect(names()).toEqual(['Fix a bug', 'Plain words']));
  fireEvent.keyDown(box, { key: 'ArrowDown' });
  expect(screen.getByRole('option', { selected: true }).textContent).toContain('Plain words');
  expect(box.getAttribute('aria-activedescendant')).toBe(
    screen.getByRole('option', { selected: true }).id,
  );
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(box.value).toBe('Use the skill “Plain words”. ');
  expect(onSend).not.toHaveBeenCalled();
  expect(names()).toEqual([]);
  type(box, '/BU');
  expect(names()).toEqual(['Fix a bug']);
  fireEvent.click(screen.getByRole('option'));
  expect(box.value).toBe('Use the skill “Fix a bug”. ');
});

it('leaves everything else that begins with a slash alone', async () => {
  const box = show();
  type(box, '/');
  await waitFor(() => expect(names()).toHaveLength(2));
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(names()).toEqual([]);
  expect(box.value).toBe('/');
  type(box, '/etc/hosts is wrong');
  fireEvent.keyDown(box, { key: 'Enter' });
  await waitFor(() =>
    expect(onSend).toHaveBeenCalledWith('/etc/hosts is wrong', [], expect.any(String)),
  );
});

it('offers a channel only what everyone who gets the message may use, and says when there is nothing', async () => {
  const box = show([7, 8]);
  type(box, '/');
  await waitFor(() => expect(names()).toEqual(['Fix a bug', 'Plain words']));
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.mocked(teamApi.skills).mockResolvedValue([]);
  type(show(), '/');
  expect((await screen.findByRole('link', { name: 'Add one' })).getAttribute('href')).toBe(
    '/marketplace?tab=skills',
  );
});
