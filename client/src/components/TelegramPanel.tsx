import { useEffect, useId, useState, type FormEvent } from 'react';
import type { TelegramStatus } from '../../../shared/telegram';
import type { ProjectTeam } from '../../../shared/team';
import { formatRelative } from '../format';
import { isRemoteClient } from '../remote';
import { teamApi } from '../team/teamApi';
import { ConfirmDelete } from './ConfirmDelete';
import { MessageIcon } from './icons';
import { telegramApi } from './telegramApi';

/**
 * Settings, Access, Telegram (opt-in). Uses outbound HTTPS long-polling so nothing opens to the
 * internet. The bot token, pairing and bot allowlist are answered on this computer only.
 */
export function TelegramPanel({ onError }: { onError: (message: string) => void }) {
  if (isRemoteClient()) {
    return (
      <section className="panel" aria-label="Telegram">
        <div className="panel-header">
          <h2>
            <MessageIcon size={16} className="panel-title-icon" />
            <span>Telegram</span>
          </h2>
          <span className="panel-status-pill">managed on the computer</span>
        </div>
        <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
          The Telegram bot token, paired chat and allowed bots are only shown in Settings on the
          computer running ProjectBot.
        </p>
      </section>
    );
  }
  return <LocalTelegramPanel onError={onError} />;
}

function LocalTelegramPanel({ onError }: { onError: (message: string) => void }) {
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [teams, setTeams] = useState<ProjectTeam[]>([]);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();

  useEffect(() => {
    let active = true;
    telegramApi.status().then(
      (s) => active && setStatus(s),
      (e: Error) => active && onError(e.message),
    );
    teamApi.teams().then(
      (t) => active && setTeams(t),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [onError]);

  async function act(run: () => Promise<TelegramStatus>) {
    setBusy(true);
    try {
      setStatus(await run());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function saveToken(event: FormEvent) {
    event.preventDefault();
    const value = token.trim();
    if (!value) return;
    void act(async () => {
      const next = await telegramApi.configure({ token: value });
      setToken('');
      return next;
    });
  }

  function toggleBot(agentId: number, checked: boolean) {
    if (!status) return;
    const bots = checked
      ? [...new Set([...status.bots, agentId])]
      : status.bots.filter((b) => b !== agentId);
    void act(() => telegramApi.configure({ bots }));
  }

  const allAgents = teams.flatMap((t) => t.agents);

  return (
    <section className="panel" aria-label="Telegram">
      <div className="panel-header">
        <h2>
          <MessageIcon size={16} className="panel-title-icon" />
          <span>Telegram</span>
        </h2>
        <span
          className={`panel-status-pill${status?.enabled && status.botUsername ? ' is-on' : ''}`}
        >
          {!status
            ? 'loading…'
            : status.enabled && status.botUsername
              ? `@${status.botUsername}`
              : status.configured
                ? 'off'
                : 'not set up'}
        </span>
      </div>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        ProjectBot asks Telegram for new messages, so nothing here opens to the internet. What you
        and your bots write passes through Telegram and is not end-to-end encrypted. Approvals stay
        in ProjectBot.
      </p>
      {status?.error && (
        <div className="error-banner" role="alert" style={{ marginBottom: 12 }}>
          {status.error}
        </div>
      )}

      <form onSubmit={saveToken} style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
        <label htmlFor={`${id}-token`}>
          {status?.configured ? 'Replace bot token' : 'Bot token from @BotFather'}
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <input
            id={`${id}-token`}
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="123456789:ABC..."
            value={token}
            onChange={(e) => setToken(e.target.value)}
            style={{ flex: '1 1 240px', minWidth: 0 }}
          />
          <button type="submit" className="btn btn-primary" disabled={busy || !token.trim()}>
            {status?.configured ? 'Replace token' : 'Save token'}
          </button>
          {status?.configured && (
            <ConfirmDelete
              label="Disconnect Telegram"
              heading="Disconnect Telegram?"
              message="ProjectBot stops polling and removes the saved token and paired chat."
              confirmLabel="Disconnect"
              onConfirm={() => act(() => telegramApi.disconnect())}
            />
          )}
        </div>
      </form>

      {status?.configured && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              className={`btn${status.enabled ? '' : ' btn-primary'}`}
              disabled={busy}
              onClick={() => void act(() => telegramApi.configure({ enabled: !status.enabled }))}
            >
              {status.enabled ? 'Turn off' : 'Turn on'}
            </button>
            {status.pairedChat ? (
              <>
                <span>
                  Paired with <strong>{status.pairedChat.label}</strong> (
                  {formatRelative(status.pairedChat.pairedAt)})
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void act(() => telegramApi.unpair())}
                >
                  Unpair
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void act(() => telegramApi.pair())}
              >
                Pair a chat
              </button>
            )}
          </div>

          {status.pairing && (
            <div
              role="status"
              style={{
                padding: 12,
                borderRadius: 'var(--radius)',
                border: '1px solid var(--border)',
                background: 'var(--surface-2)',
              }}
            >
              Send <code>/pair {status.pairing.code}</code> to{' '}
              <strong>@{status.botUsername ?? 'your bot'}</strong> in a private chat within 10
              minutes.
              {!status.enabled && ' Turn on Telegram above so ProjectBot receives it.'}
            </div>
          )}

          <div className="field">
            <label>Bots you can write to</label>
            {!allAgents.length ? (
              <p className="muted" style={{ margin: 0 }}>
                Create a bot first to allow it from Telegram.
              </p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {teams.map((t) =>
                  t.agents.length ? (
                    <div key={t.projectId} style={{ display: 'grid', gap: 4 }}>
                      <span className="faint">{t.projectName}</span>
                      {t.agents.map((a) => (
                        <label
                          key={a.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            minHeight: 40,
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={status.bots.includes(a.id)}
                            disabled={busy}
                            onChange={(e) => toggleBot(a.id, e.target.checked)}
                          />
                          <span>
                            {a.name}
                            {a.title ? ` (${a.title})` : ''}
                          </span>
                        </label>
                      ))}
                    </div>
                  ) : null,
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
