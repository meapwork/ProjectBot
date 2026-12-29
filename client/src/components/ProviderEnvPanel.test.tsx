// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderEnvEntry } from '../../../shared/providerEnv';

const remoteState = { remote: false };
vi.mock('../remote', () => ({
  isRemoteClient: () => remoteState.remote,
}));

import { providerEnvApi } from './providerEnvApi';
import { ProviderEnvPanel } from './ProviderEnvPanel';

beforeEach(() => {
  remoteState.remote = false;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ProviderEnvPanel', () => {
  it('adds plain and secret variables, hides secret values, and deletes via ConfirmDelete', async () => {
    let entries: ProviderEnvEntry[] = [];
    vi.spyOn(providerEnvApi, 'list').mockImplementation(async () => entries);
    vi.spyOn(providerEnvApi, 'save').mockImplementation(async (_p, input) => {
      entries = [
        ...entries.filter((e) => e.name !== input.name),
        {
          name: input.name,
          secret: input.secret,
          value: input.secret ? null : (input.value ?? ''),
        },
      ];
      return entries;
    });
    vi.spyOn(providerEnvApi, 'remove').mockImplementation(async (_p, name) => {
      entries = entries.filter((e) => e.name !== name);
      return entries;
    });

    const onError = vi.fn();
    render(<ProviderEnvPanel providerId="claude" onError={onError} />);

    fireEvent.change(await screen.findByLabelText('Variable name'), {
      target: { value: 'ANTHROPIC_API_KEY' },
    });
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'sk-secret-99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save variable' }));

    await waitFor(() => expect(screen.getByText('Stored (secret)')).toBeTruthy());
    expect(screen.queryByText('sk-secret-99')).toBeNull();

    fireEvent.click(screen.getByLabelText('Secret (encrypted, never shown again)'));
    fireEvent.change(screen.getByLabelText('Variable name'), {
      target: { value: 'ANTHROPIC_BASE_URL' },
    });
    fireEvent.change(screen.getByLabelText('Value'), {
      target: { value: 'https://proxy.example' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save variable' }));
    await waitFor(() => expect(screen.getByText('https://proxy.example')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Remove ANTHROPIC_API_KEY' }));
    const confirm = screen.getByText('Remove ANTHROPIC_API_KEY?').closest('dialog')!;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove', hidden: true }));
    await waitFor(() => expect(screen.queryByText('ANTHROPIC_API_KEY')).toBeNull());
    expect(onError).not.toHaveBeenCalled();
  });

  it('shows a read-only notice on remote clients', () => {
    remoteState.remote = true;
    render(<ProviderEnvPanel providerId="claude" onError={vi.fn()} />);
    expect(screen.getByText('managed on the computer')).toBeTruthy();
    expect(screen.queryByLabelText('Variable name')).toBeNull();
  });
});
