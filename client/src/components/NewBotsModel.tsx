import { useEffect, useState } from 'react';
import type { TeamDefaultsView } from '../../../shared/team';
import { teamApi } from '../team/teamApi';
import { Dropdown } from './Dropdown';
import { CpuIcon, FolderIcon, FoldersIcon } from './icons';
import { customChoices, SharedModels } from './SharedModels';
import '../team/team.css';

/** Choose a scope once for both lists. Only the visible project needs model lookups. */
export function NewBotsModel({ onError }: { onError: (message: string) => void }) {
  const [defaults, setDefaults] = useState<TeamDefaultsView | null>(null);
  const [scope, setScope] = useState(0);
  useEffect(() => {
    let here = true;
    teamApi.defaults().then(
      (d) => here && setDefaults(d),
      (e: Error) => here && onError(e.message),
    );
    return () => {
      here = false;
    };
  }, [onError]);
  if (!defaults?.effectiveBot) return null;
  const project = defaults.projects.find((p) => p.projectId === scope);
  const replace = customChoices(defaults);
  return (
    <section className="panel new-bots-model" aria-label="Models and backups">
      <div className="panel-header">
        <h2>
          <CpuIcon size={16} className="panel-title-icon" />
          Models &amp; backups
        </h2>
        {defaults.projects.length > 0 && (
          <Dropdown
            label="Model scope"
            align="end"
            value={scope}
            onChange={setScope}
            searchPlaceholder="Search projects"
            options={[
              { value: 0, label: 'All projects', icon: <FoldersIcon size={15} /> },
              ...defaults.projects.map((p) => ({
                value: p.projectId,
                label: p.projectName,
                icon: <FolderIcon size={15} />,
                sub:
                  p.bot && p.subagent
                    ? 'Custom bots and subagents'
                    : p.bot
                      ? 'Custom bots'
                      : p.subagent
                        ? 'Custom subagents'
                        : 'Uses shared models',
              })),
            ]}
          />
        )}
      </div>
      <SharedModels
        key={scope}
        view={project ?? defaults}
        project={project?.projectName ?? null}
        replace={project ? undefined : replace}
        onSave={async (kind, plan, applyToAll = false) => {
          const patch = { [kind]: plan };
          if (project) {
            const saved = await teamApi.setProjectDefaults(project.projectId, patch);
            setDefaults({
              ...defaults,
              projects: defaults.projects.map((p) => (p === project ? { ...p, ...saved } : p)),
            });
          } else {
            setDefaults(await teamApi.setDefaults({ ...patch, applyToAll }));
          }
        }}
      />
    </section>
  );
}
