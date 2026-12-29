// The rooms of relay.mjs on this computer, for the tests and for local.mjs. On Cloudflare a room is a Durable
// Object (the class Relay). Here it is a few lines in memory, around the same functions that pass frames on.
import {
  browserJoined,
  browserJoins,
  browserLeft,
  callComputer,
  computerJoined,
  computerLeft,
  dropped,
  fromBrowser,
  fromComputer,
  hookAnswer,
  noAnswers,
} from './relay.mjs';

export class LocalRelay {
  rooms = new Map();
  idFromName(name) {
    return name;
  }
  get(id) {
    let room = this.rooms.get(id);
    if (!room) this.rooms.set(id, (room = { computer: null, browsers: [], calls: new Map() }));
    const hub = { computer: () => room.computer, browsers: () => room.browsers };
    return {
      fetch: async (request, init) => {
        const headers = new Headers(init?.headers ?? request.headers);
        const role = headers.get('X-Relay-Role');
        if (role === 'drop') {
          dropped(hub, headers.get('X-Relay-Session') || null);
          return new Response(null, { status: 204 });
        }
        if (role === 'hook') return hookAnswer(await callComputer(hub, room.calls, init.body));
        // A real room answers with status 101 and a socket. Here the caller puts its socket in: one with
        // send(bytes) and close(code, why). It gets back what to call for each frame and at the end.
        return {
          status: 101,
          join(sock) {
            if (role === 'computer') {
              noAnswers(room.calls);
              computerJoined(hub, room.computer ? [room.computer] : []);
              room.browsers = [];
              room.computer = sock;
              return {
                said: (data) =>
                  data === 'ping' ? sock.send('pong') : fromComputer(hub, sock, data, room.calls),
                left: () => {
                  computerLeft(hub, sock);
                  if (room.computer === sock) {
                    noAnswers(room.calls);
                    room.computer = null;
                    room.browsers = [];
                  }
                },
              };
            }
            const join = browserJoins(hub);
            if (join.refused) {
              sock.close(join.refused, join.why);
              return null;
            }
            const me = { sock, conn: join.conn, session: headers.get('X-Relay-Session') ?? '' };
            room.browsers.push(me);
            browserJoined(hub, join.conn, me.session);
            return {
              said: (data) =>
                data === 'ping' ? sock.send('pong') : fromBrowser(hub, sock, me.conn, data),
              left: () => {
                if (!room.browsers.includes(me)) return;
                room.browsers = room.browsers.filter((b) => b !== me);
                browserLeft(hub, me.conn);
              },
            };
          },
        };
      },
    };
  }
}
