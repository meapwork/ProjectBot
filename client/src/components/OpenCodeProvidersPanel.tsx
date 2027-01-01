import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import {
  CUSTOM_PROVIDER_PRESETS,
  serverIconId,
  type CustomProviderPreset,
  type DetectedLocalServer,
  type OpenCodeCustomModel,
  type OpenCodeCustomProvider,
} from '../../../shared/openCodeProviders';
import { isRemoteClient } from '../remote';
import { ConfirmDelete } from './ConfirmDelete';
import { PlusIcon, ProviderIcon, TrashIcon } from './icons';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body as T;
}

const api = {
  list: () => call<OpenCodeCustomProvider[]>('/opencode/providers'),
  save: (input: {
    id: string;
    name: string;
    baseURL: string;
    apiKey?: string | null;
    models: OpenCodeCustomModel[];
  }) =>
    call<OpenCodeCustomProvider[]>('/opencode/providers', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  remove: (id: string) =>
    call<OpenCodeCustomProvider[]>(`/opencode/providers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  loadModels: (input: { id?: string; baseURL: string; apiKey?: string }) =>
    call<{ models: OpenCodeCustomModel[] }>('/opencode/providers/models', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  detect: () => call<DetectedLocalServer[]>('/opencode/providers/detect'),
};

/** Custom OpenAI-compatible providers injected into OpenCode via OPENCODE_CONFIG_CONTENT. */
export function OpenCodeProvidersPanel({ onError }: { onError: (message: string) => void }) {
  if (isRemoteClient()) {
    return (
      <section className="panel" id="custom-providers" aria-label="Custom providers">
        <div className="panel-header">
          <h2>
            <ProviderIcon id="opencode" size={16} className="panel-title-icon" />
            <span>Custom providers</span>
          </h2>
          <span className="meta">managed on the computer</span>
        </div>
        <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
          Custom OpenCode providers are managed on the computer running ProjectBot.
        </p>
      </section>
    );
  }
  return <LocalOpenCodeProvidersPanel onError={onError} />;
}

function LocalOpenCodeProvidersPanel({ onError }: { onError: (message: string) => void }) {
  const [providers, setProviders] = useState<OpenCodeCustomProvider[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [providerId, setProviderId] = useState('');
  const [name, setName] = useState('');
  const [baseURL, setBaseURL] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<OpenCodeCustomModel[]>([{ id: '', name: '' }]);
  const [busy, setBusy] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detected, setDetected] = useState<DetectedLocalServer[] | null>(null);
  const id = useId();

  const load = useCallback(() => {
    api.list().then(setProviders, (e: Error) => onError(e.message));
  }, [onError]);

  useEffect(() => {
    load();
  }, [load]);

  const reset = () => {
    setEditing(null);
    setProviderId('');
    setName('');
    setBaseURL('');
    setApiKey('');
    setModels([{ id: '', name: '' }]);
  };

  const startEdit = (p: OpenCodeCustomProvider) => {
    setEditing(p.id);
    setProviderId(p.id);
    setName(p.name);
    setBaseURL(p.baseURL);
    setApiKey('');
    setModels(p.models.length ? p.models.map((m) => ({ ...m })) : [{ id: '', name: '' }]);
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const cleanedModels = models
      .map((m) => ({ id: m.id.trim(), name: m.name.trim() }))
      .filter((m) => m.id.length > 0);
    if (!providerId.trim() || !baseURL.trim() || !cleanedModels.length) {
      onError('Enter a provider ID, base URL, and at least one model ID.');
      return;
    }
    setBusy(true);
    try {
      const next = await api.save({
        id: providerId.trim().toLowerCase(),
        name: name.trim(),
        baseURL: baseURL.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        models: cleanedModels,
      });
      setProviders(next);
      reset();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function loadModels() {
    if (loadingModels) return;
    if (!baseURL.trim()) {
      onError('Enter a base URL first.');
      return;
    }
    setLoadingModels(true);
    try {
      const { models: found } = await api.loadModels({
        ...(editing ? { id: editing } : {}),
        baseURL: baseURL.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      if (!found.length) {
        onError('That endpoint returned no models.');
        return;
      }
      setModels((prev) => {
        const names = new Map(prev.map((m) => [m.id.trim(), m.name.trim()]));
        return found.map((m) => ({ id: m.id, name: names.get(m.id) || m.name }));
      });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoadingModels(false);
    }
  }

  async function detectLocal() {
    if (detecting) return;
    setDetecting(true);
    try {
      setDetected(await api.detect());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setDetecting(false);
    }
  }

  function applyDetected(server: DetectedLocalServer) {
    setEditing(null);
    setProviderId(server.id);
    setName(server.name);
    setBaseURL(server.baseURL);
    setApiKey('');
    setModels(server.models.length ? server.models.map((m) => ({ ...m })) : [{ id: '', name: '' }]);
  }

  function applyPreset(preset: CustomProviderPreset) {
    setEditing(null);
    setProviderId(preset.id);
    setName(preset.name);
    setBaseURL(preset.baseURL);
    setApiKey('');
    setModels([{ id: '', name: '' }]);
  }

  return (
    <section className="panel" id="custom-providers" aria-label="Custom providers">
      <div className="panel-header">
        <h2>
          <ProviderIcon id="opencode" size={16} className="panel-title-icon" />
          <span>Custom providers</span>
        </h2>
        <span className="tool-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={detecting || busy}
            onClick={() => void detectLocal()}
          >
            {detecting ? 'Checking…' : 'Detect local servers'}
          </button>
          <span className="meta">OpenAI-compatible</span>
        </span>
      </div>
      {detected !== null && (
        <div style={{ margin: '0 0 12px' }}>
          {detected.length === 0 ? (
            <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
              No local model servers found (checked Ollama, LM Studio, vLLM, and llama.cpp).
            </p>
          ) : (
            <ul className="list">
              {detected.map((server) => (
                <li
                  key={server.id}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 0',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                    <b>{server.name}</b> <span className="muted">{server.baseURL}</span>
                    {server.models.length > 0 && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {server.models.length} {server.models.length === 1 ? 'model' : 'models'}
                      </div>
                    )}
                  </div>
                  {server.saved ? (
                    <span className="badge">Saved</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => applyDetected(server)}
                    >
                      Use
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="muted" style={{ margin: '0 0 12px' }}>
        Add OpenAI-compatible endpoints (such as vLLM, LiteLLM, or Ollama) to OpenCode using its{' '}
        <code>@ai-sdk/openai-compatible</code> provider format. API keys are encrypted and never
        shown again. Models appear as <code>provider/model</code> when OpenCode restarts.
      </p>

      {providers && providers.length > 0 && (
        <ul className="list" style={{ marginBottom: 14 }}>
          {providers.map((p) => (
            <li
              key={p.id}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 8,
                padding: '8px 0',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <ProviderIcon id={serverIconId(p.baseURL)} size={15} />
                  <b>{p.name}</b>
                  <code className="muted">{p.id}</code>
                  {p.hasApiKey && <span className="badge">Key stored</span>}
                </div>
                <div className="muted" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>
                  {p.baseURL} · {p.models.map((m) => `${p.id}/${m.id}`).join(', ')}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
                <button type="button" className="btn btn-sm" onClick={() => startEdit(p)}>
                  Edit
                </button>
                <ConfirmDelete
                  label={`Remove ${p.name}`}
                  heading={`Remove ${p.name}?`}
                  message="Future OpenCode sessions will no longer receive this custom provider."
                  confirmLabel="Remove"
                  onConfirm={async () => {
                    setProviders(await api.remove(p.id));
                    if (editing === p.id) reset();
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <div
        role="group"
        aria-label="Quick presets"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '0 0 12px' }}
      >
        {CUSTOM_PROVIDER_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => applyPreset(preset)}
          >
            {preset.name}
          </button>
        ))}
      </div>

      <form onSubmit={save} style={{ display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <div className="field" style={{ flex: '1 1 160px', minWidth: 0 }}>
            <label htmlFor={`${id}-id`}>Provider ID</label>
            <input
              id={`${id}-id`}
              className="input"
              placeholder="my-gateway"
              autoComplete="off"
              spellCheck={false}
              disabled={editing !== null}
              value={providerId}
              onChange={(e) => setProviderId(e.target.value)}
            />
          </div>
          <div className="field" style={{ flex: '1 1 180px', minWidth: 0 }}>
            <label htmlFor={`${id}-name`}>Display name</label>
            <input
              id={`${id}-name`}
              className="input"
              placeholder="My Gateway"
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <div className="field" style={{ flex: '2 1 240px', minWidth: 0 }}>
            <label htmlFor={`${id}-url`}>Base URL</label>
            <input
              id={`${id}-url`}
              className="input"
              placeholder="https://api.example.com/v1"
              autoComplete="off"
              spellCheck={false}
              value={baseURL}
              onChange={(e) => setBaseURL(e.target.value)}
            />
          </div>
          <div className="field" style={{ flex: '1 1 180px', minWidth: 0 }}>
            <label htmlFor={`${id}-key`}>
              {editing ? 'New API key (optional)' : 'API key (optional)'}
            </label>
            <input
              id={`${id}-key`}
              className="input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
        </div>
        <div style={{ display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 500 }}>Models</span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || loadingModels || !baseURL.trim()}
              onClick={() => void loadModels()}
            >
              {loadingModels ? 'Loading models…' : 'Load models'}
            </button>
          </div>
          {models.map((m, idx) => (
            <div key={idx} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <input
                className="input"
                style={{ flex: '1 1 160px', minWidth: 0 }}
                aria-label={`Model ID ${idx + 1}`}
                placeholder="model-id"
                autoComplete="off"
                spellCheck={false}
                value={m.id}
                onChange={(e) =>
                  setModels((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, id: e.target.value } : row)),
                  )
                }
              />
              <input
                className="input"
                style={{ flex: '1 1 160px', minWidth: 0 }}
                aria-label={`Model name ${idx + 1}`}
                placeholder="Display name"
                autoComplete="off"
                value={m.name}
                onChange={(e) =>
                  setModels((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row)),
                  )
                }
              />
              {models.length > 1 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Remove model ${idx + 1}`}
                  onClick={() => setModels((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <TrashIcon size={14} />
                </button>
              )}
            </div>
          ))}
          <div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setModels((prev) => [...prev, { id: '', name: '' }])}
            >
              <PlusIcon size={14} /> Add model
            </button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            {editing ? 'Save provider' : 'Add provider'}
          </button>
          {editing && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={reset}>
              Cancel
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
