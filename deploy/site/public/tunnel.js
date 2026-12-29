// The browser's end of the connection to a computer (docs/WEB-APP.md, "The connection"). The site passes the
// bytes on and cannot read them: both ends agree on a key, the computer signs that exchange with the key whose
// public half was given at linking, and everything after is sealed. The computer's end is server/site/wire.ts:
// change both together. Nothing here touches the page, so the tests run it as it is.

const WIRE = 'projectbot-relay-1';
const HELLO = 1;
const ANSWER = 2;
const SEALED = 3;
const POINT = 65;
const NONCE = 16;
const SIGNATURE = 64;
const PIECE = 48 * 1024;
const MOST_FRAME = 256 * 1024;
const utf8 = new TextEncoder();
const text = new TextDecoder();

function join(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
const unb64 = (value) =>
  Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function counted(count) {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setBigUint64(4, BigInt(count));
  return iv;
}

/** What the owner compares between the computer and this browser: 16 letters of the public key's hash. */
/** Whether this browser can unpack an answer the computer packed. All of them since 2023. */
const UNPACKS = typeof DecompressionStream === 'function';

/**
 * Hears an answer the computer packed (gzip) and hands on what was in it, in order. Its end is said only
 * after the last of it came out.
 */
function unpacking(on) {
  const stream = new DecompressionStream('gzip');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  let over = false;
  const drop = () => {
    over = true;
    void writer.abort().catch(() => {});
    void reader.cancel().catch(() => {});
  };
  const fail = (why) => {
    if (over) return;
    drop();
    on.fail(why);
  };
  (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!over) on.chunk(value);
    }
    if (over) return;
    over = true;
    on.end();
  })().catch(() => fail('The answer could not be read'));
  return {
    chunk: (bytes) => void writer.write(bytes.slice()).catch(() => {}),
    end: () => void writer.close().catch(() => {}),
    fail,
    drop,
  };
}

