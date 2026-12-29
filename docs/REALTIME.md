# Fast control (real-time model loop)

Fast control lets a bot run a short multi-step browser or Windows app goal using a fast model and
your own API key (Gemini or OpenAI), instead of waiting for a full CLI round trip between every
click. It is off by default and produces text and JSON actions only (no voice output).

## Setup

1. Open **Settings → AI tools → Fast control**.
2. Choose Gemini or OpenAI, keep or edit the model name, set **Max steps** (1 to 20, default 12),
   and paste your API key.
3. Click **Save key**, then **Turn on**.

Settings and keys are answered on this computer only (other devices receive `403`). The
API key is sealed with the vault key (`realtime_control` in `settings`), redacted from errors, and
excluded from backups (`ACCESS_SETTINGS` in `server/backup/copy.ts`).

## How it works

| File                                      | What it does                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| `shared/realtime.ts`                      | Types and default models                                                           |
| `server/realtime/service.ts`              | Vault-sealed settings, text/JSON provider calls, guarded browser and desktop loops |
| `server/realtime/tools.ts`                | `browser_drive` and `desktop_drive` MCP tools                                      |
| `server/realtime/routes.ts`               | Local-only `/api/realtime` endpoints                                               |
| `client/src/components/RealtimePanel.tsx` | Settings UI under **AI tools**                                                     |

When turned on, eligible bots receive:

- `browser_drive` (only when the bot may browse websites).
- `desktop_drive` (only on Windows when the bot may use allowed apps in its own chat).

Every single action executes through `callBrowserTool` or `callDesktopTool`. That means site
allowlists, disallowed app lists, password and card blocking, Stop / Esc twice, takeover, pause,
and serious-action confirmation all continue to apply on every step, as the rules of the bot say (with Screen Use on, nothing
on the screen is blocked or asked about). If a screenshot is blocked
because a password or card field is visible, the loop falls back to text only.

The model may give up to ten steps in one answer (`browser_steps`, `desktop_steps`), and each counts towards **Max steps**.
An initial desktop `open` counts as one. It can be followed by presses and typing by exact control name in the same answer.
A step that did not work is told to the model, which may correct it; after three such answers in a row the loop ends.

**When it ends early.** It ends as soon as the owner is asked something, because any further action would withdraw the
question. It learns this from the browser's or the app's own state (`asked`), never from words: a page that says
"paused" must not be able to end it. When you press Stop or take over, the next reading is refused, and that ends it.

## Limits and privacy

- Screenshots of the allowed browser page or allowed Windows app window are sent straight to the
  provider you picked, billed to your API key.
- There is no voice output or audio streaming.
- No real paid Gemini or OpenAI key has been run in automated tests; tests use stubbed HTTP
  responses.
