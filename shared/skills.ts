/** How to do one kind of work, written once for the bots of a project. */
export interface SkillInput {
  name: string;
  /** When a bot should use it. Bots always see this and the name, and fetch the steps when they need them. */
  when: string;
  steps: string;
  usedBy: 'all' | number[];
}
export interface Skill extends SkillInput {
  id: number;
}
/** Where a skill was copied to, by the names of the projects, and which had one of that name. */
export interface SkillCopied {
  copied: string[];
  kept: string[];
  full: string[];
}

/** One that a bot wrote at the owner's request. It is no skill until the owner adds it. */
export type SkillDraft = Omit<SkillInput, 'usedBy'>;
export const SKILL_NAME_MAX = 40;
export const SKILL_WHEN_MAX = 200;
export const SKILL_STEPS_MAX = 12_000;
/** More than this a bot does not keep apart. */
export const MAX_SKILLS = 30;
