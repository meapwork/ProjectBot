import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import type { ProviderEnvEntry } from '../../../shared/providerEnv';
import { isRemoteClient } from '../remote';
import { ConfirmDelete } from './ConfirmDelete';
import { ProviderIcon } from './icons';
import { providerEnvApi } from './providerEnvApi';

const LOOKS_SECRET = /(KEY|TOKEN|SECRET|PASS|AUTH)/i;

const EXAMPLES: Record<string, string> = {
  claude: 'ANTHROPIC_BASE_URL',
  codex: 'OPENAI_BASE_URL',
  antigravity: 'GOOGLE_CLOUD_PROJECT',
};

/** Per-tool environment variables under Settings, AI tools (PM-1770). Local computer only. */
export function ProviderEnvPanel({
  providerId,
  onError,
}: {
  providerId: string;
  onError: (message: string) => void;
}) {
  if (isRemoteClient()) {
    return (
      <section className="panel" aria-label="Environment variables">
        <div className="panel-header">
          <h2>
            <ProviderIcon id={providerId} size={16} className="panel-title-icon" />
            <span>Environment variables</span>
          </h2>
          <span className="meta">managed on the computer</span>
        </div>
        <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
          Environment variables are managed on the computer running ProjectBot.
        </p>
      </section>
    );
  }
  return <LocalProviderEnvPanel providerId={providerId} onError={onError} />;
}

function LocalProviderEnvPanel({
  providerId,
  onError,
}: {
  providerId: string;
  onError: (message: string) => void;
}) {
  const [entries, setEntries] = useState<ProviderEnvEntry[] | null>(null);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [secret, setSecret] = useState(true);
  const [busy, setBusy] = useState(false);
  const id = useId();

  const load = useCallback(() => {
    providerEnvApi.list(providerId).then(setEntries, (e: Error) => onError(e.message));
  }, [providerId, onError]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName || busy) return;
    setBusy(true);
    try {
      const next = await providerEnvApi.save(providerId, {
        name: cleanName,
        secret,
        value,
      });
      setEntries(next);
      setName('');
      setValue('');
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Environment variables">
      <div className="panel-header">
        <h2>
          <ProviderIcon id={providerId} size={16} className="panel-title-icon" />
          <span>Environment variables</span>
        </h2>
        <span className="meta">next start</span>
      </div>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        Extra variables passed when a bot, subagent or terminal starts on this tool. Secret values
        are encrypted and never shown again. Takes effect the next time a bot or terminal starts on
        this tool.
      </p>

      {entries && entries.length > 0 && (
        <ul className="list" style={{ marginBottom: 12 }}>
          {entries.map((entry) => (
            <li
              key={entry.name}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 8,
                padding: '8px 0',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <code style={{ flex: '0 1 auto', fontWeight: 600 }}>{entry.name}</code>
              {entry.secret ? (
                <span className="badge">Stored (secret)</span>
              ) : (
                <span
                  className="muted"
                  style={{ flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' }}
                >
                  {entry.value}
                </span>
              )}
              <span style={{ marginLeft: 'auto' }}>
                <ConfirmDelete
                  label={`Remove ${entry.name}`}
                  heading={`Remove ${entry.name}?`}
                  message="Future starts on this tool will no longer receive this variable."
                  confirmLabel="Remove"
                  onConfirm={async () => {
                    setEntries(await providerEnvApi.remove(providerId, entry.name));
                  }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={save} style={{ display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <div className="field" style={{ flex: '1 1 180px', minWidth: 0 }}>
            <label htmlFor={`${id}-name`}>Variable name</label>
            <input
              id={`${id}-name`}
              className="input"
              placeholder={EXAMPLES[providerId] ?? 'NAME'}
              autoComplete="off"
              spellCheck={false}
              value={name}
              onChange={(e) => {
                const next = e.target.value;
                setName(next);
                if (LOOKS_SECRET.test(next)) setSecret(true);
              }}
            />
          </div>
          <div className="field" style={{ flex: '2 1 220px', minWidth: 0 }}>
            <label htmlFor={`${id}-value`}>Value</label>
            <input
              id={`${id}-value`}
              className="input"
              type={secret ? 'password' : 'text'}
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              minHeight: 40,
              cursor: 'pointer',
            }}
          >
            <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />
            Secret (encrypted, never shown again)
          </label>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !name.trim() || !value}
          >
            Save variable
          </button>
        </div>
      </form>
    </section>
  );
}
