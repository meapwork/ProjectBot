// A WebSocket for local.mjs, in as few lines as the standard allows (RFC 6455, no extensions). Node has a
// client of its own and no server, and a test on this computer is not worth a dependency. Never used on the
// real site: Cloudflare has its own.
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Answers the upgrade on a raw socket. Returns { send, close, onmessage, onclose }. */
export function accept(req, socket, protocol) {
  const sum = createHash('sha1')
    .update(req.headers['sec-websocket-key'] + GUID)
    .digest('base64');
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${sum}`,
      ...(protocol ? [`Sec-WebSocket-Protocol: ${protocol}`] : []),
      '',
      '',
    ].join('\r\n'),
  );
  const sock = {
    onmessage: null,
    onclose: null,
    closed: false,
    send(data) {
      if (typeof data === 'string') put(1, Buffer.from(data));
      else put(2, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    },
    close(code = 1000, why = '') {
      const body = Buffer.alloc(2 + Buffer.byteLength(why));
      body.writeUInt16BE(code);
      body.write(why, 2);
      put(8, body);
      end(code);
    },
  };
  function put(kind, payload) {
    if (sock.closed) return;
    const size = payload.length;
    let head;
    if (size < 126) head = Buffer.from([0x80 | kind, size]);
    else if (size < 65536) {
      head = Buffer.alloc(4);
      head[0] = 0x80 | kind;
      head[1] = 126;
      head.writeUInt16BE(size, 2);
    } else {
      head = Buffer.alloc(10);
      head[0] = 0x80 | kind;
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(size), 2);
    }
    socket.write(Buffer.concat([head, payload]));
  }
  function end(code) {
    if (sock.closed) return;
    sock.closed = true;
    socket.end();
    sock.onclose?.(code);
  }
  let held = Buffer.alloc(0);
  let parts = [];
  let kind = 0;
  socket.on('data', (chunk) => {
    held = Buffer.concat([held, chunk]);
    for (;;) {
      if (held.length < 2) return;
      const last = (held[0] & 0x80) !== 0;
      const op = held[0] & 0x0f;
      let size = held[1] & 0x7f;
      let at = 2;
      if (size === 126) {
        if (held.length < 4) return;
        size = held.readUInt16BE(2);
        at = 4;
      } else if (size === 127) {
        if (held.length < 10) return;
        size = Number(held.readBigUInt64BE(2));
        at = 10;
      }
      // A browser or a program always masks what it sends.
      if ((held[1] & 0x80) === 0) return end(1002);
      if (held.length < at + 4 + size) return;
      const mask = held.subarray(at, at + 4);
      const payload = Buffer.from(held.subarray(at + 4, at + 4 + size));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      held = held.subarray(at + 4 + size);
      if (op === 8) {
        put(8, payload.subarray(0, 2));
        return end(payload.length >= 2 ? payload.readUInt16BE(0) : 1005);
      }
      if (op === 9) put(10, payload);
      if (op >= 8) continue;
      if (op === 0) parts.push(payload);
      else {
        kind = op;
        parts = [payload];
      }
      if (last) {
        const all = Buffer.concat(parts);
        parts = [];
        sock.onmessage?.(kind === 1 ? all.toString('utf8') : new Uint8Array(all));
      }
    }
  });
  socket.on('close', () => end(1006));
  socket.on('error', () => end(1006));
  return sock;
}
