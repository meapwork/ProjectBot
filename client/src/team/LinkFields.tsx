import { sameName } from '../../../shared/names';
import {
  linkProjectLabel,
  sameLink,
  type LinkChoices,
  type ProjectLink,
} from '../../../shared/teamLinks';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { Dropdown } from '../components/Dropdown';
import { ChevronRightIcon, CloseIcon, LinkIcon, PlusIcon } from '../components/icons';

type Project = LinkChoices['projects'][number];
type Draft = Partial<ProjectLink>;

/** A blank choice must never grant access to all bots. */
function completeLink(row: Draft): row is ProjectLink {
  return row.projectId !== undefined && row.agentId !== undefined && row.otherAgentId !== undefined;
}

function duplicate(rows: Draft[], index: number) {
  const row = rows[index]!;
  return (
    completeLink(row) &&
    rows.some((other, j) => j < index && completeLink(other) && sameLink(row, other))
  );
}

export function readyLinks(rows: Draft[]): rows is ProjectLink[] {
  return rows.every((row, i) => completeLink(row) && !duplicate(rows, i));
}

const botLabel = (name: string) => (sameName(name, 'All bots') ? `“${name}”` : name);

function BotChoice({
  project,
  value,
  onChange,
}: {
  project: Project;
  value?: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <div className="field">
      <label>Bots in {project.name}</label>
      <Dropdown
        label={`Bots in ${project.name}`}
        placeholder="Choose a bot"
        value={value === null ? 0 : (value ?? -1)}
        options={[
          ...project.bots.map(({ id, name }) => ({ value: id, label: botLabel(name) })),
          { value: 0, label: 'All bots', sub: 'Includes bots you add later' },
        ]}
        onChange={(v) => onChange(v || null)}
      />
    </div>
  );
}

function endpoint(project: Project, bot: number | null) {
  const name = bot === null ? 'All bots' : botLabel(project.bots.find((b) => b.id === bot)!.name);
  return `${name} in ${project.name}`;
}

/** Keep both ends visible. Saving the enclosing rules form applies the changes together. */
export function LinkFields({
  projectId,
  choices,
  rows,
  onChange,
}: {
  projectId: number;
  choices: LinkChoices;
  rows: Draft[];
  onChange: (rows: Draft[]) => void;
}) {
  const projects = choices.projects.map((p) => ({
    ...p,
    name: linkProjectLabel(p, choices.projects),
  }));
  const here = projects.find((p) => p.id === projectId);
  const others = projects.filter((p) => p.id !== projectId);
  if (!here || !others.length) return null;

  const count = rows.filter(completeLink).length;
  return (
    <details className="team-more">
      <summary>
        <ChevronRightIcon size={14} className="team-more-chevron" />
        <span>Links to other projects</span>
        <span className="team-more-meta">
          {count ? `${count} ${count === 1 ? 'link' : 'links'}` : 'Off'}
        </span>
      </summary>
      <div className="team-more-body project-links">
        <p>
          Linked bots can ask each other for help. Each works in its own project. Only messages and
          replies cross the link.
        </p>
        {rows.map((row, i) => {
          const there = others.find((p) => p.id === row.projectId);
          const remove = () => onChange(rows.filter((_, j) => j !== i));
          const change = (next: Draft) => onChange(rows.map((r, j) => (i === j ? next : r)));
          if (completeLink(row) && there && choices.links.includes(row)) {
            const from = endpoint(here, row.agentId);
            const to = endpoint(there, row.otherAgentId);
            return (
              <div
                className="project-link-row"
                key={`${row.agentId}.${row.projectId}.${row.otherAgentId}`}
              >
                <LinkIcon size={16} />
                <span>
                  {from}
                  <br />
                  {to}
                </span>
                <ConfirmDelete
                  small
                  label={`Remove link between ${from} and ${to}`}
                  heading="Remove this link?"
                  message={`When you save, messages waiting between ${from} and ${to} on this link will be cancelled. Work already received can finish, but its answer will stay there.`}
                  confirmLabel="Remove link"
                  onConfirm={remove}
                />
              </div>
            );
          }
          return (
            <div className="project-link-edit" key={i}>
              <div className="project-link-row">
                <div className="field">
                  <label>Other project</label>
                  <Dropdown
                    label="Other project"
                    placeholder="Choose a project"
                    value={row.projectId ?? -1}
                    options={others.map((p) => ({ value: p.id, label: p.name }))}
                    onChange={(id) => change({ projectId: id, agentId: row.agentId })}
                  />
                </div>
                <button
                  type="button"
                  className="icon-round"
                  aria-label="Discard new link"
                  onClick={remove}
                >
                  <CloseIcon />
                </button>
              </div>
              {there && (
                <div className="project-link-ends">
                  <BotChoice
                    project={here}
                    value={row.agentId}
                    onChange={(agentId) => change({ ...row, agentId })}
                  />
                  <BotChoice
                    project={there}
                    value={row.otherAgentId}
                    onChange={(otherAgentId) => change({ ...row, otherAgentId })}
                  />
                </div>
              )}
              {duplicate(rows, i) && (
                <div className="error-banner" role="alert">
                  This link is already on the list.
                </div>
              )}
            </div>
          );
        })}
        {readyLinks(rows) && (
          <button type="button" className="btn btn-sm" onClick={() => onChange([...rows, {}])}>
            <PlusIcon size={15} /> Add link
          </button>
        )}
      </div>
    </details>
  );
}
