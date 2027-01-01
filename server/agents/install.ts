// What the Install button in Settings runs: scripts/install-tool.mjs, which downloads a CLI into the
// app's own folder and verifies it. The recipe is shown before anything runs, and nothing runs
// without the explicit install POST. Vendor install scripts and `npm install -g` are never used:
// they write to the computer's own copy.

import type { AgentProvider, InstallRecipe } from '../../shared/types.js';
import { installerScript, toolsRoot } from './managedTools.js';

const SOURCES: Record<string, { from: string; docUrl: string }> = {
  claude: {
    from: 'the npm package @anthropic-ai/claude-code',
    docUrl: 'https://docs.anthropic.com/en/docs/claude-code/setup',
  },
  codex: {
    from: 'the npm package @openai/codex',
    docUrl: 'https://github.com/openai/codex#readme',
  },
  grok: {
    from: 'the npm package @xai-official/grok',
    docUrl: 'https://docs.x.ai/build/overview',
  },
  opencode: {
    from: 'the npm package opencode-ai',
    docUrl: 'https://opencode.ai/docs',
  },
  antigravity: {
    from: 'the GitHub releases of google-antigravity/antigravity-cli',
    docUrl: 'https://github.com/google-antigravity/antigravity-cli#readme',
  },
  muse: {
    from: 'the Meta Muse Code stable release channel',
    docUrl: 'https://dev.meta.ai/docs/muse-code',
  },
  copilot: {
    from: 'the GitHub releases of github/copilot-cli',
    docUrl: 'https://github.com/github/copilot-cli#readme',
  },
  cline: {
    from: 'the npm package cline',
    docUrl: 'https://github.com/cline/cline#readme',
  },
  devin: {
    from: 'the Cognition Devin CLI release manifest',
    docUrl: 'https://devin.ai',
  },
  mistral: {
    from: 'the GitHub releases of mistralai/mistral-vibe',
    docUrl: 'https://github.com/mistralai/mistral-vibe#readme',
  },
};

/** The recipe for a provider on a platform (pure but for the app's folder). */
export function recipeFor(
  provider: Pick<AgentProvider, 'id'>,
  platform: string = process.platform,
  root: string | null = toolsRoot(),
): InstallRecipe | null {
  const source = Object.hasOwn(SOURCES, provider.id) ? SOURCES[provider.id]! : null;
  if (!source || !root || !['win32', 'darwin', 'linux'].includes(platform)) return null;
  return {
    label: `Download from ${source.from}`,
    detail:
      "It is checked against the hash its publisher gives, then unpacked into ProjectBot's own " +
      'folder. ProjectBot uses that copy. A copy already on this computer is not changed.',
    docUrl: source.docUrl,
    command: [process.execPath, installerScript(), 'install', provider.id, root],
  };
}
