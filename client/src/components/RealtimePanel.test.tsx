// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeStatus } from '../../../shared/realtime';

const remoteState = { remote: false };
vi.mock('../remote', () => ({
  isRemoteClient: () => remoteState.remote,
}));

import { RealtimePanel } from './RealtimePanel';

const initial: RealtimeStatus = {
  configured: false,
  enabled: false,
  provider: 'gemini',
  model: 'gemini-3.5-flash-lite',
  keyHint: null,
  maxSteps: 12,
  error: null,
};

function mockFetch(routes: (url: string, method: string, body?: string) => unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const data = routes(url, method, typeof init?.body === 'string' ? init.body : undefined);
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
}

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
  vi.unstubAllGlobals();
});

describe('RealtimePanel', () => {
  it('saves an API key, toggles fast control on, and removes it with ConfirmDelete', async () => {
    let state: RealtimeStatus = { ...initial };
    mockFetch((url, method, body) => {
      if (url === '/api/realtime' && method === 'GET') return state;
      if (url === '/api/realtime' && method === 'PUT') {
        const patch = JSON.parse(body ?? '{}') as {
          apiKey?: string;
          enabled?: boolean;
          provider?: 'gemini' | 'openai';
          model?: string;
          maxSteps?: number;
        };
        state = {
          ...state,
          provider: patch.provider ?? state.provider,
          model: patch.model ?? state.model,
          maxSteps: patch.maxSteps ?? state.maxSteps,
          configured: patch.apiKey ? true : state.configured,
          keyHint: patch.apiKey ? '…7890' : state.keyHint,
          enabled: patch.enabled ?? state.enabled,
        };
        return state;
      }
      if (url === '/api/realtime' && method === 'DELETE') {
        state = { ...initial };
        return state;
      }
      return {};
    });

    const onError = vi.fn();
    render(<RealtimePanel onError={onError} />);

    await waitFor(() => expect(screen.getByText('not set up')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'AIza-test-7890' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn on' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(screen.getByText('on (gemini)')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Remove key' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.getByText('not set up')).toBeTruthy());
    expect(onError).not.toHaveBeenCalled();
  });

  it('offers the models of the provider, and asks for a key of its own for the other one', async () => {
    const state: RealtimeStatus = { ...initial, configured: true, keyHint: '…7890' };
    const put: string[] = [];
    mockFetch((url, method, body) => {
      if (url === '/api/realtime/models')
        return {
          provider: 'gemini',
          models: [{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' }],
          error: null,
        };
      if (method === 'PUT') put.push(body ?? '');
      return state;
    });
    render(<RealtimePanel onError={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/saved …7890/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /^Model/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Gemini 3.8 Flash/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(JSON.parse(put[0]!)).toEqual({
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      maxSteps: 12,
    });

    fireEvent.click(screen.getByRole('button', { name: /^Provider/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'OpenAI' }));
    expect(screen.getByText(/API key for OpenAI/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save key' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('shows a read-only notice on remote clients', () => {
    remoteState.remote = true;
    render(<RealtimePanel onError={vi.fn()} />);
    expect(screen.getByText('managed on the computer')).toBeTruthy();
    expect(screen.queryByLabelText('API key')).toBeNull();
  });
});
