// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { type BotRules, type BrowserProfile, DEFAULT_RULES } from '../../../shared/team';
import type { LinkChoices } from '../../../shared/teamLinks';
import * as remote from '../remote';
import { RulesDialog, RulesFields } from './BotRules';
import { teamApi } from './teamApi';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function projectRules(away = false) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  const form: LinkChoices = {
    revision: 'version one',
    rules: { ...DEFAULT_RULES, confirm: true },
    links: [],
    projects: [
      { id: 1, name: 'Shop', bots: [{ id: 10, name: 'Atlas' }] },
      { id: 2, name: 'Studio', bots: [{ id: 20, name: 'Atlas' }] },
      { id: 3, name: 'Studio', bots: [{ id: 30, name: 'All bots' }] },
    ],
  };
  vi.spyOn(remote, 'isRemoteClient').mockReturnValue(away);
  vi.spyOn(teamApi, 'browsers').mockResolvedValue([]);
  vi.spyOn(teamApi, 'defaults').mockResolvedValue({
    projects: [],
    customBots: 0,
    customSubagents: 0,
    bot: null,
    subagent: null,
    effectiveBot: null,
    effectiveSubagent: null,
  });
  vi.spyOn(teamApi, 'rules').mockResolvedValue(DEFAULT_RULES);
  vi.spyOn(teamApi, 'setRules').mockResolvedValue(DEFAULT_RULES);
  vi.spyOn(teamApi, 'projectLinks').mockResolvedValue(form);
  vi.spyOn(teamApi, 'setProjectLinks').mockResolvedValue(form);
  render(<RulesDialog projectId={1} onClose={vi.fn()} />);
  return form;
}

async function chooseLink(label: string, name: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: label }));
  fireEvent.click((await screen.findByRole('option', { name })).querySelector('button')!);
}

it('requires both link ends, clears the old bot when changing project and saves the original revision', async () => {
  const form = projectRules();
  fireEvent.click(await screen.findByText('Links to other projects'));
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
  fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
  expect(save.disabled).toBe(true);
  await chooseLink('Other project', /Studio \(#2\)/);
  await chooseLink('Bots in Shop', /Atlas/);
  expect(save.disabled).toBe(true);
  await chooseLink('Bots in Studio (#2)', /Atlas/);
  expect(save.disabled).toBe(false);
  await chooseLink('Other project', /Studio \(#3\)/);
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Bots in Studio (#3)' }));
  expect(await screen.findByRole('option', { name: '“All bots”' })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('option', { name: '“All bots”' }).querySelector('button')!, {
    key: 'Escape',
  });
  await chooseLink('Bots in Studio (#3)', /Includes bots you add later/);
  expect(teamApi.setProjectLinks).not.toHaveBeenCalled();
  fireEvent.click(save);
  await waitFor(() =>
    expect(teamApi.setProjectLinks).toHaveBeenCalledWith(1, form.rules, {
      revision: form.revision,
      links: [{ agentId: 10, projectId: 3, otherAgentId: null }],
    }),
  );
  expect(teamApi.setRules).not.toHaveBeenCalled();
});

it('keeps duplicate links out of the request and reports a stale form without retrying it', async () => {
  const form = projectRules();
  form.links.push({ agentId: 10, projectId: 2, otherAgentId: null });
  vi.mocked(teamApi.setProjectLinks).mockRejectedValue(new Error('Reopen the rules.'));
  fireEvent.click(await screen.findByText('Links to other projects'));
  fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
  await chooseLink('Other project', /Studio \(#2\)/);
  await chooseLink('Bots in Shop', /Atlas/);
  await chooseLink('Bots in Studio (#2)', /Includes bots you add later/);
  expect(screen.getByRole('alert').textContent).toContain('already on the list');
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Discard new link' }));
  fireEvent.click(save);
  expect((await screen.findByRole('alert')).textContent).toBe('Reopen the rules.');
  expect(teamApi.setProjectLinks).toHaveBeenCalledTimes(1);
  expect(teamApi.setRules).not.toHaveBeenCalled();
});

it('keeps remote project rules usable without reading or saving link choices', async () => {
  projectRules(true);
  await screen.findByText('More teamwork rules');
  expect(screen.queryByText('Links to other projects')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(teamApi.setRules).toHaveBeenCalledWith(1, DEFAULT_RULES));
  expect(teamApi.projectLinks).not.toHaveBeenCalled();
  expect(teamApi.setProjectLinks).not.toHaveBeenCalled();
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

it('offers Full access for bots locally so they act without asking', async () => {
  vi.spyOn(teamApi, 'browsers').mockResolvedValue([]);
  const onChange = vi.fn();
  render(<RulesFields projectId={3} rules={DEFAULT_RULES} others={[]} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: /^The project's files/ }));
  const full = (await screen.findByRole('option', { name: /Full access/ })).querySelector(
    'button',
  )!;
  fireEvent.click(full);
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ work: 'full' }));
});
