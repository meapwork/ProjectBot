import { useEffect, useState } from 'react';
import {
  PERMISSION_LEVEL_LABELS,
  type AgentPermissions,
  type AgentProviderStatus,
  type PermissionLevel,
} from '../../../shared/types';
import { api } from '../api';
import { Dropdown } from './Dropdown';
import { ProviderIcon, ShieldIcon } from './icons';

const LEVELS: PermissionLevel[] = ['cli', 'read', 'edit', 'full'];

const LEVEL_HINTS: Record<PermissionLevel, string> = {
  cli: 'Its own settings decide what it asks you first, which can be nothing',
  auto: 'It does what it judges safe without asking, and stops at risky things',
  read: 'It can look, and not change anything',
  edit: 'It can change files in the project, and asks for the rest',
  full: 'It can change any file and run any command without asking',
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

  return (
    <section className="panel" aria-label="Agent permissions">
      <div className="panel-header">
        <h2>
          <ShieldIcon size={16} className="panel-title-icon" />
          <span>What AI tools may do</span>
        </h2>
        <span className="meta">from their next start</span>
      </div>
      <p className="faint" style={{ margin: '0 0 12px', fontSize: 12.5 }}>
        For bots that work “As its AI tool is set up”, and for terminals. A bot with another choice
        under “What it may do” keeps to that.
      </p>
      {perms === null || providers === null ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : (
        <ul className="list">
          <li className="permission-row">
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>All AI tools</b>{' '}
              <span className="faint" style={{ fontSize: 12.5 }}>
                {LEVEL_HINTS[perms.global]}
              </span>
            </span>
            <Dropdown
              label="What all AI tools may do"
              value={perms.global}
              options={LEVELS.map((level) => ({
                value: level,
                label: PERMISSION_LEVEL_LABELS[level],
                sub: LEVEL_HINTS[level],
              }))}
              onChange={(global: PermissionLevel) => save({ ...perms, global })}
            />
          </li>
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
      )}
    </section>
  );
}
