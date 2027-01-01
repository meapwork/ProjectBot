import { createHash } from 'node:crypto';
import { byName } from '../../shared/names.js';
import {
  linkProjectLabel,
  sameLink,
  type LinkChoices,
  type LinkChanges,
  type ProjectLink,
} from '../../shared/teamLinks.js';
import { listProjectNames } from '../store.js';
import { projectRules } from './rules.js';
import { TeamError } from './service.js';
import type { AgentRow, MessageRow, TeamStore } from './store.js';

type Saved = ProjectLink & { id: number };

const matches = (link: Saved, from: number, to: number) =>
  (link.agentId === null || link.agentId === from) &&
  (link.otherAgentId === null || link.otherAgentId === to);

/** A slash cannot begin a local bot name. Bot numbers are never reused. */
export const linkedAddress = (id: number) => `/bot/${id}`;

/** One permission in both directions. Keep it separate from the local chat and channel rules. */
export class ProjectLinks {
  constructor(private store: TeamStore) {}

  private rows(project: number): Saved[] {
    return this.store.db
      .prepare(
        `SELECT id, agent_a AS agentId, project_b AS projectId, agent_b AS otherAgentId
       FROM team_project_links WHERE project_a = ?1
       UNION ALL
       SELECT id, agent_b AS agentId, project_a AS projectId, agent_a AS otherAgentId
       FROM team_project_links WHERE project_b = ?1 ORDER BY id`,
      )
      .all(project) as unknown as Saved[];
  }

  /** Read the rules with the form. A stale link edit must never undo a newer approval rule. */
  choices(project: number): LinkChoices {
    const db = this.store.db;
    const rows = this.rows(project);
    const rules = projectRules(db, project);
    const bots = new Map<number, { id: number; name: string }[]>();
    for (const { id, project_id, name } of db
      .prepare('SELECT id, project_id, name FROM team_agents')
      .all() as Pick<AgentRow, 'id' | 'project_id' | 'name'>[]) {
      const group = bots.get(project_id) ?? [];
      group.push({ id, name });
      bots.set(project_id, group);
    }
    const projects = listProjectNames(db).map(({ id, name }) => ({
      id,
      name,
      bots: byName(bots.get(id) ?? []),
    }));
    // Project numbers can be reused. Bind the form to the original folders too.
    const versions = db.prepare('SELECT id, created_at, path FROM projects ORDER BY id').all();
    const revision = createHash('sha256')
      .update(JSON.stringify([project, versions, projects, rows, rules]))
      .digest('hex');
    return {
      rules,
      projects,
      revision,
      links: rows.map(({ agentId, projectId, otherAgentId }) => ({
        agentId,
        projectId,
        otherAgentId,
      })),
    };
  }

  /** Called inside the transaction that saves the rules. Keep the IDs of unchanged links. */
  save(project: number, changes: LinkChanges): void {
    const { projects, revision } = this.choices(project);
    if (revision !== changes.revision)
      throw new TeamError(
        409,
        'The rules, projects, bots or links changed. Reopen the rules and try again.',
      );
    const includes = (id: number, bot: number | null) =>
      projects.some((p) => p.id === id && (bot === null || p.bots.some((a) => a.id === bot)));
    for (const [index, link] of changes.links.entries()) {
      if (link.projectId === project) throw new TeamError(400, 'Choose a different project.');
      if (!includes(project, link.agentId) || !includes(link.projectId, link.otherAgentId))
        throw new TeamError(400, 'Choose a bot from each project or all its bots.');
      if (changes.links.some((other, i) => i < index && sameLink(link, other)))
        throw new TeamError(400, 'This link is already on the list.');
    }
    const before = this.rows(project);
    const db = this.store.db;
    for (const row of before)
      if (!changes.links.some((l) => sameLink(row, l)))
        db.prepare('DELETE FROM team_project_links WHERE id = ?').run(row.id);
    for (const link of changes.links) {
      if (before.some((row) => sameLink(row, link))) continue;
      const { projectId: other, agentId: here, otherAgentId: there } = link;
      const add = db.prepare(
        'INSERT INTO team_project_links (project_a, agent_a, project_b, agent_b) VALUES (?, ?, ?, ?)',
      );
      if (project < other) add.run(project, here, other, there);
      else add.run(other, there, project, here);
      this.store.forgetBriefings(other);
    }
  }

  /** Never hand another project the instructions, threads, usage or activity of a bot. */
  roster(from: AgentRow) {
    const seen = new Set<number>();
    const links = this.rows(from.project_id).filter(
      (link) => link.agentId === null || link.agentId === from.id,
    );
    if (!links.length) return [];
    const projects = listProjectNames(this.store.db);
    return links.flatMap((link) => {
      const project = linkProjectLabel(
        projects.find((p) => p.id === link.projectId)!,
        projects,
      );
      return this.store.agents(link.projectId).flatMap(({ id, name }) => {
        if (!matches(link, from.id, id) || seen.has(id)) return [];
        seen.add(id);
        return [{ project, name, address: linkedAddress(id) }];
      });
    });
  }

  /** The first matching link owns this delivery, even if another also covers the pair. */
  resolve(from: AgentRow, address: string) {
    const id = /^\/bot\/([1-9]\d*)$/.exec(address)?.[1];
    const agent = id && Number.isSafeInteger(+id) ? this.store.agent(+id) : null;
    const link =
      agent &&
      this.rows(from.project_id).find(
        (row) => row.projectId === agent.project_id && matches(row, from.id, agent.id),
      );
    if (!agent || !link) throw new TeamError(403, 'Choose a linked bot from list_agents.');
    return { agent, thread: this.store.mainThread(agent.id), link: link.id };
  }

  /** Check the exact permission at handoff, including in the reverse direction for a result. */
  permits(m: MessageRow): boolean {
    if (m.project_link === null) return true;
    const source = m.from_thread && this.store.thread(m.from_thread);
    const target = this.store.thread(m.to_thread);
    if (!source || !target || source.room_id || target.room_id) return false;
    const from = this.store.agent(source.agent_id)!;
    const to = this.store.agent(target.agent_id)!;
    return this.rows(from.project_id).some(
      (row) =>
        row.id === m.project_link &&
        row.projectId === to.project_id &&
        matches(row, from.id, to.id),
    );
  }
}
