// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import { AllLogins } from './LoginLimits';
import { loginName, loginText } from './loginLabel';
import { targetText } from './TargetList';
import { loginOptions } from './useAccounts';

afterEach(cleanup);

const login = {
  id: 2,
  providerId: 'codex',
  label: 'Sample, team (2)',
  status: 'ready',
  plan: 'Team',
  team: 'Studio',
} as CliAccount;

it('shows the plan and actual workspace once, with tags on cards and in words in notices', () => {
  const other = { ...login, id: 3, label: 'Sample, Team', team: 'Research' };
  const accounts = [login, other];
  render(<AllLogins accounts={accounts} now={Date.now()} pool />);
  expect(screen.getAllByText('Sample')).toHaveLength(2);
  expect(screen.getAllByText('Team')).toHaveLength(2);
  expect(screen.getByText('Studio')).toBeTruthy();
  expect(screen.getByText('Research')).toBeTruthy();
  expect(screen.queryByText(/\(2\)/)).toBeNull();
  const tools = [{ providerId: 'codex', accounts } as ProviderAccounts];
  const target = { providerId: 'codex', model: 'one', accountId: 2, reasoningEffort: null };
  expect(targetText(target, tools)).toBe('Codex · one · Sample, Team (Studio)');
  expect(targetText({ ...target, accountId: 3 }, tools)).toContain('Sample, Team (Research)');
  const options = loginOptions(tools, 'codex', 2)!;
  expect(options.find((o) => o.value === 2)).toMatchObject({
    label: 'Sample',
    sub: 'Team (Studio)',
  });
  expect(options.find((o) => o.value === 3)).toMatchObject({
    label: 'Sample',
    sub: 'Team (Research)',
  });
  expect(login.label).toBe('Sample, team (2)');
});

it('preserves custom labels and missing metadata, including unrelated numbers', () => {
  expect(loginName({ ...login, label: 'Sample, plus', plan: 'Plus' })).toBe('Sample');
  expect(loginName({ ...login, label: 'Design, Studio' })).toBe('Design');
  expect(loginName({ ...login, label: 'Design, Graphics (2)' })).toBe('Design, Graphics (2)');
  expect(loginName({ ...login, label: 'Design (2)' })).toBe('Design (2)');
  expect(loginName({ ...login, plan: null, team: null })).toBe(login.label);
  expect(loginText({ ...login, team: null })).toBe('Sample, Team');
  expect(loginText({ ...login, team: 'team' })).toBe('Sample, Team');
});
