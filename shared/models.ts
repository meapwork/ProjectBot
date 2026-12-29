// The models an AI tool offers, as the tool itself lists them.

export interface ToolModel {
  /** What the tool takes as the model's name. */
  id: string;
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
}
