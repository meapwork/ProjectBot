import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

// The connection between a browser and this computer, through the site (docs/WEB-APP.md, "The connection").
// The site passes these bytes on and cannot read them: both ends agree on a key (ECDH P-256), this computer
// signs that exchange with its own key, whose public half the site was given at linking, and everything after
// is AES-256-GCM with a counter. The browser's half is deploy/site/public/tunnel.js: change both together.

export const WIRE = 'projectbot-relay-1';
/** The first byte of a frame. */
export const HELLO = 1;
export const ANSWER = 2;
export const SEALED = 3;
const POINT = 65;
const NONCE = 16;
const TAG = 16;
/** A frame holds one chunk at most. The site refuses more, and so do we. */
export const MOST_FRAME = 256 * 1024;

export class WireError extends Error {}

export interface Channel {
  seal(plain: Uint8Array): Buffer;
  /** Throws when a frame was changed, repeated, dropped or reordered. */
  open(frame: Uint8Array): Buffer;
}

/** What the owner compares between this computer and the browser: 16 letters of the public key's hash. */
export function fingerprint(identityPem: string): string {
  const der = createPublicKey(createPrivateKey(identityPem)).export({
    type: 'spki',
    format: 'der',
  });
  return (
    createHash('sha256').update(der).digest('hex').slice(0, 16).match(/.{4}/g)?.join(' ') ?? ''
  );
}

function counted(count: number): Buffer {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(BigInt(count), 4);
  return iv;
}

/** Answers a browser's hello. The answer goes back in the clear; everything after it is sealed. */
export function answerHello(
  hello: Uint8Array,
  identityPem: string,
): { answer: Buffer; channel: Channel } {
  if (hello.length !== 1 + POINT + NONCE || hello[0] !== HELLO) throw new WireError('Not a hello');
  const theirs = Buffer.from(hello.subarray(1, 1 + POINT));
  const theirNonce = Buffer.from(hello.subarray(1 + POINT));
  const ecdh = createECDH('prime256v1');
  const mine = ecdh.generateKeys();
  let shared: Buffer;
  try {
    shared = ecdh.computeSecret(theirs);
  } catch {
    throw new WireError('Not a key');
  }
  const myNonce = randomBytes(NONCE);
  const said = Buffer.concat([Buffer.from(`${WIRE}\0`), theirs, mine, theirNonce, myNonce]);
  const signature = sign('sha256', said, {
    key: createPrivateKey(identityPem),
    dsaEncoding: 'ieee-p1363',
  });
  const keys = Buffer.from(
    hkdfSync(
      'sha256',
      shared,
      createHash('sha256').update(said).digest(),
      Buffer.from(`${WIRE} keys`),
      64,
    ),
  );
  const fromBrowser = keys.subarray(0, 32);
  const toBrowser = keys.subarray(32);
  let sent = 0;
  let got = 0;
  return {
    answer: Buffer.concat([Buffer.from([ANSWER]), mine, myNonce, signature]),
    channel: {
      seal(plain) {
        const cipher = createCipheriv('aes-256-gcm', toBrowser, counted(sent++));
        return Buffer.concat([
          Buffer.from([SEALED]),
          cipher.update(plain),
          cipher.final(),
          cipher.getAuthTag(),
        ]);
      },
      open(frame) {
        if (frame.length < 1 + TAG || frame.length > MOST_FRAME || frame[0] !== SEALED)
          throw new WireError('Not a sealed frame');
        const decipher = createDecipheriv('aes-256-gcm', fromBrowser, counted(got++));
        decipher.setAuthTag(frame.subarray(frame.length - TAG));
        try {
          return Buffer.concat([
            decipher.update(frame.subarray(1, frame.length - TAG)),
            decipher.final(),
          ]);
        } catch {
          throw new WireError('A frame did not open');
        }
      },
    },
  };
}

// ---- What is said inside. A frame is either words (J and JSON) or a piece of a body (D, a number, bytes).

export type Words = Record<string, unknown> & { t: string };

export const words = (value: Words): Buffer =>
  Buffer.concat([Buffer.from('J'), Buffer.from(JSON.stringify(value))]);

export function piece(id: number, bytes: Uint8Array): Buffer {
  const head = Buffer.alloc(5);
  head[0] = 0x44;
  head.writeUInt32BE(id, 1);
  return Buffer.concat([head, bytes]);
}

export function read(
  plain: Buffer,
): { words: Words } | { piece: { id: number; bytes: Buffer } } | null {
  if (plain[0] === 0x4a) {
    try {
      const value: unknown = JSON.parse(plain.subarray(1).toString('utf8'));
      if (value && typeof value === 'object' && typeof (value as Words).t === 'string')
        return { words: value as Words };
    } catch {
      // Said below.
    }
    return null;
  }
  if (plain[0] === 0x44 && plain.length >= 5)
    return { piece: { id: plain.readUInt32BE(1), bytes: plain.subarray(5) } };
  return null;
}
