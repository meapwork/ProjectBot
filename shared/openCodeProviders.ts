export interface OpenCodeCustomModel {
  id: string;
  name: string;
}

export interface OpenCodeCustomProvider {
  id: string;
  name: string;
  baseURL: string;
  hasApiKey: boolean;
  models: OpenCodeCustomModel[];
}

export interface OpenCodeCustomProviderInput {
  id: string;
  name: string;
  baseURL: string;
  /** Omit or leave empty to keep an existing key; pass null to remove it. */
  apiKey?: string | null;
  models: OpenCodeCustomModel[];
}

export interface DetectedLocalServer {
  id: string;
  name: string;
  baseURL: string;
  models: OpenCodeCustomModel[];
  saved: boolean;
}

export interface CustomProviderPreset {
  id: string;
  name: string;
  baseURL: string;
  needsKey: boolean;
}

/** Common OpenAI-compatible endpoints (local servers and API gateways, inspired by OpenMausBot). */
export const CUSTOM_PROVIDER_PRESETS: readonly CustomProviderPreset[] = [
  { id: 'ollama', name: 'Ollama', baseURL: 'http://127.0.0.1:11434/v1', needsKey: false },
  { id: 'lm-studio', name: 'LM Studio', baseURL: 'http://127.0.0.1:1234/v1', needsKey: false },
  { id: 'vllm', name: 'vLLM', baseURL: 'http://127.0.0.1:8000/v1', needsKey: false },
  { id: 'openrouter', name: 'OpenRouter', baseURL: 'https://openrouter.ai/api/v1', needsKey: true },
  { id: 'deepseek', name: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', needsKey: true },
  { id: 'groq', name: 'Groq', baseURL: 'https://api.groq.com/openai/v1', needsKey: true },
  { id: 'zai', name: 'Z.ai', baseURL: 'https://api.z.ai/api/paas/v4', needsKey: true },
  { id: 'venice', name: 'Venice', baseURL: 'https://api.venice.ai/api/v1', needsKey: true },
  { id: 'mistral', name: 'Mistral', baseURL: 'https://api.mistral.ai/v1', needsKey: true },
  {
    id: 'qwen',
    name: 'Qwen (Model Studio)',
    baseURL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    needsKey: true,
  },
];

// Only verified provider hosts we already have an official mark for; exact hostname match only.
const HOST_ICONS: readonly (readonly [RegExp, string])[] = [
  [/^(?:[a-z0-9-]+\.)?api\.openai\.com$/, 'codex'],
  [/^api\.anthropic\.com$/, 'claude'],
  [/^(?:generativelanguage|(?:[a-z0-9-]+-)?aiplatform)\.googleapis\.com$/, 'antigravity'],
  [/^api\.x\.ai$/, 'grok'],
  [/^(?:api\.llama\.com|api\.meta\.ai)$/, 'muse'],
  [/^(?:api|codestral)\.mistral\.ai$/, 'mistral'],
];

/** Returns a verified ProjectBot ProviderIcon ID from an endpoint hostname, or `'custom'`. */
export function serverIconId(baseURL: string): string {
  let host: string;
  try {
    const parsed = new URL(baseURL);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'custom';
    host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return 'custom';
  }
  return HOST_ICONS.find(([re]) => re.test(host))?.[1] ?? 'custom';
}
