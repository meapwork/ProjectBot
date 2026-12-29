// Google lets an app pass on what it reads in Gmail, Drive and the like only to an AI that does not train on it
// (docs/OWN-APP.md). The app cannot see that setting, so the owner says it for each AI login.

export interface TrainingLogin {
  providerId: string;
  /** null is the computer's own login. */
  accountId: number | null;
  tool: string;
  label: string;
  email: string | null;
  /** The owner said that this login's AI does not train on what it is sent. */
  off: boolean;
}

/** Stands for the owner's own Gemini or OpenAI key (docs/REALTIME.md). */
export const FAST_CONTROL = 'fast-control';

/** Where the owner finds it, by AI tool. Read on 2026-12-29. */
export const TRAINING_HELP: Record<string, { how: string; url: string }> = {
  claude: {
    how: 'Free, Pro and Max: turn off model training on this page. Team, Enterprise and API do not train.',
    url: 'https://claude.ai/settings/data-privacy-controls',
  },
  codex: {
    how: 'Free, Plus and Pro: turn off “Improve the model for everyone” in ChatGPT, under Data controls. Business and API do not train unless you allow it.',
    url: 'https://help.openai.com/en/articles/5722486-how-your-data-is-used-to-improve-model-performance',
  },
  antigravity: {
    how: 'Turn off the use of your data in its settings. Google’s terms don’t promise that this ends all training for personal accounts, so read them first.',
    url: 'https://antigravity.google/terms',
  },
  grok: {
    how: 'Personal accounts: turn off “Improve the Model” on grok.com, under Settings, Data. Business accounts don’t train.',
    url: 'https://spacexsi.com/legal/faq',
  },
  [FAST_CONTROL]: {
    how: 'Free Gemini keys train on what they are sent, so tick this only for a key with billing turned on. OpenAI keys don’t train unless you allow it.',
    url: 'https://aistudio.google.com/docs/terms',
  },
  opencode: {
    how: 'Don’t use models that train on what they are sent. Several of the free ones do, and with a key of your own the terms of that provider count.',
    url: 'https://opencode.ai/docs/zen',
  },
};

/** One of Google's own servers, whoever's client signs in to it. */
export const isGoogle = (url: string | null): boolean =>
  !!url && URL.canParse(url) && new URL(url).hostname.endsWith('.googleapis.com');
