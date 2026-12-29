// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { type BotRules, type BrowserProfile, DEFAULT_RULES } from '../../../shared/team';
import { RulesFields } from './BotRules';
import { teamApi } from './teamApi';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('makes a browser profile where a bot gets it, and does not let Save pass over a typed name', async () => {
  const profiles: BrowserProfile[] = [
    { id: null, name: '', usedBy: ['Iris'] },
    { id: 4, name: 'Shop account', usedBy: ['Atlas', 'Forge'] },
  ];
  vi.spyOn(teamApi, 'browsers').mockImplementation(async () => [...profiles]);
  const add = vi.spyOn(teamApi, 'addBrowserProfile').mockImplementation(async (_, name) => {
    const made = { id: 5, name, usedBy: [] };
    profiles.push(made);
    return made;
  });
  let now: BotRules = DEFAULT_RULES;
  const submitted = vi.fn((e: Event) => e.preventDefault());
  function Form() {
    const [rules, setRules] = useState(now);
    now = rules;
    return (
      <form aria-label="bot" onSubmit={(e) => submitted(e.nativeEvent)}>
        <RulesFields projectId={3} rules={rules} others={[]} onChange={setRules} />
      </form>
    );
  }
  render(<Form />);
  const choose = async (name: RegExp) => {
    fireEvent.click(screen.getByRole('button', { name: /^Signed in to websites/ }));
    fireEvent.click((await screen.findByRole('option', { name })).querySelector('button')!);
  };
  await waitFor(() => expect(teamApi.browsers).toHaveBeenCalled());
  await choose(/Shop account.*Used by Atlas, Forge/);
  expect(now.signIns).toBe(4);
  await choose(/A new profile/);
  const name = screen.getByLabelText<HTMLInputElement>('Name of the profile');
  fireEvent.change(name, { target: { value: 'Mail' } });
  expect(name.form!.checkValidity()).toBe(false);
  fireEvent.keyDown(name, { key: 'Enter' });
  await waitFor(() => expect(now.signIns).toBe(5));
  expect(add).toHaveBeenCalledWith(3, 'Mail');
  expect(submitted).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Name of the profile')).toBeNull();
  expect(screen.getByRole('button', { name: 'Signed in to websites' }).textContent).toContain(
    'Mail',
  );
});

it('keeps secondary teamwork guardrails inside a collapsible section', () => {
  vi.spyOn(teamApi, 'browsers').mockResolvedValue([]);
  render(<RulesFields projectId={3} rules={DEFAULT_RULES} others={[]} onChange={vi.fn()} />);
  const summary = screen.getByText('More teamwork rules');
  const details = summary.closest('details')!;
  expect(details.open).toBe(false);
  fireEvent.click(summary);
  expect(screen.getByText('What the other bot gets')).toBeTruthy();
  expect(screen.getByText('Stop and tell me after')).toBeTruthy();
});
