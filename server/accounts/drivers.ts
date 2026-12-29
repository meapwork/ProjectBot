// What differs between CLIs. Another CLI is one more entry here.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SignInMethod } from '../../shared/accounts.js';
import { agyLoginInUse, parseAgyCredential } from '../agents/antigravityNative.js';
import { grokHome, parseGrokAuth } from '../agents/grokAccounts.js';
import { AGY_HOME_ENV, agyInHome, agyTokenFile } from './antigravityHome.js';

export interface LoginReading {
  signedIn: boolean;
  email?: string;
  /** Organisation or workspace, so one person's two subscriptions count as two logins. */
  org?: string;
  /** In words, such as "Max 5x". */
  plan?: string;
  /** The name of the team or organisation, or PERSONAL. */
  team?: string;
}

const PERSONAL = 'Personal';
const SHARED_PLAN = /team|business|enterprise|edu/i;
/** `max_5x` is "Max 5x". */
const planWords = (value: unknown) => {
  const words = text(value)?.replaceAll('_', ' ');
  return words && words[0]!.toUpperCase() + words.slice(1);
};
/** Everyone has an organisation at Claude; without a team it is named after the address. */
const claudeTeam = (name: unknown, email: unknown) =>
  text(name) && (name === `${String(email)}'s Organization` ? PERSONAL : text(name));

export interface AccountDriver {
  id: string;
  name: string;
  command: string;
  /** What a process of an added home gets in its environment. */
  env(home: string): Record<string, string>;
  /** Variables that would win over the login in a home folder. */
  overrides: string[];
  /** The arguments of a command that runs in an added home. */
  args(home: string, args: string[]): string[];
  signIn: Partial<Record<SignInMethod, string[]>>;
  /** Null when the CLI has no such command: then `look` reads who is signed in. */
  status: string[] | null;
  /** Null when there is none for one home alone: then `forget` deletes the login there. */
  logout: string[] | null;
  pasteCode: boolean;
  /** Its added logins are keys, without a home of their own (openCodeKey.ts). */
  byKey?: true;
  /** What it can do without a login on this computer. */
  without?: string;
  /** Why its logins may not take turns by themselves. */
  noPool?: string;
  /** How a one-time code to type on the sign-in page looks in the CLI's output. */
  deviceCode?: RegExp;
  prepareHome?(home: string, apiKey?: boolean): void;
  /**
   * Reads the status command's result. `home` is undefined for the computer's own login. Returns
   * null when the output says nothing either way.
   */
  read(result: { code: number; stdout: string }, home?: string): LoginReading | null;
  /** Who is signed in, from the login file: of a home, or of this computer. */
  look?(home?: string): LoginReading | Promise<LoginReading>;
  forget?(home: string): void;
}

const NOBODY: LoginReading = { signedIn: false };
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