export async function fingerprintOf(identity) {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', unb64(identity)));
  const hex = [...sum.subarray(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.match(/.{4}/g).join(' ');
}

export class Tunnel {
  /**
   * `send` puts bytes on the socket. The caller hands what arrives to `got`, and calls `gone` when the socket
   * closed. `identity` is the computer's public key as the site gave it.
   */
  constructor(send, identity) {
    this.send = send;
    this.identity = identity;
    this.inbox = Promise.resolve();
    this.outbox = Promise.resolve();
    this.sent = 0;
    this.taken = 0;
    this.next = 1;
    this.live = new Map();
    this.closed = null;
    this.asked = null;
  }

  /** Agrees on a key with the computer. Rejects when the answer is not signed by the computer's own key. */
  hello() {
    return new Promise((resolve, reject) => {
      this.ready = { resolve, reject };
      (async () => {
        this.pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
          'deriveBits',
        ]);
        this.mine = new Uint8Array(await crypto.subtle.exportKey('raw', this.pair.publicKey));
        this.nonce = crypto.getRandomValues(new Uint8Array(NONCE));
        this.send(join(Uint8Array.of(HELLO), this.mine, this.nonce));
      })().catch(reject);
    });
  }

  async answered(frame) {
    if (frame.length !== 1 + POINT + NONCE + SIGNATURE) throw new Error('Not an answer');
    const theirs = frame.subarray(1, 1 + POINT);
    const theirNonce = frame.subarray(1 + POINT, 1 + POINT + NONCE);
    const signature = frame.subarray(1 + POINT + NONCE);
    const said = join(utf8.encode(`${WIRE}\0`), this.mine, theirs, this.nonce, theirNonce);
    const key = await crypto.subtle.importKey(
      'spki',
      unb64(this.identity),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, said)))
      throw new Error('The answer is not signed by this computer');
    const point = await crypto.subtle.importKey(
      'raw',
      theirs,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      [],
    );
    const shared = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: point },
      this.pair.privateKey,
      256,
    );
    const keys = new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: await crypto.subtle.digest('SHA-256', said),
          info: utf8.encode(`${WIRE} keys`),
        },
        await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']),
        512,
      ),
    );
    const aes = (bytes, use) => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [use]);
    this.out = await aes(keys.subarray(0, 32), 'encrypt');
    this.in = await aes(keys.subarray(32), 'decrypt');
  }

  /** One frame from the socket. Frames are taken in the order they came. */
  got(bytes) {
    const frame = new Uint8Array(bytes);
    this.inbox = this.inbox.then(async () => {
      if (this.closed) return;
      try {
        if (!this.in) {
          if (frame[0] !== ANSWER) throw new Error('Not an answer');
          await this.answered(frame);
          this.ready.resolve();
          return;
        }
        if (frame[0] !== SEALED || frame.length > MOST_FRAME) throw new Error('Not a sealed frame');
        const plain = new Uint8Array(
          await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: counted(this.taken++) },
            this.in,
            frame.subarray(1),
          ),
        );
        this.heard(plain);
      } catch (e) {
        this.gone(e instanceof Error && e.message ? e.message : 'A frame did not open');
      }
    });
  }

  heard(plain) {
    if (plain[0] === 0x44 && plain.length >= 5) {
      const id = new DataView(plain.buffer, plain.byteOffset).getUint32(1);
      this.live.get(id)?.chunk(plain.subarray(5));
      return;
    }
    if (plain[0] !== 0x4a) throw new Error('Not understood');
    const said = JSON.parse(text.decode(plain.subarray(1)));
    if (said.t === 'ok' || said.t === 'no') {
      this.asked?.(said);
      this.asked = null;
      return;
    }
    const on = this.live.get(said.id);
    if (!on) return;
    if (said.t === 'res') on.head(said.status, said.headers, said.z);
    else if (said.t === 'done') {
      this.live.delete(said.id);
      on.end();
    } else if (said.t === 'fail') {
      this.live.delete(said.id);
      on.fail(String(said.error ?? 'The computer could not answer'));
    }
  }

  say(plain) {
    this.outbox = this.outbox.then(async () => {
      if (this.closed) return;
      const sealed = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: counted(this.sent++) },
        this.out,
        plain,
      );
      this.send(join(Uint8Array.of(SEALED), new Uint8Array(sealed)));
    });
  }
  words(value) {
    this.say(join(Uint8Array.of(0x4a), utf8.encode(JSON.stringify(value))));
  }

  /**
   * Asks to be let in, and says what this browser is called (`label`). A ProjectBot from before 2026-12-29 wants
   * what it gave this browser the last time (`device`), or a code. Answers { t: 'ok', device?, name } or { t: 'no', why, wait? }.
   */
  enter(how) {
    return new Promise((resolve) => {
      this.asked = resolve;
      this.words({ t: 'auth', ...how });
    });
  }

  /**
   * One request to the app on the computer. `on` hears head(status, headers), chunk(bytes), end() and
   * fail(why). Returns what stops it.
   */
  request({ method, path, headers, body }, on) {
    if (this.closed) {
      on.fail(this.closed);
      return () => {};
    }
    const id = this.next++;
    // Set when the computer packed its answer: the pieces then go through the unpacking.
    let packed = null;
    this.live.set(id, {
      head: (status, heads, z) => {
        on.head(status, heads);
        if (z === 'gzip' && UNPACKS) packed = unpacking(on);
      },
      chunk: (bytes) => (packed ?? on).chunk(bytes),
      end: () => (packed ?? on).end(),
      fail: (why) => (packed ?? on).fail(why),
    });
    const has = !!body && body.length > 0;
    this.words({ t: 'req', id, method, path, headers, body: has, z: UNPACKS });
    if (has) {
      const head = new Uint8Array(5);
      head[0] = 0x44;
      new DataView(head.buffer).setUint32(1, id);
      for (let at = 0; at < body.length; at += PIECE)
        this.say(join(head, body.subarray(at, at + PIECE)));
      this.words({ t: 'end', id });
    }
    return () => {
      packed?.drop();
      if (this.live.delete(id)) this.words({ t: 'stop', id });
    };
  }

  /** The socket closed, or a frame was not what it had to be. Every open request hears it. */
  gone(why = 'The connection to the computer closed') {
    if (this.closed) return;
    this.closed = why;
    this.ready?.reject(new Error(why));
    this.asked?.({ t: 'no', why: 'closed' });
    this.asked = null;
    for (const on of this.live.values()) on.fail(why);
    this.live.clear();
    this.onGone?.(why);
  }
}
