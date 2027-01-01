# Fast control (real-time model loop)

Fast control lets a bot run a short multi-step browser or Windows app goal using a fast model and
your own API key (Gemini or OpenAI), instead of waiting for a full CLI round trip between every
click. It is off by default and produces text and JSON actions only (no voice output).

## Setup

1. Open **Settings → AI providers & usage → Fast control**.
2. Choose Gemini or OpenAI and paste your API key.
3. Click **Save key**. The model is then a list of what the provider offers for that key
   (`server/realtime/models.ts`; asking for it costs nothing). Keep the recommended one or choose another, and set
   **Max steps** (default 12).
4. Click **Turn on**.

The recommended models are `gemini-3.5-flash-lite` and `gpt-6-luna` (PM-1940). They replace `gemini-2.5-flash`, which Google
retired on 2026-12-01, and `gpt-4o-mini`, which OpenAI shuts down on 2027-01-14. A saved setting with one of those moves by
itself. When a provider retires one again, change `REALTIME_DEFAULT_MODELS` and add the old name to `REALTIME_RETIRED`
(`shared/realtime.ts`).

One key is saved, for one provider. Changing the provider needs its own key: the server refuses to keep the other one, which
would send it to the wrong company.

Settings and keys are answered on this computer only (other devices receive `403`). The
API key is sealed with the vault key (`realtime_control` in `settings`), redacted from errors, and
excluded from backups (`ACCESS_SETTINGS` in `server/backup/copy.ts`).

## How it works

| File                                      | What it does                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| `shared/realtime.ts`                      | Types and default models                                                           |
| `server/realtime/service.ts`              | Vault-sealed settings, text/JSON provider calls, guarded browser and desktop loops |
| `server/realtime/tools.ts`                | `browser_drive` and `desktop_drive` MCP tools                                      |
| `server/realtime/models.ts`               | The provider's list of models, less those made for other work                      |
| `server/realtime/routes.ts`               | Local-only `/api/realtime` endpoints                                               |
| `client/src/components/RealtimePanel.tsx` | Settings UI under **AI providers & usage**                                         |

When turned on, eligible bots receive:

- `browser_drive` (only when the bot may browse websites).
- `desktop_drive` (only on Windows when the bot may use allowed apps in its own chat).
- With Screen Use set to **On**, requests at the robot that need a model can go straight to Fast control.
  It gets the window read while you spoke, including a new reading after an early scroll or switch.
  If the task needs the bot's project tools, or the provider cannot answer before the first action,
  the bot gets the same request and window without a second wait for the scan.
  A bot that can only read cannot use the screen. A queued message or a turn in progress keeps its place.

For known Gemini 3 models, Fast control asks for the [lowest supported thinking level](https://aistudio.google.com/docs/thinking).
Flash 3.8 and the Pro previews use `low`. Google [routes Flash 3.7 to 3.8](https://aistudio.google.com/docs/deprecations),
so it also uses `low`. Flash 3.6, Flash 3 preview and Flash-Lite 3.1 and 3.5 use `minimal`.
Other models keep their defaults. If Gemini returns HTTP 400 naming the level or configuration,
Fast control can ask once without that field before running any action. A successful retry
leaves the field out for that model until the server restarts. Stop cancels both requests.

Every single action executes through `callBrowserTool` or `callDesktopTool`. That means site
allowlists, disallowed app lists, password and card blocking, Stop / Esc twice, takeover, pause,
and serious-action confirmation all continue to apply on every step, as the rules of the bot say (with Screen Use on, nothing
on the screen is blocked or asked about). If a screenshot is blocked
because a password or card field is visible, the loop falls back to text only. On desktop, `desktop_drive`
skips taking a screenshot whenever UI Automation already lists the window's controls, and captures one when
controls are absent or the model asks to `look`.

The model may give up to ten steps in one answer (`browser_steps`, `desktop_steps`), and each counts towards **Max steps**.
An initial desktop `open` counts as one. It can be followed by presses and typing by exact control name in the same answer.
Adding `"finish": true` to a single action or `steps` batch ends the loop after all steps succeed. On Windows,
the helper must confirm each step. A read, a screenshot or a refused click cannot finish the task this way.
When the model needs to check a result, it gets the full window read after the action, once. A final press,
key, text entry or batch skips the last scan and discards the old control numbers and picture. A confirmed
final click also skips the 200 ms wait and the next screenshot. When a click needs a follow-up,
Fast control waits for the window to settle and reads its controls first. It takes one fresh
picture only if needed. Clicks in a batch stay 40 ms apart. Three failed attempts in a row end the loop.

If Windows gives no clear answer to an action, the loop stops and asks you to check the screen.
This also applies after earlier steps succeeded. A lost model connection is different. Once Windows has
confirmed an action, the bot can take over if the model disconnects, asks for help, stalls or reaches its
step limit. The bot gets a list of confirmed steps, including the completed part of a batch. It checks the
current window and finishes only what remains. If it cannot tell, it asks you first.

**When it ends early.** An open question ends the loop because another action would withdraw the
question. The browser or app records it in `asked`. Words on a page cannot stop the loop.

During a direct Screen Use request you can press Stop in the chat or at the robot, say “stop” or press
Esc twice. The server cancels the provider request and drops the remaining Windows steps, even if the
provider answers later. A new request at the robot or a message in the same chat also stops it, and the
new direct run or bot gets the earlier goal and the steps Windows confirmed (including the part of a
batch that finished), with a fresh window reading. It is told not to repeat them and to check anything
that was still in progress. Stop clears that context. Turning off Fast control, replacing or removing
its key, or taking away screen access ends the direct request.

## Limits and privacy

- Screenshots of the allowed browser page or allowed Windows app window are sent straight to the
  provider you picked, billed to your API key.
- There is no voice output or audio streaming.
- No real paid Gemini or OpenAI key has been run in automated tests; tests use stubbed HTTP
  responses.
