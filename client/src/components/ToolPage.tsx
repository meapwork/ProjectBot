import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { AgentProviderStatus } from '../../../shared/types';
import { COMPACT_CHOICES, type CompactAt } from '../../../shared/team';
import { isEnvProvider } from '../../../shared/providerEnv';
import { isRemoteClient } from '../remote';
import { teamApi } from '../team/teamApi';
import { AccountsPanel } from './AccountsPanel';
import { Dropdown } from './Dropdown';
import { ChevronRightIcon, ProviderIcon } from './icons';
import { OpenCodeProvidersPanel } from './OpenCodeProvidersPanel';
import { ProviderEnvPanel } from './ProviderEnvPanel';

const bots = (n: number) => `${n} ${n === 1 ? 'bot' : 'bots'}`;

/** When long chats on this tool are summed up, so that they can go on. */
function CompactPanel({
  tool,
  onError,
}: {
  tool: AgentProviderStatus;
  onError: (message: string) => void;
}) {
  const [now, setNow] = useState<CompactAt | null>(null);
  useEffect(() => {
    let here = true;
    teamApi.compactAt(tool.id).then(
      (c) => here && setNow(c),
      (e: Error) => here && onError(e.message),
    );
    return () => {
      here = false;
    };
  }, [tool.id, onError]);
  if (!now) return null;
  return (
    <section className="panel" aria-label="Memory">
      <div className="tool-setting">
        <span className="tool-words">
          <b>Free up memory</b>
          <span className="muted">
            A long chat is summed up when it is this full, right after an answer. The messages stay.
            {now.at !== null && !now.usual && ` ${tool.name} may do it earlier by itself.`}
          </span>
        </span>
        <Dropdown
          label="Free up memory"
          value={now.at ?? 0}
          searchable={false}
          options={[
            {
              value: 0,
              label: now.usual ? `Usual (${now.usual}% full)` : `When ${tool.name} decides`,
            },
            ...COMPACT_CHOICES.filter((at) => at !== now.usual).map((at) => ({
              value: at,
              label: `${at}% full`,
            })),
          ]}
          onChange={(at) =>
            void teamApi
              .setCompactAt(tool.id, at || null)
              .then(setNow, (e: Error) => onError(e.message))
          }
        />
      </div>
    </section>
  );
}

/** Settings: one AI tool, with its accounts, its version and its variables. */
export function ToolPage({
  tool,
  checking,
  onCheck,
  install,
  children,
  onError,
}: {
  tool: AgentProviderStatus;
  checking: boolean;
  onCheck: () => void;
  /** The buttons to install, update or remove it. */
  install: ReactNode;
  /** What an install asks or says. */
  children?: ReactNode;
  onError: (message: string) => void;
}) {
  const [uses, setUses] = useState<number | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [said, setSaid] = useState('');
  const restart = async () => {
    setRestarting(true);
    setSaid('');
    try {
      const { restarted, left } = await teamApi.restartTool(tool.id);
      setSaid(
        [
          restarted
            ? `${bots(restarted)} will start it again with the next message.`
            : left
              ? ''
              : 'No bot runs it now.',
          left ? `Still in use by ${bots(left)}, and not stopped there.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (e) {
      onError((e as Error).message);
    }
    setRestarting(false);
  };
  return (
    <>
      <nav className="tool-crumbs" aria-label="Where you are">
        <Link to="/settings?tab=agents">AI providers &amp; usage</Link>
        <ChevronRightIcon size={14} />
        <span aria-current="page">{tool.name}</span>
      </nav>
      <header className="tool-head">
        <span className="tool-mark">
          <ProviderIcon id={tool.id} size={26} />
        </span>
        <span className="tool-words">
          <h2>{tool.name}</h2>
          <span className="muted">
            {tool.available
              ? uses === null
                ? tool.version
                : uses
                  ? `${bots(uses)} ${uses === 1 ? 'uses' : 'use'} it`
                  : 'No bot uses it yet'
              : (tool.unavailableReason ?? tool.description)}
          </span>
        </span>
      </header>
      <AccountsPanel key={tool.id} providerId={tool.id} onError={onError} onUses={setUses} />
      <section className="panel" aria-label="Program">
        <div className="panel-header">
          <h2>Program</h2>
        </div>
        <div className="tool-setting">
          <span className="tool-words">
            <b>Version</b>
            <span className="muted" title={tool.resolvedPath ?? undefined}>
              {tool.available
                ? [
                    tool.version,
                    tool.managed ? "ProjectBot's own copy" : 'installed on this computer by you',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : 'Not installed'}
            </span>
          </span>
          <span className="tool-actions">
            {install}
            {tool.available && (
              <button type="button" className="btn btn-sm" disabled={checking} onClick={onCheck}>
                {checking ? 'Checking…' : 'Check for updates'}
              </button>
            )}
          </span>
        </div>
        {children}
        {tool.available && !isRemoteClient() && (
          <div className="tool-setting">
            <span className="tool-words">
              <b>Restart</b>
              <span className="muted" role="status">
                {said ||
                  'After an update or a change of its own settings. Chats go on where they were.'}
              </span>
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={restarting}
              onClick={() => void restart()}
            >
              {restarting ? 'Restarting…' : 'Restart'}
            </button>
          </div>
        )}
      </section>
      <CompactPanel tool={tool} onError={onError} />
      {tool.id === 'opencode' && <OpenCodeProvidersPanel onError={onError} />}
      {isEnvProvider(tool.id) && <ProviderEnvPanel providerId={tool.id} onError={onError} />}
    </>
  );
}
