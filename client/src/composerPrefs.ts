import { useEffect, useState } from 'react';

export interface ComposerPrefs {
  spellCheck: boolean;
  ctrlEnterSend: boolean;
}

const KEY = 'pb-composer-prefs';
const EVENT = 'pb-composer-prefs';
const DEFAULTS: ComposerPrefs = { spellCheck: true, ctrlEnterSend: false };

export function readComposerPrefs(): ComposerPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<ComposerPrefs>;
    return {
      spellCheck: typeof parsed.spellCheck === 'boolean' ? parsed.spellCheck : DEFAULTS.spellCheck,
      ctrlEnterSend:
        typeof parsed.ctrlEnterSend === 'boolean' ? parsed.ctrlEnterSend : DEFAULTS.ctrlEnterSend,
    };
  } catch {
    return DEFAULTS;
  }
}

export function setComposerPrefs(patch: Partial<ComposerPrefs>): ComposerPrefs {
  const next = { ...readComposerPrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage blocked or full: keep the updated choice for this visit.
  }
  window.dispatchEvent(new Event(EVENT));
  return next;
}

export function useComposerPrefs(): ComposerPrefs {
  const [prefs, setPrefs] = useState<ComposerPrefs>(readComposerPrefs);
  useEffect(() => {
    const sync = () => setPrefs(readComposerPrefs());
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return prefs;
}
