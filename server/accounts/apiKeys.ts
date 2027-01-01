// An account can be an API key instead of a sign-in. The key lies encrypted in the database (vault/key.ts),
// and is given to a process only at its start. It bills for each use, so work goes to it only where the
// owner named it: it is never in the pool.

interface KeyKind {
  /** The variable the tool reads a key from. */
  variable: string;
  /** The provider's list of models: it says whether a key is good, and costs nothing. */
  url?: string;
  headers?(key: string): Record<string, string>;
  /** What the direct connection has to sign in with. Without it the variable is enough. */
  method?: string;
  /** True when the provider offers no free key-check endpoint; the CLI checks it at runtime. */
  localOnly?: true;
}

export const API_KEYS: Record<string, KeyKind> = {
  claude: {
    variable: 'ANTHROPIC_API_KEY',
    url: 'https://api.anthropic.com/v1/models?limit=1',
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }),
  },
  codex: {
    variable: 'CODEX_API_KEY',
    url: 'https://api.openai.com/v1/models',
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
  },
  antigravity: {
    variable: 'GEMINI_API_KEY',
    url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
    headers: (key) => ({ 'x-goog-api-key': key }),
    method: 'gemini-api-key',
  },
  grok: {
    variable: 'XAI_API_KEY',
    url: 'https://api.x.ai/v1/models',
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
    method: 'xai.api_key',
  },
  copilot: {
    variable: 'COPILOT_GITHUB_TOKEN',
    url: 'https://api.github.com/user',
    headers: (key) => ({
      Authorization: `Bearer ${key}`,
      'X-GitHub-Api-Version': '2022-11-28',
    }),
  },
  mistral: {
    variable: 'MISTRAL_API_KEY',
    url: 'https://api.mistral.ai/v1/models',
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
  },
  muse: {
    variable: 'META_API_KEY',
    localOnly: true,
  },
};

/**
 * Names the variable that holds the key of the account a process runs on. A key that was in the
 * environment before belongs to nobody's choice, and is taken out.
 */
export const KEY_LOGIN = 'PROJECTBOT_KEY_LOGIN';

export const withApiKey = (providerId: string, env: Record<string, string>, key: string) => {
  const { variable } = API_KEYS[providerId]!;
  return { ...env, [variable]: key, [KEY_LOGIN]: variable };
};

const TIMEOUT_MS = 15_000;

/** `refused` only when the provider said that the key is not one. */
export type KeyAnswer = { ok: true } | { error: string; refused?: true };

export async function askApiKey(
  providerId: string,
  name: string,
  key: string,
  url = API_KEYS[providerId]!.url,
): Promise<KeyAnswer> {
  const kind = API_KEYS[providerId]!;
  if (kind.localOnly || !url || !kind.headers) return { ok: true };
  let status: number;
  let text: string;
  try {
    const response = await fetch(url, {
      headers: { ...kind.headers(key), Accept: 'application/json' },
      // The key is for this address only.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    text = await response.text();
  } catch {
    // Not the error's own text: it could repeat the request.
    return { error: `The provider of ${name} could not be reached` };
  }
  // xAI and Google answer 400 for a key that is not one.
  if (status === 401 || (status === 400 && /api.?key/i.test(text)))
    return { error: `The provider of ${name} does not accept this key`, refused: true };
  // A key with limited rights may not list models, and one that is busy is still a key.
  if (status < 300 || status === 403 || status === 429) return { ok: true };
  return { error: `The provider of ${name} answered with an error (${status})` };
}
