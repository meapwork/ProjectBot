import { useEffect, useState, type ReactNode } from 'react';
import { type ScreenUse, SHORTCUTS, VOICE_LANGUAGES } from '../../../shared/screenUse';
import { isRemoteClient } from '../remote';
import { Dropdown } from './Dropdown';
import { RobotIcon } from './icons';
import { ScreenUseTimes } from './ScreenUseTimes';
import { screenUseApi, type ScreenUseInput } from './screenUseApi';

const keys = (shortcut: string) => shortcut.split('+').join(' + ');
const speech = {
  en: { label: 'English', size: '111 MB' },
  vi: { label: 'Tiếng Việt', size: '66 MB' },
  auto: { label: 'Any language', size: '170 MB' },
};

function Row({ name, note, children }: { name: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="screen-use-row">
      <div>
        <strong>{name}</strong>
        {note && <p className="muted">{note}</p>}
      </div>
      <div className="screen-use-control">{children}</div>
    </div>
  );
}

/** Settings, AI tools, Screen Use: the floating icon over every window. Shown only where it can be. */
export function ScreenUsePanel({ onError }: { onError: (message: string) => void }) {
  const [now, setNow] = useState<ScreenUse | null>(null);
  const [busy, setBusy] = useState(false);
  const here = !isRemoteClient();

  useEffect(() => {
    if (!here) return;
    let shown = true;
    screenUseApi.status().then(
      (s) => shown && setNow(s),
      (e: Error) => shown && onError(e.message),
    );
    return () => {
      shown = false;
    };
  }, [here, onError]);

  const fetching = now?.voice.state === 'fetching';
  useEffect(() => {
    if (!fetching || busy) return;
    let current = true;
    const timer = setInterval(() => {
      void screenUseApi.status().then(
        (s) => {
          if (current) setNow(s);
        },
        () => undefined,
      );
    }, 1_000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [fetching, busy, now?.language]);

  if (!here || !now?.available) return null;
  const act = async (work: () => Promise<ScreenUse>) => {
    setBusy(true);
    try {
      setNow(await work());
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy(false);
  };
  const change = (input: ScreenUseInput) => act(() => screenUseApi.change(input));
  const { voice, language } = now;
  const selected = speech[language];
  const bot = now.bots.find((b) => b.id === now.bot);
  const note = !bot
    ? 'Make a bot first.'
    : !now.on
      ? bot.apps && `${bot.name} can already use your screen from its chat.`
      : bot.apps
        ? `${bot.name} gets what you say.`
        : `${bot.name} may not use your screen yet.`;

  return (
    <section className="panel" aria-label="Screen Use">
      <div className="panel-header">
        <h2>
          <RobotIcon size={16} className="panel-title-icon" />
          <span>Screen Use</span>
        </h2>
        <span className={`panel-status-pill${now.on ? ' is-on' : ''}`}>
          {now.on ? 'on' : 'off'}
        </span>
      </div>
      <p className="muted" style={{ margin: '0 0 4px' }}>
        Say what you want from any app, and go on talking while it works. Your bot uses whatever is
        on your screen, without asking, and answers there. Esc twice stops it.
      </p>
      {now.problem && (
        <div className="error-banner" role="alert">
          {now.problem}
        </div>
      )}
      <Row name="Bot" note={note}>
        {bot && !(now.on && bot.apps) && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void change({ on: true, use: true })}
          >
            Turn on
          </button>
        )}
        {now.on && bot?.apps && voice.state === 'ready' && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void change({ practice: true })}
          >
            Try it
          </button>
        )}
        {now.on && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void change({ on: false })}
          >
            Turn off
          </button>
        )}
        {bot && (
          <Dropdown
            label="Bot"
            disabled={busy}
            value={bot.id}
            options={now.bots.map((b) => ({ value: b.id, label: b.name, sub: b.project }))}
            onChange={(id) => void change({ bot: id })}
          />
        )}
      </Row>
      <Row
        name="Spoken language"
        note={
          fetching
            ? `Downloading ${selected.label} for offline recognition, ${voice.percent}%.`
            : voice.state === 'none'
              ? `Speech is recognised on this computer. ${now.on ? 'Get voice' : 'Turning on Screen Use'} downloads ${selected.size} once.`
              : language === 'vi'
                ? 'Say “kéo xuống” to scroll down or “dừng” to stop. Changing languages closes the microphone.'
                : language === 'auto'
                  ? 'Speak any language. The computer works out which one, a little slower than the others. Changing languages closes the microphone.'
                  : 'Say “scroll down” to scroll or “stop” to stop. Changing languages closes the microphone.'
        }
      >
        {now.on && voice.state === 'none' && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void act(screenUseApi.fetchVoice)}
          >
            Get voice
          </button>
        )}
        <Dropdown
          label="Spoken language"
          disabled={busy}
          value={language}
          options={VOICE_LANGUAGES.map((value) => ({ value, label: speech[value].label }))}
          onChange={(value) => void change({ language: value })}
        />
      </Row>
      {voice.problem && (
        <div className="error-banner" role="alert">
          {voice.problem}
        </div>
      )}
      {now.on && (
        <Row
          name="Speed"
          note={
            now.fast
              ? 'A quick model does what you say, in a thread of its own called Screen Use. Claude only: other tools use the bot’s model.'
              : 'The bot’s own model does it, in its main chat. It can think longer, and takes longer.'
          }
        >
          <Dropdown
            label="Speed"
            disabled={busy}
            value={now.fast ? 'fast' : 'own'}
            options={[
              { value: 'fast' as const, label: 'Fastest' },
              { value: 'own' as const, label: 'The bot’s own model' },
            ]}
            onChange={(value) => void change({ fast: value === 'fast' })}
          />
        </Row>
      )}
      {now.on && (
        <Row
          name="Shortcut"
          note={
            now.taken ? (
              <span role="alert">
                Another program already uses {keys(now.shortcut)}. Choose another one.
              </span>
            ) : (
              'Press it, or click the robot, and speak. It keeps listening until you press again, or nobody speaks for a minute. To type, right-click the robot.'
            )
          }
        >
          <Dropdown
            label="Shortcut"
            disabled={busy}
            value={now.shortcut}
            options={[
              ...SHORTCUTS.map((s) => ({ value: s, label: keys(s) })),
              { value: 'none' as const, label: 'None' },
            ]}
            onChange={(shortcut) => void change({ shortcut })}
          />
        </Row>
      )}
      {now.measures && <ScreenUseTimes />}
    </section>
  );
}
