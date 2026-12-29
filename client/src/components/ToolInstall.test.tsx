// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentProviderStatus } from '../../../shared/types';
import { ToolInstall, isNewer } from './ToolInstall';

afterEach(cleanup);

const tool = (extra: Partial<AgentProviderStatus>): AgentProviderStatus => ({
  id: 'codex',
  name: 'Codex',
  binary: 'codex',
  argsTemplate: [],
  description: '',
  available: true,
  resolvedPath: '/bin/codex',
  version: '1.9.0',
  managed: false,
  install: { label: 'Download', detail: '', docUrl: '', command: [] },
  ...extra,
});

function show(extra: Partial<AgentProviderStatus>, props: Record<string, unknown> = {}) {
  const calls = { onAsk: vi.fn(), onCancel: vi.fn(), onInstall: vi.fn(), onRemove: vi.fn() };
  render(
    <ToolInstall
      tool={tool(extra)}
      latest={null}
      confirming={false}
      installing={false}
      {...calls}
      {...props}
    />,
  );
  return calls;
}

describe('isNewer', () => {
  it('compares by number', () => {
    expect(isNewer('1.10.0', '1.9.0')).toBe(true);
    expect(isNewer('1.9.0', '1.10.0')).toBe(false);
    expect(isNewer('1.9.0', '1.9.0')).toBe(false);
  });
});

describe('ToolInstall', () => {
  it('asks before it installs a missing tool', () => {
    const calls = show({ available: false, resolvedPath: null, version: null });
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    expect(calls.onAsk).toHaveBeenCalled();
    expect(calls.onInstall).not.toHaveBeenCalled();
  });

  it('offers an update of its own copy, and a removal', () => {
    show({ managed: true }, { latest: '1.10.0' });
    expect(screen.getByRole('button', { name: 'Update to 1.10.0' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Remove ProjectBot's copy/ })).toBeTruthy();
  });

  it("never offers to remove or update the computer's copy", () => {
    show({}, { latest: '1.10.0' });
    expect(screen.getByRole('button', { name: 'Get 1.10.0' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Remove|Update/ })).toBeNull();
  });

  it('says so when there is nothing newer', () => {
    show({}, { latest: '1.9.0' });
    expect(screen.getByText('up to date')).toBeTruthy();
  });
});