function object(json: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(json) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Email, workspace and plan from the id token of a Codex home. No other token is looked at. */
function codexIdentity(home: string): Omit<LoginReading, 'signedIn'> {
  try {
    const auth = object(readFileSync(path.join(home, 'auth.json'), 'utf8'));
    const tokens = auth?.tokens as { id_token?: unknown; account_id?: unknown } | undefined;
    const payload = text(tokens?.id_token)?.split('.')[1];
    const claims = payload ? object(Buffer.from(payload, 'base64url').toString('utf8')) : null;
    const openai = claims?.['https://api.openai.com/auth'] as
      { chatgpt_account_id?: unknown; chatgpt_plan_type?: unknown } | undefined;
    const org = text(tokens?.account_id) ?? text(openai?.chatgpt_account_id);
    const type = text(openai?.chatgpt_plan_type);
    return {
      email: text(claims?.email),
      org,
      // Its name is not in the login. One person's two workspaces are told apart by this.
      team: org && type && SHARED_PLAN.test(type) ? `Workspace ${org.slice(0, 4)}` : undefined,
      plan: planWords(type),
    };
  } catch {
    return {};
  }
}

export const DRIVERS: AccountDriver[] = [
  {
    id: 'claude',
    name: 'Claude',
    command: 'claude',
    env: (home) => ({ CLAUDE_CONFIG_DIR: home }),
    overrides: [
      'CLAUDE_CONFIG_DIR',
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_AUTH_TOKEN',
      'CLAUDE_CODE_OAUTH_TOKEN',
    ],
    args: (_home, args) => args,
    // One command for both: the CLI opens a browser and also prints a link whose page gives a
    // code to paste.
    signIn: {
      browser: ['auth', 'login', '--claudeai'],
      code: ['auth', 'login', '--claudeai'],
    },
    status: ['auth', 'status'],
    logout: ['auth', 'logout'],
    pasteCode: true,
    read({ stdout }) {
      const status = object(stdout);
      if (typeof status?.loggedIn !== 'boolean') return null;
      return {
        signedIn: status.loggedIn,
        email: text(status.email),
        org: text(status.orgId),
        plan: planWords(status.planTier) ?? planWords(status.subscriptionType),
        team: claudeTeam(status.orgName, status.email),
      };
    },
  },
  {
    id: 'codex',
    name: 'Codex',
    command: 'codex',
    env: (home) => ({ CODEX_HOME: home }),
    overrides: ['CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'],
    args: (_home, args) => ['-c', 'cli_auth_credentials_store="file"', ...args],
    signIn: { browser: ['login'], code: ['login', '--device-auth'] },
    status: ['login', 'status'],
    logout: ['logout'],
    pasteCode: false,
    // Followed by whitespace, so a code split across two chunks is not taken short.
    deviceCode: /\b[A-Z0-9]{4}-[A-Z0-9]{4,6}(?=\s)/,
    // Sessions started in this home must find the login in the same place the sign-in put it.
    prepareHome(home, apiKey) {
      // A key is given to each process, and Codex must not write it down.
      const store = apiKey ? 'ephemeral' : 'file';
      writeFileSync(path.join(home, 'config.toml'), `cli_auth_credentials_store = "${store}"\n`, {
        flag: 'wx',
        mode: 0o600,
      });
    },
    read({ code }, home) {
      if (code !== 0 && code !== 1) return null;
      if (code === 1) return { signedIn: false };
      const own = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
      return { signedIn: true, ...codexIdentity(home ?? own) };
    },
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    command: 'agy',
    env: () => AGY_HOME_ENV,
    overrides: [
      'GEMINI_API_KEY',
      'GOOGLE_API_KEY',
      'AGY_ADC_AUTH',
      'AGY_LLM_GATEWAY_URL',
      'AGY_LLM_GATEWAY_API_KEY',
    ],
    args: agyInHome,
    // It prints a link, and the page behind it gives a code to paste. Without a terminal it never
    // opens a browser by itself.
    signIn: { code: ['acp', '--login'] },
    status: null,
    logout: null,
    pasteCode: true,
    noPool:
      'Google can suspend an account when an app switches between logins by itself, so Antigravity logins do not take turns.',
    prepareHome: (home) => void mkdirSync(path.dirname(agyTokenFile(home)), { mode: 0o700 }),
    read: () => null,
    async look(home) {
      try {
        const raw = home ? readFileSync(agyTokenFile(home), 'utf8') : await agyLoginInUse();
        return raw
          ? { signedIn: true, email: text(parseAgyCredential(raw).id_token_email) }
          : NOBODY;
      } catch {
        return NOBODY;
      }
    },
    forget: (home) => rmSync(agyTokenFile(home), { force: true }),
  },
  {
    id: 'grok',
    name: 'Grok',
    command: 'grok',
    env: (home) => ({ GROK_HOME: home }),
    overrides: ['GROK_HOME', 'GROK_CONFIG_DIR', 'XAI_API_KEY'],
    args: (_home, args) => args,
    signIn: { browser: ['login', '--oauth'], code: ['login', '--device-auth'] },
    status: null,
    logout: null,
    pasteCode: false,
    deviceCode: /\b[A-Z0-9]{4}-[A-Z0-9]{4,6}(?=\s)/,
    read: () => null,
    look(home) {
      try {
        const login = parseGrokAuth(readFileSync(grokAuthFile(home ?? grokHome()), 'utf8'));
        const over = !login.renewable && !!login.expiry && Date.parse(login.expiry) <= Date.now();
        // Its id covers the person and the team.
        return { signedIn: !over, email: login.email, org: login.id };
      } catch {
        return NOBODY;
      }
    },
    forget: (home) => rmSync(grokAuthFile(home), { force: true }),
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    command: 'opencode',
    byKey: true,
    without:
      'No OpenCode Go key in OpenCode itself. Its free models and your other providers work without one.',
    env: () => ({}),
    overrides: ['OPENCODE_API_KEY'],
    args: (_home, args) => args,
    signIn: {},
    // It names the providers it has a key of, never the keys.
    status: ['auth', 'list'],
    logout: null,
    pasteCode: false,
    read: ({ code, stdout }) =>
      code === 0 ? { signedIn: /opencode go/i.test(stdout), plan: 'Go' } : null,
  },
];

export const grokAuthFile = (home: string) => path.join(home, 'auth.json');
