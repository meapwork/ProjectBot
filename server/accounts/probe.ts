// Asks a provider, through its own CLI, how much of a login's plan is used. No message is sent, so it
// costs nothing, and an answer proves that the login still works.

import type { UsageWindow } from '../../shared/limits.js';
import { parseAgyUsageOutput } from '../agents/antigravityCliUsage.js';
import { list, num, record, str } from '../agents/structured/channel.js';
import { CLAUDE_ARGS, claudeWindows } from '../agents/structured/claude.js';
import { codexUsage } from '../agents/structured/codex.js';
import { agyUsageHome } from './antigravityHome.js';
import { GOOGLE_VERIFICATION } from './usage.js';
import { claudeWhy, type Why } from './whyNot.js';

export type Answer =
  | { windows: UsageWindow[]; creditsAvailable?: boolean; accountPlan?: string }
  | { error: string; soon?: boolean; waitMs?: number };

export interface Probe {
  args: string[];
  /** The lines to write at the start. */
  hello: object[];
  /** Reads one line, and may write more. Returns the answer once it is there. */
  read(message: Record<string, unknown>, write: (message: object) => void): Answer | null;
  /** For a tool that prints one answer and ends. */
  whole?(output: string): Answer;
  /** Ends the run at once, with these words. */
  stop?(output: string): string | null;
  env?: Record<string, string>;
  /** When it is taken to hang. */
  timeoutMs?: number;
  /** It names no reason for an empty answer, but writes one in its debug log. */
  why?(log: string): Why | null;
  /** What one run on an added home needs, and its end. */
  inHome?(home: string): { env: Record<string, string>; end(): void };
}

const GROK_PERIODS: Record<string, [string, number]> = {
  USAGE_PERIOD_TYPE_DAILY: ['Daily', 1440],
  USAGE_PERIOD_TYPE_WEEKLY: ['Weekly', 10_080],
  USAGE_PERIOD_TYPE_MONTHLY: ['Monthly', 43_200],
};
/** Grok counts credits per period, or spending against a cap. An account may have neither. */
export function grokWindows(billing: unknown): UsageWindow[] {
  const config = record(record(billing).config);
  const period = record(config.currentPeriod);
  const [label, windowMinutes] = GROK_PERIODS[str(period.type)] ?? ['Credits', 0];
  const cap = num(record(config.onDemandCap).val) ?? 0;
  const credits = num(config.creditUsagePercent);
  const spent = cap > 0 ? ((num(record(config.onDemandUsed).val) ?? 0) / cap) * 100 : null;
  const used = credits ?? spent;
  if (used === null) return [];
  const reset = Date.parse(str(period.end) || str(config.billingPeriodEnd));
  return [
    {
      label: credits === null ? 'On-demand' : label,
      windowMinutes,
      usedPercent: Math.min(100, Math.max(0, used)),
      resetsAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
    },
  ];
}

/** Muse prints one JSON object with rolling 5-hour (`window`) and `weekly` allowances. */
export function museUsage(output: string): {
  windows: UsageWindow[];
  accountPlan?: string;
} {
  let parsed: unknown = null;
  for (const line of output.split(/\r?\n/).reverse()) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      parsed = JSON.parse(trimmed);
      break;
    } catch {
      continue;
    }
  }
  const allowance = record(record(parsed).allowance);
  const windows: UsageWindow[] = [];
  const push = (raw: unknown, label: string, windowMinutes: number) => {
    const w = record(raw);
    const used = num(w.usedPercent);
    if (used === null) return;
    const resetsMs = num(w.resetsAtMs);
    windows.push({
      label,
      windowMinutes,
      usedPercent: Math.min(100, Math.max(0, used)),
      resetsAt: resetsMs && Number.isFinite(resetsMs) ? new Date(resetsMs).toISOString() : null,
    });
  };
  push(allowance.window, '5-hour', 300);
  push(allowance.weekly, 'Weekly', 10_080);
  const tier = str(allowance.tier);
  return { windows, ...(tier ? { accountPlan: tier } : {}) };
}

const request = (id: string, subtype: string) => ({
  type: 'control_request',
  request_id: id,
  request: { subtype },
});

export const PROBES: Record<string, Probe> = {
  claude: {
    args: CLAUDE_ARGS,
    why: claudeWhy,
    hello: [request('hello', 'initialize'), request('usage', 'get_usage')],
    read(message) {
      const response = record(message.response);
      if (message.type !== 'control_response' || response.request_id !== 'usage') return null;
      if (response.subtype === 'error') return { error: str(response.error) || 'No answer' };
      const windows = claudeWindows(record(response.response).rate_limits, 1);
      return windows.length ? { windows } : { error: 'Claude gave no plan usage for this login' };
    },
  },
  codex: {
    args: ['app-server'],
    hello: [
      {
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'projectbot', title: 'ProjectBot', version: '1.0.0' } },
      },
    ],
    read(message, write) {
      if (message.id !== 1 && message.id !== 2) return null;
      if (message.error) return { error: str(record(message.error).message) || 'No answer' };
      if (message.id === 1) {
        write({ method: 'initialized' });
        write({ id: 2, method: 'account/rateLimits/read', params: {} });
        return null;
      }
      const reading = codexUsage(record(message.result).rateLimits);
      return reading.windows.length
        ? reading
        : { error: 'Codex gave no plan usage for this login' };
    },
  },
  grok: {
    args: ['agent', '--no-leader', 'stdio'],
    hello: [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'projectbot', version: '1.0.0' },
        },
      },
    ],
    // Never `authenticate`: with a login that has ended it opens a sign-in page.
    read(message, write) {
      if (message.id !== 1 && message.id !== 2) return null;
      if (message.error) return { error: str(record(message.error).message) || 'No answer' };
      if (message.id === 1) {
        write({ jsonrpc: '2.0', id: 2, method: '_x.ai/billing', params: {} });
        return null;
      }
      const windows = grokWindows(message.result);
      return windows.length ? { windows } : { error: 'Grok gave no plan usage for this login' };
    },
  },
  antigravity: {
    args: ['usage', '--json'],
    hello: [],
    read: () => null,
    whole(output) {
      const windows = parseAgyUsageOutput(output)?.limits?.windows;
      return windows?.length
        ? { windows }
        : { error: 'Antigravity gave no plan usage this time', soon: true };
    },
    stop: (output) =>
      /Eligibility check failed|Verify your account|not eligible for Antigravity/i.test(output)
        ? GOOGLE_VERIFICATION
        : /Authentication required|Please sign in/i.test(output)
          ? 'Not logged in'
          : null,
    // As over SSH it prints a sign-in link and does not open a browser.
    timeoutMs: 25_000,
    inHome: agyUsageHome,
    env: { SSH_CONNECTION: '127.0.0.1 0 127.0.0.1 0', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  },
  muse: {
    args: ['usage', '--json'],
    hello: [],
    read: () => null,
    whole(output) {
      const reading = museUsage(output);
      return reading.windows.length
        ? reading
        : { error: 'Muse gave no plan usage for this login', soon: true };
    },
    stop: (output) =>
      /not logged in|run `muse login`|authentication required|please sign in/i.test(output)
        ? 'Not logged in'
        : null,
    timeoutMs: 25_000,
  },
};

/** Whole JSON lines out of chunks that end anywhere. */
export function lines(onMessage: (message: Record<string, unknown>) => void) {
  let rest = '';
  return (chunk: string) => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop()!;
    for (const part of parts)
      try {
        for (const message of list([JSON.parse(part)])) onMessage(message);
      } catch {
        // Not a message: a warning the CLI printed.
      }
  };
}
