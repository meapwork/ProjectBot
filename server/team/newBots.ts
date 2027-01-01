import type { Db } from '../db.js';
import { providerStatuses } from '../agents/providers.js';
import type {
  ModelDefaultsPatch,
  ModelKind,
  ModelPlan,
  ModelTarget,
  ProjectDefaultsView,
  TeamDefaultsView,
} from '../../shared/team.js';
import { TOOL_ORDER } from '../../shared/tools.js';
import { deleteSetting, getSetting, listProjectNames, setSetting } from '../store.js';

export const installedTools = async () =>
  (await providerStatuses()).filter((p) => p.available).map((p) => p.id);

const key = (scope: number | null, kind: ModelKind) =>
  scope === null ? `new-${kind}s-start-with` : `project-${kind}-model-${scope}`;

const single = (target: ModelTarget): ModelPlan => ({ targets: [target], switchAtPercent: null });

export function clearProjectModels(db: Db, projectId: number) {
  deleteSetting(db, key(projectId, 'bot'));
  deleteSetting(db, key(projectId, 'subagent'));
}

/** Read the old single choice in place. Only the owner changing it writes the new shape. */
function saved(db: Db, scope: number | null, kind: ModelKind): ModelPlan | null {
  const value = getSetting<ModelTarget | ModelPlan>(db, key(scope, kind));
  return value && ('targets' in value ? value : single(value));
}

function resolve(
  db: Db,
  scope: number | null,
  installed: readonly string[],
  parent?: ProjectDefaultsView,
) {
  const bot = saved(db, scope, 'bot');
  const subagent = saved(db, scope, 'subagent');
  const usable = (plan: ModelPlan | null) =>
    plan && installed.includes(plan.targets[0]!.providerId) ? plan : null;
  const first = TOOL_ORDER.find((id) => installed.includes(id));
  const fallback = first
    ? single({ providerId: first, model: null, reasoningEffort: null, accountId: null })
    : null;
  const botPlan = usable(bot) ?? parent?.botPlan ?? fallback;
  // A project's choice for its bots also serves its subagents unless they have their own.
  const subagentPlan = usable(subagent) ?? usable(bot) ?? parent?.subagentPlan ?? botPlan;
  return {
    bot: bot?.targets[0] ?? null,
    subagent: subagent?.targets[0] ?? null,
    effectiveBot: botPlan?.targets[0] ?? null,
    effectiveSubagent: subagentPlan?.targets[0] ?? null,
    botPlan,
    subagentPlan,
  };
}

export function globalDefaults(db: Db, installed: readonly string[]) {
  return resolve(db, null, installed);
}

export function projectDefaults(db: Db, projectId: number, installed: readonly string[]) {
  return resolve(db, projectId, installed, globalDefaults(db, installed));
}

export function newBotModel(db: Db, installed: readonly string[]): ModelTarget | null {
  return globalDefaults(db, installed).effectiveBot;
}

export function allDefaults(
  db: Db,
  projects: readonly { id: number; name: string }[],
  installed: readonly string[],
): TeamDefaultsView {
  const global = globalDefaults(db, installed);
  const counts = db
    .prepare(
      `SELECT
    (SELECT count(*) FROM team_agents WHERE inherit_models = 0) AS customBots,
    (SELECT count(*) FROM specialists WHERE inherit_models = 0) AS customSubagents`,
    )
    .get()!;
  return {
    ...global,
    customBots: Number(counts.customBots),
    customSubagents: Number(counts.customSubagents),
    projects: projects.map((p) => ({
      projectId: p.id,
      projectName: p.name,
      ...resolve(db, p.id, installed, global),
    })),
  };
}

