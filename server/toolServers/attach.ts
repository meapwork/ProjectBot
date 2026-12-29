/** This app's and GitHub's own, which a server started by a bot's CLI must not find. */
export const OTHERS_KEYS = ['PM_BOARD_TOKEN', 'PB_RUN_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'];

export type Attached =
  | { name: string; argv: string[]; variables: string[] }
  /** `through`: the same server by way of this app, which adds the key or sign-in (proxy.ts). */
  | { name: string; url: string; variable: string | null; through?: string };

/** Adds the servers to the command of Claude Code or Codex. Nothing is written to the project or the CLI's own settings.
 *  Their tools are not allowed ahead: the CLI asks as it does for its own. */
export function withToolServers(
  providerId: string,
  command: string[],
  servers: Attached[],
  /** The variables of all keys the bot has. A server gets only its own. */
  keys: string[] = [],
): string[] {
  if (!servers.length || !['claude', 'codex'].includes(providerId)) return command;
  if (providerId === 'claude') {
    const mcpServers = Object.fromEntries(
      servers.map((s) => [
        s.name,
        'url' in s
          ? {
              type: 'http',
              url: s.url,
              ...(s.variable ? { headers: { Authorization: `Bearer \${${s.variable}}` } } : {}),
            }
          : {
              command: s.argv[0]!,
              args: s.argv.slice(1),
              // Claude Code hands its whole environment on, so the others are emptied.
              env: Object.fromEntries([
                ...[...OTHERS_KEYS, ...keys].map((k) => [k, '']),
                ...s.variables.map((k) => [k, `\${${k}}`]),
              ]),
            },
      ]),
    );
    const at = command.indexOf('--mcp-config');
    if (at < 0)
      return [command[0]!, '--mcp-config', JSON.stringify({ mcpServers }), ...command.slice(1)];
    const own = JSON.parse(command[at + 1]!) as { mcpServers: object };
    const both = { ...own, mcpServers: { ...mcpServers, ...own.mcpServers } };
    return command.with(at + 1, JSON.stringify(both));
  }
  const settings = servers.flatMap((s) => {
    const its = `mcp_servers.${s.name}`;
    if ('url' in s)
      return [
        `${its}.url=${JSON.stringify(s.url)}`,
        ...(s.variable ? [`${its}.bearer_token_env_var=${JSON.stringify(s.variable)}`] : []),
      ];
    return [
      `${its}.command=${JSON.stringify(s.argv[0])}`,
      `${its}.args=${JSON.stringify(s.argv.slice(1))}`,
      ...(s.variables.length ? [`${its}.env_vars=${JSON.stringify(s.variables)}`] : []),
    ];
  });
  return [command[0]!, ...settings.flatMap((s) => ['-c', s]), ...command.slice(1)];
}

/** The same for a CLI on the Agent Client Protocol, which takes them as its conversation opens. No key goes
 *  along: Antigravity writes what it gets here into its file of the conversation. A program finds its keys in
 *  the environment, which these CLIs hand on, and a server on the web is reached through this app. */
export function acpServers(servers: Attached[], token: string, keys: string[] = []): object[] {
  return servers.flatMap((s): object[] => {
    if ('url' in s) {
      if (!s.variable) return [{ type: 'http', name: s.name, url: s.url, headers: [] }];
      if (!s.through) return [];
      const headers = [{ name: 'Authorization', value: `Bearer ${token}` }];
      return [{ type: 'http', name: s.name, url: s.through, headers }];
    }
    const others = [...OTHERS_KEYS, ...keys].filter((k) => !s.variables.includes(k));
    const env = others.map((name) => ({ name, value: '' }));
    return [{ name: s.name, command: s.argv[0]!, args: s.argv.slice(1), env }];
  });
}
