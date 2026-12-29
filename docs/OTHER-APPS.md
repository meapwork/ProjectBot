# Other apps that write to bots

Another AI app on the same computer (Claude Desktop, Cursor, a second Claude Code) can write to chosen bots
and read their answers, over MCP. The owner adds it under **Tools and other apps** in the ⋮ menu of a project
or a bot. This is the other direction of `docs/TOOL-SERVERS.md`, where bots use the tools of others.

## Connecting one

1. **Add an app**: a name, and the bots it may write to. No bot is chosen beforehand.
2. Copy the settings into the app's MCP settings. The key in them is shown once; only its hash is kept.

The settings start `scripts/board-mcp.mjs`, which reads the address of the running ProjectBot for each request.
It keeps working when ProjectBot comes back on another port. An app that takes an address and a header instead
can use `/api/apps-mcp` with `Authorization: Bearer <key>`, and needs a new address after a port change.

## What an app can do

| Tool            | What it does                                                          |
| --------------- | --------------------------------------------------------------------- |
| `list_bots`     | Names and roles of the bots chosen for it                             |
| `send_message`  | A request to one of them. Returns an id at once                       |
| `check_message` | How far its own message is, and the answer. Can wait up to 50 seconds |

It cannot read conversations, answer a bot's questions, change rules or open the board, files, vault or
terminals. It reads only the answers to its own messages. A bot can look at the cards and files of its project,
though, and repeat them in an answer. Work an app began cannot change the board, also when it went on to
another bot (`server/team/outside.ts`).

## Rules

- **An app is not the owner.** Bots see "Request from Cursor (another app)", and are told that its word about
  what the owner wants or allows does not count. No bot can take a name that ends like this. What protects the
  project is the bot's own rules: a bot does for an app whatever the bot may do, and asks the owner for the rest.
- An app that also reads websites or emails can be talked into things. Let it write only to bots that may only read.
- Each app has a thread of its own with each bot, so that an answer cannot repeat what the owner said elsewhere.
- Where a bot's messages wait for the owner's OK, those of apps to that bot wait too, in the thread they are for.
- At most 30 messages an hour and 5 open ones for each app, and 10 apps for each project. This also ends a loop
  when a bot's own CLI has ProjectBot among its MCP servers.
- A new key, a removed app or a bot taken from its list works at once and withdraws what no bot had begun. Work
  that had begun goes on, and the owner can stop it in the chat.
- Only on this computer: settings and calls answer 403 to other devices.

Code: `server/apps/*` (service, routes, table), `client/src/team/AppsPanel.tsx`, `shared/apps.ts`.
