import { useEffect, useRef, useState } from 'react';
import { MicIcon } from '../components/icons';

interface SpeechResultAlternative {
  readonly transcript: string;
}

interface SpeechResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechResultAlternative | undefined;
}

interface SpeechResultList {
  readonly length: number;
  readonly [index: number]: SpeechResult | undefined;
}

interface SpeechRecognitionResultEvent {
  readonly resultIndex: number;
  readonly results: SpeechResultList;
}

interface SpeechRecognitionErrorEvent {
  readonly error: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as WindowWithSpeech;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Voice input only (dictation). Hidden when unsupported or outside a secure context. */
export function voiceInputSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext !== false &&
    Boolean(getSpeechRecognitionCtor())
  );
}

/** Append dictated words to existing text without losing what the owner already typed. */
export function mergeSpoken(existing: string, spoken: string): string {
  const clean = spoken.trim();
  if (!clean) return existing;
  if (!existing) return clean;
  return /\s$/.test(existing) ? `${existing}${clean}` : `${existing} ${clean}`;
}

function errorMessage(code: string): string {
  if (code === 'not-allowed' || code === 'service-not-allowed')
    return 'Microphone permission was denied';
  if (code === 'no-speech') return 'No speech heard';
  if (code === 'audio-capture') return 'No microphone found';
  if (code === 'network') return 'Speech recognition could not reach its service';
  return 'Could not hear speech';
}

/**
 * Dictation button (voice input only, no voice output). Fills the message box and never sends
 * on its own.
 */
export function VoiceButton({
  onTranscript,
  onInterim,
  onError,
  onStart,
  disabled = false,
  className = 'team-voice',
}: {
  onTranscript: (spoken: string) => void;
  onInterim?: (text: string) => void;
  onError: (message: string) => void;
  onStart?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const [supported] = useState(() => voiceInputSupported());
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const callbacks = useRef({ onTranscript, onInterim, onError, onStart });

  useEffect(() => {
    callbacks.current = { onTranscript, onInterim, onError, onStart };
  }, [onTranscript, onInterim, onError, onStart]);

  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') recognitionRef.current?.stop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listening]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  if (!supported) return null;

  function toggle() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang =
      typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US';
    rec.onresult = (event) => {
      let finalText = '';
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const piece = result?.[0]?.transcript ?? '';
        if (!piece) continue;
        if (result?.isFinal) finalText += piece;
        else interimText += piece;
      }
      if (finalText.trim()) callbacks.current.onTranscript(finalText);
      callbacks.current.onInterim?.(interimText.trim());
    };
    rec.onerror = (event) => {
      if (event.error !== 'aborted') callbacks.current.onError(errorMessage(event.error));
      setListening(false);
      callbacks.current.onInterim?.('');
    };
    rec.onend = () => {
      if (recognitionRef.current === rec) recognitionRef.current = null;
      setListening(false);
      callbacks.current.onInterim?.('');
    };
    try {
      callbacks.current.onError('');
      callbacks.current.onStart?.();
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      callbacks.current.onError('Could not start dictation');
    }
  }

  return (
    <>
      <button
        type="button"
        className={`${className}${listening ? ' is-listening' : ''}`}
        aria-pressed={listening}
        aria-label={listening ? 'Stop dictation' : 'Dictate message'}
        title={
          listening
            ? 'Stop dictation'
            : 'Dictate into the message box (does not send automatically)'
        }
        disabled={disabled}
        onClick={toggle}
      >
        <MicIcon size={18} />
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {listening ? 'Listening' : ''}
      </span>
    </>
  );
}
