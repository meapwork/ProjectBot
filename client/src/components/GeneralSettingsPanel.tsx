import { useEffect, useState } from 'react';
import { api } from '../api';
import { setComposerPrefs, useComposerPrefs } from '../composerPrefs';
import {
  readThemePreference,
  setThemePreference,
  THEME_EVENT,
  type ThemePreference,
} from '../theme';
import { Dropdown, type DropdownOption } from './Dropdown';
import { MonitorIcon, MoonIcon, SunIcon } from './icons';
import { useChatTextSize, type ChatTextSize } from '../chatText';

const THEME_OPTIONS: DropdownOption<ThemePreference>[] = [
  { value: 'system', label: 'Follow system', icon: <MonitorIcon size={16} /> },
  { value: 'light', label: 'Light', icon: <SunIcon size={16} /> },
  { value: 'dark', label: 'Dark', icon: <MoonIcon size={16} /> },
];

const CHAT_TEXT_OPTIONS: DropdownOption<ChatTextSize>[] = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

const isMac = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform ?? '');

/** Calm grouped app and composer preferences: appearance and input. */
export function GeneralSettingsPanel() {
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);
  const [chatText, setChatText] = useChatTextSize();
  const composer = useComposerPrefs();
  const modKey = isMac() ? '⌘' : 'Ctrl';

  useEffect(() => {
    const sync = () => setTheme(readThemePreference());
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);

  const changeTheme = (value: ThemePreference) => {
    setTheme(value);
    setThemePreference(value);
    api.saveTheme(value).catch(() => undefined);
  };

  return (
    <div className="settings-general">
      <section className="settings-group" aria-label="Appearance">
        <h3 className="settings-group-title">Appearance</h3>
        <div className="settings-card">
          <div className="settings-row">
            <span className="settings-row-words">
              <b>Theme</b>
            </span>
            <Dropdown label="Theme" value={theme} options={THEME_OPTIONS} onChange={changeTheme} />
          </div>
          <div className="settings-row">
            <span className="settings-row-words">
              <b>Chat text size</b>
            </span>
            <Dropdown
              label="Chat text size"
              value={chatText}
              options={CHAT_TEXT_OPTIONS}
              onChange={setChatText}
            />
          </div>
        </div>
      </section>

      <section className="settings-group" aria-label="Input">
        <h3 className="settings-group-title">Input</h3>
        <div className="settings-card">
          <label className="settings-row">
            <span className="settings-row-words">
              <b>Check spelling while typing</b>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label="Check spelling while typing"
              checked={composer.spellCheck}
              onChange={(e) => setComposerPrefs({ spellCheck: e.target.checked })}
            />
          </label>
          <label className="settings-row">
            <span className="settings-row-words">
              <b>
                Send message with <kbd>{modKey}</kbd> <kbd>Enter</kbd>
              </b>
              <span className="muted">Enter inserts a new line while this is on.</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={`Send message with ${modKey} Enter`}
              checked={composer.ctrlEnterSend}
              onChange={(e) => setComposerPrefs({ ctrlEnterSend: e.target.checked })}
            />
          </label>
        </div>
      </section>
    </div>
  );
}
