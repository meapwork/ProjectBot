import { useState } from 'react';
import type { ProjectTeam, TeamAgent } from '../../../shared/team';
import { nameKey } from '../../../shared/names';
import { PlusIcon } from '../components/icons';
import { TeamAvatar } from './AgentAvatar';

const visibleBots = (teams: ProjectTeam[]) =>
  teams.flatMap((team) =>
    team.agents
      .filter((a) => a.place !== 'hidden')
      .map((agent) => ({ agent, project: team.projectName })),
  );

/** Typing @ only narrows the list. A deliberate pick creates one empty thread. */
export function PhoneNewThread({
  teams,
  query,
  onStart,
}: {
  teams: ProjectTeam[];
  query: string;
  onStart: (agent: TeamAgent) => Promise<void>;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const matches = visibleBots(teams).filter(({ agent, project }) =>
    nameKey(`${agent.name} ${agent.title} ${project}`).includes(query),
  );
  async function start(agent: TeamAgent) {
    if (busy !== null) return;
    setBusy(agent.id);
    setError('');
    try {
      await onStart(agent);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="phone-thread-picks">
      <h3>{matches.length ? 'Start a new thread with' : 'No matching bots'}</h3>
      {error && (
        <div role="alert" className="error-banner">
          {error}
        </div>
      )}
      {matches.map(({ agent, project }) => (
        <button
          type="button"
          key={agent.id}
          disabled={busy !== null}
          onClick={() => void start(agent)}
        >
          <TeamAvatar id={agent.id} size={44} />
          <span>
            <strong className="truncate">{agent.name}</strong>
            {project && <span className="truncate">{project}</span>}
          </span>
          {busy === agent.id ? 'Starting…' : <PlusIcon size={20} />}
        </button>
      ))}
    </div>
  );
}
