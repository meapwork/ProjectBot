import { useEffect, useState } from 'react';
import {
  PERMISSION_LEVEL_LABELS,
  type AgentPermissions,
  type AgentProviderStatus,
  type PermissionLevel,
} from '../../../shared/types';
import type { CommandSettings, CommandRule } from '../../../shared/team';
import { teamApi } from '../team/teamApi';
import { isRemoteClient } from '../remote';
import { api } from '../api';
import { Dropdown } from './Dropdown';
import { ChevronDownIcon, ProviderIcon, ShieldIcon, TerminalIcon } from './icons';

function Commands() {
  const [settings, setSettings] = useState<CommandSettings>();
  const [project, setProject] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    teamApi.commandSettings().then(
      (s) => {
        if (active) setSettings(s);
      },
      (e: Error) => {
        if (active) setError(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const current = settings?.projects?.find((p) => p.id === project);
  const label = (value: CommandRule) => (value === 'allow' ? 'Allow' : 'Ask');
  function field(name: string, value: CommandRule, parent?: CommandRule, bot?: number) {
    return (
      <li className="permission-row" key={bot ?? name}>
        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{name}</span>
        <Dropdown
          align="end"
          label={`Command approvals for ${name}`}
          value={value}
          disabled={saving}
          options={[
            ...(parent ? [{ value: 'inherit' as const, label: `Inherit (${label(parent)})` }] : []),
            { value: 'ask' as const, label: 'Ask' },
            { value: 'allow' as const, label: 'Allow' },
          ]}
          onChange={(rule: CommandRule) => {
            if (saving) return;
            setError('');
            setSaving(true);
            teamApi
              .commandSettings({ rule, ...(parent ? { project, bot } : {}) })
              .then(setSettings, (e: Error) => setError(e.message))
              .finally(() => setSaving(false));
          }}
        />
      </li>
    );
  }
  return (
    <section className="panel" aria-label="Bot command approvals">
      <div className="panel-header">
        <h2>
          <TerminalIcon size={16} className="panel-title-icon" />
          Bot command approvals
        </h2>
      </div>
      <p className="faint">
        <b>Allow</b> approves pending and future shell commands in direct chats. They can change
        files outside the project or use the network. <b>Ask</b> keeps the tool’s own rules.
        Read-only bots stay read-only.
      </p>
      {error && <p className="error-banner">{error}</p>}
      {settings?.projects && (
        <ul className="list">
          {field('All projects', settings.global)}
          {settings.projects.length > 0 && (
            <li className="permission-row">
              <span style={{ flex: 1 }}>By project</span>
              <Dropdown
                align="end"
                label="Project for command approvals"
                value={project}
                disabled={saving}
                options={[
                  { value: 0, label: 'Choose project' },
                  ...settings.projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
                onChange={setProject}
              />
            </li>
          )}
          {current && field(current.name, current.rule, settings.global)}
          {current?.bots.map((b) =>
            field(
              b.name,
              b.rule,
              current.rule === 'inherit' ? settings.global : current.rule,
              b.id,
            ),
          )}
        </ul>
      )}
    </section>
  );
}

const LEVELS: PermissionLevel[] = ['cli', 'read', 'edit', 'full'];

const LEVEL_HINTS: Record<PermissionLevel, string> = {
  cli: 'Each tool decides when to ask. Some may never ask.',
  auto: 'Claude asks before actions it considers risky.',
  read: 'Tools can inspect the project without changing it.',
  edit: 'Tools can edit project files and ask before other changes.',
  full: 'Tools can change any file and run any command without asking.',
};

/** What each CLI actually receives for a level (mirrors server/agents/permissions.ts). */
const CLI_FLAGS: Record<string, Partial<Record<PermissionLevel, string>>> = {
  claude: {
    read: '--permission-mode plan',
    auto: '--permission-mode auto',
    edit: '--permission-mode acceptEdits',
    full: '--permission-mode bypassPermissions',
  },
  codex: {
    read: '--sandbox read-only',
    edit: '--sandbox workspace-write',
    full: '--sandbox danger-full-access',
  },
  grok: {
    read: '--permission-mode plan',
    edit: '--permission-mode acceptEdits',
    full: '--permission-mode bypassPermissions',
  },
  antigravity: {
    read: '--mode plan',
    edit: '--mode accept-edits',
    full: '--dangerously-skip-permissions',
  },
  opencode: {
    read: 'config: edits denied, commands ask',
    edit: 'config: edits allowed, commands ask',
    full: 'config: edits and commands allowed',
  },
};

/**
 * Settings → Agent permissions: one global level, and per CLI either "Inherit global" or its own
 * level. Applied to terminal sessions at their next start/relaunch and used as the default for
 * one-shot runs (each run can still pick another level).
 */
export function AgentPermissionsPanel({
  providers,
  onError,
}: {
  providers: AgentProviderStatus[] | null;
  onError: (message: string) => void;
}) {
  const [perms, setPerms] = useState<AgentPermissions | null>(null);

  useEffect(() => {
    let active = true;
    api.getPermissions().then(
      (p) => active && setPerms(p),
      (e: Error) => active && onError(e.message),
    );
    return () => {
      active = false;
    };
  }, [onError]);

  const save = (next: AgentPermissions) => {
    const before = perms;
    setPerms(next); // Optimistic; a failure restores the previous choice.
    // claudeAuto is read only: only the levels are saved.
    api.savePermissions({ global: next.global, providers: next.providers }).catch((e: Error) => {
      setPerms(before);
      onError(e.message);
    });
  };

  const clis = (providers ?? []).filter((p) => CLI_FLAGS[p.id]);
  const customCount = perms
    ? clis.filter((p) => (perms.providers[p.id] ?? 'inherit') !== 'inherit').length
    : 0;

  return (
    <div className="settings-pair permission-settings">
      <section className="panel" aria-label="Agent permissions">
        <div className="panel-header">
          <h2>
            <ShieldIcon size={16} className="panel-title-icon" />
            <span>What AI providers may do</span>
          </h2>
        </div>
        <p className="faint">
          Applies to terminals and bots set to “As its AI tool is set up” the next time they start.
        </p>
        {perms === null || providers === null ? (
          <div className="skeleton" style={{ height: 56 }} />
        ) : (
          <>
            <ul className="list">
              <li className="permission-row">
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>All AI providers</b>
                  <span className="faint permission-hint">{LEVEL_HINTS[perms.global]}</span>
                </span>
                <Dropdown
                  align="end"
                  label="What all AI providers may do"
                  value={perms.global}
                  options={LEVELS.map((level) => ({
                    value: level,
                    label: PERMISSION_LEVEL_LABELS[level],
                    sub: LEVEL_HINTS[level],
                  }))}
                  onChange={(global: PermissionLevel) => save({ ...perms, global })}
                />
              </li>
            </ul>
            {clis.length > 0 && (
              <details className="defaults-projects" open={customCount > 0 || undefined}>
                <summary className="settings-disclosure">
                  <ChevronDownIcon size={14} />
                  Per-tool overrides{customCount > 0 ? ` (${customCount})` : ''}
                </summary>
                <ul className="list">
                  {clis.map((p) => {
                    const own = perms.providers[p.id] ?? 'inherit';
                    const effective = own === 'inherit' ? perms.global : own;
                    const flags = CLI_FLAGS[p.id]?.[effective];
                    return (
                      <li key={p.id} className="permission-row">
                        <span className="permission-cli">
                          <ProviderIcon id={p.id} size={14} />
                          <b>{p.name}</b>
                        </span>
                        <span className="faint truncate permission-flags" title={flags}>
                          {effective === 'auto' && perms.claudeAuto === false
                            ? 'This version cannot decide by itself, so it asks more'
                            : LEVEL_HINTS[effective]}
                        </span>
                        <Dropdown
                          align="end"
                          label={`What ${p.name} may do`}
                          value={own}
                          options={[
                            {
                              value: 'inherit' as const,
                              label: 'Same as all',
                              sub: PERMISSION_LEVEL_LABELS[perms.global],
                            },
                            // Auto mode is Claude Code's own (PM-326), offered only for it.
                            ...(CLI_FLAGS[p.id]?.auto ? (['auto'] as const) : []).map((level) => ({
                              value: level,
                              label: PERMISSION_LEVEL_LABELS[level],
                              sub:
                                perms.claudeAuto === false
                                  ? 'This version cannot do it yet: it changes files and asks for the rest until updated'
                                  : LEVEL_HINTS.auto,
                            })),
                            ...LEVELS.map((level) => ({
                              value: level,
                              label: PERMISSION_LEVEL_LABELS[level],
                              sub: LEVEL_HINTS[level],
                            })),
                          ]}
                          onChange={(value: PermissionLevel | 'inherit') =>
                            save({ ...perms, providers: { ...perms.providers, [p.id]: value } })
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </>
        )}
      </section>
      {!isRemoteClient() && <Commands />}
    </div>
  );
}