/** Older editors send just a first choice. Keep the backups and switch point they cannot show. */
function writeChoice(
  db: Db,
  scope: number | null,
  kind: ModelKind,
  choice: ModelPlan | ModelTarget | null,
  before: ModelPlan | null,
) {
  const setting = key(scope, kind);
  if (!choice) return deleteSetting(db, setting);
  let plan: ModelPlan;
  if ('targets' in choice) plan = choice;
  else {
    const backups =
      before?.targets
        .slice(1)
        .filter(
          (t) =>
            t.providerId !== choice.providerId ||
            t.model !== choice.model ||
            t.reasoningEffort !== choice.reasoningEffort,
        ) ?? [];
    plan = { targets: [choice, ...backups], switchAtPercent: before?.switchAtPercent ?? null };
  }
  // Pools choose the login at dispatch. Pins belong only to individual definitions.
  setSetting(db, setting, {
    switchAtPercent: plan.targets.length > 1 ? plan.switchAtPercent : null,
    targets: plan.targets.map((t) => ({ ...t, accountId: null })),
  });
}

/** Materialize on a settings write so every dispatch path sees the same list without a
 * settings query for each bot on each poll. Running attempts keep their own snapshots. */
function change(
  db: Db,
  scope: number | null,
  patch: ModelDefaultsPatch,
  installed: readonly string[],
  applyToAll = false,
) {
  db.exec('SAVEPOINT shared_models');
  try {
    const before =
      scope === null ? globalDefaults(db, installed) : projectDefaults(db, scope, installed);
    if (patch.bot !== undefined) writeChoice(db, scope, 'bot', patch.bot, before.botPlan);
    if (patch.subagent !== undefined)
      writeChoice(db, scope, 'subagent', patch.subagent, before.subagentPlan);
    const projects = scope === null ? listProjectNames(db).map((p) => p.id) : [scope];
    if (applyToAll) {
      deleteSetting(db, key(null, 'subagent'));
      for (const id of projects) clearProjectModels(db, id);
    }
    const bots =
      db.prepare(`UPDATE team_agents SET targets_json = ?, switch_at_percent = ?, inherit_models = 1
      WHERE project_id = ? AND (inherit_models = 1 OR ?)
      AND (inherit_models = 0 OR targets_json <> ? OR switch_at_percent IS NOT ?)`);
    const subs =
      db.prepare(`UPDATE specialists SET targets = ?, switch_at_percent = ?, inherit_models = 1, updated_at = ?
      WHERE project_id IS ? AND (inherit_models = 1 OR ?)
      AND (inherit_models = 0 OR targets <> ? OR switch_at_percent IS NOT ?)`);
    const at = new Date().toISOString();
    const global = globalDefaults(db, installed);
    for (const id of scope === null ? [null, ...projects] : projects) {
      const { botPlan, subagentPlan } = id === null ? global : resolve(db, id, installed, global);
      if (patch.bot !== undefined && id !== null && botPlan) {
        const targets = JSON.stringify(botPlan.targets);
        bots.run(
          targets,
          botPlan.switchAtPercent,
          id,
          Number(applyToAll),
          targets,
          botPlan.switchAtPercent,
        );
      }
      if (subagentPlan) {
        const targets = JSON.stringify(subagentPlan.targets);
        subs.run(
          targets,
          subagentPlan.switchAtPercent,
          at,
          id,
          Number(applyToAll),
          targets,
          subagentPlan.switchAtPercent,
        );
      }
    }
    db.exec('RELEASE shared_models');
  } catch (error) {
    db.exec('ROLLBACK TO shared_models; RELEASE shared_models');
    throw error;
  }
}

export function setNewBotModel(
  db: Db,
  target: ModelTarget,
  installed: readonly string[] = TOOL_ORDER,
): void {
  setGlobalDefaults(db, { bot: target }, installed);
}

export function setGlobalDefaults(
  db: Db,
  patch: ModelDefaultsPatch & { applyToAll?: boolean },
  installed: readonly string[] = TOOL_ORDER,
): void {
  change(db, null, patch, installed, patch.applyToAll);
}

export function setProjectDefaults(
  db: Db,
  projectId: number,
  patch: ModelDefaultsPatch,
  installed: readonly string[] = TOOL_ORDER,
): void {
  change(db, projectId, patch, installed);
}
