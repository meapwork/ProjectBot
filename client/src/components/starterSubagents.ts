import type {
  SpecialistInput,
  SpecialistProviderId,
  SpecialistTarget,
} from '../../../shared/specialists';
import { specialistsApi } from './specialistsApi';

export const subagentTarget = (
  providerId: SpecialistProviderId,
  model: string | null = null,
): SpecialistTarget => ({ providerId, model, reasoningEffort: null, accountId: null });

export const STARTER_SUBAGENTS: Omit<
  SpecialistInput,
  'projectId' | 'rotation' | 'switchAtPercent'
>[] = [
  {
    name: 'Illustrator',
    purpose:
      'Makes images and saves them into the project. Say what to draw, the size and where to put the file.',
    instructions:
      'Make the image the task asks for with your image generation tool. Copy the finished file into the project folder (where the task says, or a sensible place), and end with the path of each file you saved.',
    access: 'edit',
    timeoutMinutes: 15,
    targets: [subagentTarget('codex', 'gpt-6-luna')],
  },
  {
    name: 'Second opinion',
    purpose: 'Reviews a plan or a diff. Give it the plan, or name the files and commits to read.',
    instructions:
      'Review what the task gives you. Look for mistakes, missed cases and simpler ways. Change nothing. List findings by importance, and say plainly if you find none.',
    access: 'read',
    timeoutMinutes: 10,
    targets: [subagentTarget('codex'), subagentTarget('claude')],
  },
];

/** Gives a new team the starters this computer can run. They serve every project, so once is enough. */
export async function addStarterSubagents(projectId: number, installed: string[]): Promise<void> {
  const have = new Set((await specialistsApi.list(projectId)).map((s) => s.name));
  for (const starter of STARTER_SUBAGENTS) {
    const targets = starter.targets.filter((t) => installed.includes(t.providerId));
    if (have.has(starter.name) || targets.length === 0) continue;
    await specialistsApi.create({
      ...starter,
      targets,
      projectId: null,
      rotation: 'in-order',
      switchAtPercent: null,
    });
  }
}
