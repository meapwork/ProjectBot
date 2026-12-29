// The key of the vault. It is made once per data folder. On Windows it is locked to the owner's Windows
// account (DPAPI), so a copy of the data folder is of no use elsewhere. PowerShell does that without a
// module to install, and gets the key on its standard input, where no list of processes shows it.

import { execFile } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const LOCKED = 'dpapi:';
const PLAIN = 'key:';

function dpapi(what: 'Protect' | 'Unprotect', data: Buffer): Promise<Buffer> {
  const script = `Add-Type -AssemblyName System.Security; $b = [Convert]::FromBase64String([Console]::In.ReadLine()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${what}($b, $null, 'CurrentUser'))`;
  return new Promise((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 60_000 },
      // Its own error text could repeat what it was given.
      (error, out) =>
        error || !out.trim()
          ? reject(
              new Error(`Windows could not ${what === 'Protect' ? 'lock' : 'unlock'} the vault`),
            )
          : resolve(Buffer.from(out.trim(), 'base64')),
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(`${data.toString('base64')}\n`);
  });
}

export class VaultKey {
  private key: Promise<Buffer> | null = null;
  constructor(
    private readonly dataDir: string,
    private readonly lock = process.platform === 'win32',
  ) {}

  private get(): Promise<Buffer> {
    this.key ??= this.load().catch((e: Error) => {
      this.key = null;
      throw e;
    });
    return this.key;
  }

  private async load(): Promise<Buffer> {
    const file = path.join(this.dataDir, 'vault.key');
    if (existsSync(file)) {
      const text = readFileSync(file, 'utf8').trim();
      const key = text.startsWith(LOCKED)
        ? await dpapi('Unprotect', Buffer.from(text.slice(LOCKED.length), 'base64'))
        : Buffer.from(text.slice(PLAIN.length), 'base64');
      if (key.length !== 32) throw new Error('The key of the vault is damaged');
      return key;
    }
    const key = randomBytes(32);
    const text = this.lock
      ? LOCKED + (await dpapi('Protect', key)).toString('base64')
      : PLAIN + key.toString('base64');
    // Whole or not at all: half a key would lose every password.
    writeFileSync(`${file}.new`, text, { mode: 0o600 });
    renameSync(`${file}.new`, file);
    return key;
  }

  /** `about` ties the text to its row: moved to another one it does not open. */
  async seal(text: string, about: string): Promise<Buffer> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', await this.get(), iv).setAAD(Buffer.from(about));
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  async open(sealed: Uint8Array, about: string): Promise<string> {
    const data = Buffer.from(sealed);
    const key = await this.get();
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
        .setAAD(Buffer.from(about))
        .setAuthTag(data.subarray(12, 28));
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
    } catch {
      throw new Error(
        'This password cannot be opened with the key of this data folder. Save it again.',
      );
    }
  }
}
