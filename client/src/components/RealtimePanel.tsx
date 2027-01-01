import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  REALTIME_DEFAULT_MODELS,
  REALTIME_PROVIDER_NAMES,
  type RealtimeModels,
  type RealtimeProvider,
  type RealtimeStatus,
} from '../../../shared/realtime';
import { isRemoteClient } from '../remote';
import { ConfirmDelete } from './ConfirmDelete';
import { Dropdown } from './Dropdown';
import { SparklesIcon } from './icons';
import { realtimeApi } from './realtimeApi';

/**
 * Settings, AI tools, Fast control (opt-in). Uses the owner's own API key for short text/JSON
 * browser and desktop loops (no voice output). Answered on this computer only.
 */
export function RealtimePanel({ onError }: { onError: (message: string) => void }) {
  if (isRemoteClient()) {
    return (
      <section className="panel" aria-label="Fast control">
        <div className="panel-header">
          <h2>
            <SparklesIcon size={16} className="panel-title-icon" />
            <span>Fast control</span>
          </h2>
          <span className="panel-status-pill">managed on the computer</span>
        </div>
        <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
          Fast browser and desktop control settings and API keys are only shown in Settings on the
          computer running ProjectBot.
        </p>
      </section>
    );
  }
  return <LocalRealtimePanel onError={onError} />;
}

function LocalRealtimePanel({ onError }: { onError: (message: string) => void }) {
  const [status, setStatus] = useState<RealtimeStatus | null>(null);
  const [provider, setProvider] = useState<RealtimeProvider>('gemini');
  const [model, setModel] = useState(REALTIME_DEFAULT_MODELS.gemini);
  const [maxSteps, setMaxSteps] = useState(12);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [offered, setOffered] = useState<RealtimeModels | null>(null);
  const id = useId();

  function sync(next: RealtimeStatus) {
    setStatus(next);
    setProvider(next.provider);
    setModel(next.model);
    setMaxSteps(next.maxSteps);
  }

  useEffect(() => {
    let active = true;
    realtimeApi.status().then(
      (s) => active && sync(s),
      (e: Error) => active && onError(e.message),
    );
    return () => {
      active = false;
    };
  }, [onError]);

  // Asked again when another key was saved.
  const saved = status?.configured ? `${status.provider} ${status.keyHint}` : '';
  useEffect(() => {
    if (!saved) return;
    let active = true;
    realtimeApi.models().then(
      (m) => active && setOffered(m),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [saved]);

  // The saved key is for the saved provider only.
  const keyFits = !!status?.configured && status.provider === provider;
  const list = keyFits && offered?.provider === provider ? offered : null;
  const usual = REALTIME_DEFAULT_MODELS[provider];
  const known = new Map((list?.models ?? []).map((m) => [m.id, m.label]));
  const models = [...new Set([usual, model, ...known.keys()])].map((id) => ({
    value: id,
    label: known.get(id) ?? id,
    ...(id === usual && { hint: 'recommended' }),
  }));

  async function act(run: () => Promise<RealtimeStatus>) {
    setBusy(true);
    try {
      sync(await run());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const trimmedKey = apiKey.trim();
    void act(async () => {
      const next = await realtimeApi.configure({
        provider,
        model,
        maxSteps,
        ...(trimmedKey ? { apiKey: trimmedKey } : {}),
      });
      setApiKey('');
      return next;
    });
  }

  return (
    <section className="panel" aria-label="Fast control">
      <div className="panel-header">
        <h2>
          <SparklesIcon size={16} className="panel-title-icon" />
          <span>Fast control</span>
        </h2>
        <span className={`panel-status-pill${status?.enabled ? ' is-on' : ''}`}>
          {!status
            ? 'loading…'
            : status.enabled
              ? `on (${status.provider})`
              : status.configured
                ? 'off'
                : 'not set up'}
        </span>
      </div>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        Fast browser and desktop control sends screenshots of the allowed page or window straight to
        your chosen provider using your API key (billed by them). Off by default. Each bot keeps to
        its own rules, and there is no voice output.
      </p>
      {status?.error && (
        <div className="error-banner" role="alert" style={{ marginBottom: 12 }}>
          {status.error}
        </div>
      )}

      <form onSubmit={save} style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <div className="field" style={{ flex: '1 1 180px', minWidth: 0 }}>
            <label>Provider</label>
            <Dropdown
              label="Provider"
              value={provider}
              options={[
                { value: 'gemini' as RealtimeProvider, label: REALTIME_PROVIDER_NAMES.gemini },
                { value: 'openai' as RealtimeProvider, label: REALTIME_PROVIDER_NAMES.openai },
              ]}
              onChange={(next) => {
                setProvider(next);
                setModel(REALTIME_DEFAULT_MODELS[next]);
              }}
            />
          </div>
          <div className="field" style={{ flex: '2 1 220px', minWidth: 0 }}>
            <label>Model</label>
            <Dropdown label="Model" value={model} options={models} onChange={setModel} />
          </div>
          <div className="field" style={{ flex: '0 1 120px', minWidth: 0 }}>
            <label>Max steps</label>
            <Dropdown
              label="Max steps"
              value={String(maxSteps)}
              options={[...new Set([4, 8, 12, 16, 20, maxSteps])]
                .sort((a, b) => a - b)
                .map((n) => ({ value: String(n), label: String(n) }))}
              onChange={(n) => setMaxSteps(Number(n))}
            />
          </div>
        </div>
        {(!keyFits || list?.error) && (
          <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
            {!keyFits
              ? 'Save a key to choose from all models of this provider.'
              : `The list of models could not be read. ${list?.error}`}
          </p>
        )}

        <div className="field">
          <label htmlFor={`${id}-key`}>
            {keyFits
              ? `Replace API key (saved ${status.keyHint ?? 'key'})`
              : status?.configured
                ? `API key for ${REALTIME_PROVIDER_NAMES[provider]} (replaces the one for ${REALTIME_PROVIDER_NAMES[status.provider]})`
                : 'API key'}
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input
              id={`${id}-key`}
              className="input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={provider === 'gemini' ? 'AIza...' : 'sk-...'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              style={{ flex: '1 1 240px', minWidth: 0 }}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || (!keyFits && !apiKey.trim())}
            >
              {keyFits ? 'Save settings' : 'Save key'}
            </button>
          </div>
        </div>

        {status?.configured && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className={`btn${status.enabled ? '' : ' btn-primary'}`}
              disabled={busy}
              onClick={() => void act(() => realtimeApi.configure({ enabled: !status.enabled }))}
            >
              {status.enabled ? 'Turn off' : 'Turn on'}
            </button>
            <ConfirmDelete
              label="Remove key"
              heading="Remove fast control API key?"
              message="Turns off fast control and deletes the saved key from ProjectBot."
              confirmLabel="Remove"
              onConfirm={() => act(() => realtimeApi.remove())}
            />
          </div>
        )}
      </form>
    </section>
  );
}
