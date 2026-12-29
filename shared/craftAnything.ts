/** Craft Anything as a local MCP server. The owner connects it; the app can fetch the official build. */

export const CRAFT_SERVER = 'craft-anything';
export const CRAFT_BINARY = 'craft-anything-cli';

export interface CraftFile {
  /** Asset name on the GitHub release, without a URL. */
  file: string;
  /** The one program to keep from that archive. */
  binary: string;
}

export interface CraftProgram {
  ready: boolean;
  /** The command Connect saves, once the program is on this computer. */
  command: string | null;
}

/** The official archive for this computer, or null when the release has none. */
export function craftFile(version: string, platform: string, arch: string): CraftFile | null {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
  if (platform === 'win32') {
    const name = arch === 'x64' ? 'x64' : arch === 'arm64' ? 'arm64' : arch === 'ia32' ? 'x86' : '';
    return name
      ? {
          file: `craft-anything-${version}-windows-${name}-portable.zip`,
          binary: `${CRAFT_BINARY}.exe`,
        }
      : null;
  }
  if (platform === 'darwin')
    return {
      file: `craft-anything-cli-${version}-macos-universal.zip`,
      binary: CRAFT_BINARY,
    };
  if (platform === 'linux') {
    const name = arch === 'x64' ? 'x86_64' : arch === 'arm64' ? 'aarch64' : '';
    return name
      ? { file: `craft-anything-${version}-linux-${name}.tar.gz`, binary: CRAFT_BINARY }
      : null;
  }
  return null;
}

/** True when the command starts the Craft Anything MCP server, by name or by a full path. */
export function isCraftCommand(command: string): boolean {
  const match = command.trim().match(/^"([^"]+)"|^'([^']+)'|^(\S+)/);
  const word = match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
  const base =
    word
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.exe$/i, '') ?? '';
  return base.toLowerCase() === CRAFT_BINARY;
}
