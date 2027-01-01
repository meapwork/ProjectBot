import type { BotRules } from './team.js';
import { sameName } from './names.js';

/** A two-way link, seen from the project whose rules are open. Null includes future bots. */
export interface ProjectLink {
  agentId: number | null;
  projectId: number;
  otherAgentId: number | null;
}

export interface LinkChanges {
  revision: string;
  links: ProjectLink[];
}

export interface LinkChoices extends LinkChanges {
  rules: BotRules;
  projects: { id: number; name: string; bots: { id: number; name: string }[] }[];
}

export const sameLink = (a: ProjectLink, b: ProjectLink) =>
  a.projectId === b.projectId && a.agentId === b.agentId && a.otherAgentId === b.otherAgentId;

type NamedProject = { id: number; name: string };

/** Use the same project number in the chooser, bot roster and confirmation. */
export function linkProjectLabel(project: NamedProject, all: NamedProject[], space?: number) {
  const { id, name } = project;
  const duplicate = all.some((other) => other.id !== id && sameName(other.name, name));
  if (space === undefined) return duplicate ? `${name} (#${id})` : name;
  const suffix = duplicate || name.length > space ? ` #${id}` : '';
  const room = space - suffix.length;
  return (name.length > room ? name.slice(0, room - 1).trimEnd() + '…' : name) + suffix;
}
