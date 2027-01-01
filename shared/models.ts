// The models an AI tool offers, as the tool itself lists them.
import { sameName } from './names.js';

export interface ToolModel {
  /** What the tool takes as the model's name. */
  id: string;
  /** The model that a short name such as "haiku" stands for today, when the tool says so. */
  fullName?: string;
  label: string;
  description: string | null;
  /** Effort levels it takes, weakest first. Empty when there is nothing to choose. */
  efforts: string[];
  /** The tool's own choice when none is given. */
  isDefault: boolean;
}

export interface ToolModels {
  models: ToolModel[];
  /** When the tool was asked, or null when it has not answered yet. */
  asOf: string | null;
  /** Why the last try gave nothing. */
  error: string | null;
  /** Some pool members are still answering. Ask again for the combined list. */
  pending?: boolean;
}

/** A picker only offers names it can send back. Keep the CLI's hint for reading
 * old choices with no model id, without turning it into a second choice. */
export function namedModels(models: ToolModel[]): ToolModel[] {
  const alias = models.find((m) => m.id === 'default');
  if (!alias) return models;
  const named = models.filter((m) => m.id !== 'default');
  const match =
    named.find(
      (m) => alias.fullName && (m.id === alias.fullName || m.fullName === alias.fullName),
    ) ?? named.find((m) => alias.label && sameName(m.label, alias.label));
  if (match) return named.map((m) => (m === match ? { ...m, isDefault: true } : m));
  if (alias.fullName && alias.fullName !== 'default') {
    named.unshift({
      ...alias,
      id: alias.fullName,
      label: /^default\b/i.test(alias.label) ? alias.fullName : alias.label,
    });
  }
  return named;
}
