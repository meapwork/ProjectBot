// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeSpoken, VoiceButton, type SpeechRecognitionLike } from './VoiceInput';

class FakeRecognition implements SpeechRecognitionLike {
  static last: FakeRecognition | null = null;
  continuous = false;
  interimResults = false;
  lang = '';
  onresult: SpeechRecognitionLike['onresult'] = null;
  onerror: SpeechRecognitionLike['onerror'] = null;
  onend: SpeechRecognitionLike['onend'] = null;
  start = vi.fn();
  stop = vi.fn(() => {
    this.onend?.();
  });
  abort = vi.fn();
  constructor() {
    FakeRecognition.last = this;
  }
}

function installSpeech(ctor: unknown, secure = true) {
  Object.defineProperty(window, 'isSecureContext', { value: secure, configurable: true });
  Object.defineProperty(window, 'SpeechRecognition', { value: ctor, configurable: true });
  Object.defineProperty(window, 'webkitSpeechRecognition', {
    value: undefined,
    configurable: true,
  });
}

afterEach(() => {
  cleanup();
  FakeRecognition.last = null;
  installSpeech(undefined, true);
});

describe('mergeSpoken', () => {
  it('appends spoken words with a single space and keeps existing drafts', () => {
    expect(mergeSpoken('', 'hello there')).toBe('hello there');
    expect(mergeSpoken('Draft', 'more words')).toBe('Draft more words');
    expect(mergeSpoken('Draft ', 'more')).toBe('Draft more');
    expect(mergeSpoken('Draft', '   ')).toBe('Draft');
  });
});

describe('VoiceButton', () => {
  it('is hidden when SpeechRecognition is missing or context is insecure', () => {
    installSpeech(undefined, true);
    const { rerender } = render(<VoiceButton onTranscript={vi.fn()} onError={vi.fn()} />);
    expect(screen.queryByRole('button')).toBeNull();

    installSpeech(FakeRecognition, false);
    rerender(<VoiceButton onTranscript={vi.fn()} onError={vi.fn()} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('emits interim and final transcripts without sending and aborts on unmount', () => {
    installSpeech(FakeRecognition, true);
    const onTranscript = vi.fn();
    const onInterim = vi.fn();
    const onError = vi.fn();
    const onStart = vi.fn();
    const { unmount } = render(
      <VoiceButton
        onTranscript={onTranscript}
        onInterim={onInterim}
        onError={onError}
        onStart={onStart}
      />,
    );

    const btn = screen.getByRole('button', { name: 'Dictate message' });
    fireEvent.click(btn);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    const rec = FakeRecognition.last!;
    expect(rec.start).toHaveBeenCalledTimes(1);
    expect(rec.continuous).toBe(false);
    expect(rec.interimResults).toBe(true);

    act(() => {
      rec.onresult?.({
        resultIndex: 0,
        results: { length: 1, 0: { isFinal: false, length: 1, 0: { transcript: 'open the' } } },
      });
    });
    expect(onInterim).toHaveBeenCalledWith('open the');
    expect(onTranscript).not.toHaveBeenCalled();

    act(() => {
      rec.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: true, length: 1, 0: { transcript: 'open the pricing page' } },
        },
      });
    });
    expect(onTranscript).toHaveBeenCalledWith('open the pricing page');

    // Second click stops recognition cleanly.
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }));
    expect(rec.stop).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('button', { name: 'Dictate message' }).getAttribute('aria-pressed'),
    ).toBe('false');

    // Starting again and unmounting calls abort.
    fireEvent.click(screen.getByRole('button', { name: 'Dictate message' }));
    const second = FakeRecognition.last!;
    unmount();
    expect(second.abort).toHaveBeenCalledTimes(1);
  });

  it('reports denied microphone permission clearly', () => {
    installSpeech(FakeRecognition, true);
    const onError = vi.fn();
    render(<VoiceButton onTranscript={vi.fn()} onError={onError} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dictate message' }));
    act(() => {
      FakeRecognition.last?.onerror?.({ error: 'not-allowed' });
    });
    expect(onError).toHaveBeenLastCalledWith('Microphone permission was denied');
  });
});
