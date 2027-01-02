# AGENTS.md: operating rules for AI coding agents

> **Canonical agent instructions.** This file is the single source of operating rules for every AI
> coding agent (Codex, Claude Code, Gemini CLI, Cursor and others). `CLAUDE.md` is only a pointer to it.

ProjectBot is a local-first web app for working on project folders with AI agents: a Kanban board,
code stats, files, GitHub pull requests and issues, agent sessions in real terminals, and a team of
named agents per project. It is built on ProjectManager's code (shared git history) and takes OpenBot
as a behaviour reference only (`docs/DECISIONS.md`). Read this file before changing anything.

**ProjectManager runs beside this app** on the same machine (port 5180, real sessions). Never edit
its folder, call its write APIs or touch its data.

## Before you change anything

0. **Board tools check:** confirm your board tools (`get_card`, `update_status`, `add_note`,
   `create_card`) are listed. The cards for building ProjectBot live on ProjectManager's board
   (server name `projectmanager`, keys `PM-1594` to `PM-1604`). Cards on ProjectBot's own boards
   use `PB-` keys and come from the `projectbot` tools. If the tools are missing or answer "not
   running", say so in your first reply, ask the owner to start the app and reconnect with `/mcp`,
   and do not carry on silently with no card.
1. Read `AGENT_HANDOVER.md` (current state, open tasks) if it exists, then `DESIGN.md` for any UI
   work. Read the entries of `docs/GOTCHAS.md` that touch what you are changing.
2. If the change touches a researched decision, look at `Research/` and `References/`. They are
   gitignored and local only. `Research/INIT.md` is the owner's brief: never commit or edit it.
3. Read the code you'll touch and the conventions around it. Extend existing patterns rather than
   adding competing ones.
4. Work out the smallest coherent change. Don't do unrelated refactors or drive-by reformatting.
   Other sessions may be editing this tree at the same time: stage only your own hunks.

## Architecture map

| Path | What lives there |
| --- | --- |
| `deploy/*` | Linux service installer, `projectbot` command and Docker Compose package (`docs/SERVER.md`) |
| `scripts/launch.mjs` | Launcher: prerequisite checks, free-port search, process-tree cleanup. Started through `scripts/run-app.mjs` |
| `server/index.ts` | HTTP bootstrap. Dev: Vite middleware on the same port. Prod: serves `dist/client` |
| `server/app.ts` | Hono API (`/api/*`), validation (zod), security middleware |
| `server/store.ts` | Project and card SQL. Routes never touch the DB directly |
| `server/db.ts` | `node:sqlite` connection and ProjectManager's **append-only** migrations (`PRAGMA user_version`) |
| `server/team/*` | Agents, threads, messages, backup models and context, with their own migration list (`docs/TEAM.md`) |
| `shared/marketplace.ts`, `client/src/pages/MarketplacePage.tsx` | Ready-made bots, skills, subagents and apps (`docs/MARKETPLACE.md`) |
| `server/team/skills.ts`, `shared/skills.ts` | How the owner wants one kind of work done (`docs/SKILLS.md`) |
| `server/team/memory.ts`, `server/team/lookBack.ts`, `shared/memory.ts` | What a bot keeps in mind in every thread, and finding what it missed (`docs/MEMORY.md`) |
| `server/team/steps.ts` | What a bot did in a turn, masked, for that bot's own look-ups only (`docs/TEAM.md`) |
| `server/backup/*`, `shared/backup.ts` | Daily copies of the data folder's database, and putting one back at the start (`docs/BACKUPS.md`) |
| `server/usage/*`, `shared/usage.ts`, `client/src/components/UsagePanel.tsx` | Settings, AI tools & usage. Tool rows show live limits beside the selected period's report (`docs/USAGE.md`) |
| `server/accounts/*`, `server/specialists/*` | Several logins per CLI, linked logins and usage, and one-shot subagents ("subagents" on screen) |
| `server/team/rooms.ts`, `shared/rooms.ts` | Channels: a view over the same messages. Called rooms in the code, because `channel` is the connection to a CLI |
| `shared/team.ts`, `shared/teamMessage.ts` | Team types and the first line of every typed message |
| `server/agents/structured/*` | The direct connection to every CLI (`docs/TEAM.md`). `acpPolicy.ts` decides for three of them |
| `server/routines/*`, `shared/routines.ts` | Work a bot starts by the clock, or when its address is called (`docs/WEBHOOKS.md`) |
| `server/agents/*` | CLI providers, run and session supervisor, accounts, agent API routes |
| `server/orchestrator/*` | ProjectManager's orchestrators. Not used here: no screen, no timers. The team shares its handoff and failover code |
| `server/boardMcp.ts`, `scripts/board-mcp.mjs` | Scoped agent board tools over MCP, with audit records |
| `server/scanner.ts`, `server/analysis/*` | Background scans, line counts, git; cards move from commits, branches and PRs |
| `server/pullRequests.ts`, `server/issues.ts`, `server/githubWork.ts` | gh-backed pull requests and issues |
| `server/ghAccount.ts`, `server/gitIdentity.ts` | Per-project gh account and commit author, set in agent env only |
| `server/projectFileActions.ts` | Files tab menu: rename in place, open or reveal on the host |
| `server/folderWindow.ts` | The computer's own window for choosing a folder. This computer only: another device gets 403 |
| `server/sops.ts`, `sops.default.yml` | Read-only project checks (`docs/SOPS.md`) |
| `server/browser/*`, `shared/browser.ts`, `shared/browserTabs.ts` | The bots' web browser (`docs/BROWSER.md`) and the tab ordering rules shared with Preview |
| `server/desktop/*`, `shared/desktop.ts`, `shared/screenUse.ts`, `scripts/desktop-*.cs` | Screen Use: the apps of a Windows computer for bots, the floating icon and voice. Keep every rule in `docs/DESKTOP.md` |
| `server/realtime/*`, `shared/realtime.ts` | Opt-in fast control loops for browser and desktop bots using the owner's API key (`docs/REALTIME.md`, no voice output) |
| `server/vault/*`, `shared/vault.ts` | Sign-ins that bots use without seeing the password (`docs/VAULT.md`) |
| `server/toolServers/*`, `shared/toolServers.ts` | MCP servers for chosen bots (`docs/TOOL-SERVERS.md`) |
| `shared/ownApp.ts`, `deploy/site/*` | ProjectBot's own registration with Google, and projectbot.me: its pages and the one address that holds the secret (`docs/OWN-APP.md`). Never put that secret in a file |
| `server/apps/*`, `shared/apps.ts` | Other programs that may write to chosen bots (`docs/OTHER-APPS.md`) |
| `server/preview*.ts` | Built-in browser for apps on this computer (`docs/BUILT-IN-BROWSER.md`) |
| `server/servers.ts`, `shared/servers.ts` | Settings, Access, Your servers: a ProjectBot elsewhere over the owner's `ssh -L` (`docs/SERVER.md`). This computer only. Its ports stay in `server/ownPorts.ts`, or a preview would show that server to the network |
| `server/fromOutside.ts` | The marks of a request from another device, which routes read |
| `server/site/*`, `shared/siteLink.ts`, `deploy/site/account.mjs` | The optional account at projectbot.me: sign-in, the list of computers, linking this one (`docs/WEB-APP.md`). Linking answers on this computer only. Opening it from the site is off until turned on here (`server/site/open.ts`, `wire.ts`, `deploy/site/relay.mjs`) |
| `native/*`, `server/nativeApp.test.ts`, `scripts/native-bundle.mjs` | The native app: Rust and GPUI Kit, a second face of the same server (`docs/NATIVE-APP.md`). `npm run native:bundle` makes the folder that runs by itself. A new page or tab in the browser needs a line in `native/screens.txt`. Colours come from `client/src/styles.css` when it is built: never write one into its code |
| `scripts/benchmark-app.mjs` | `npm run bench` (`docs/PERFORMANCE.md`) |
| `scripts/owner-pages.mjs` | Owner Pages generator, data in `owner-pages.data/` |
| `scripts/learn.mjs` | What is new in the apps we learn from (`docs/LEARNING.md`) |
| `shared/types.ts` | Types shared by API and client. Change both sides together |
| `client/src/team/*` | The bots workspace, for one project or all: chat, threads as tabs, routines, rules, bot form. An agent is a "bot" on screen |
| `client/src/pages/*`, `client/src/components/*` | Route views and components; `components/ui/` holds Rare UI copies |
| `client/src/styles.css` | Design tokens and component CSS (see `DESIGN.md`) |

## Conventions

A `PM-n` key in this section names the ProjectManager card a rule came from.

- **TypeScript strict** everywhere. The server uses NodeNext ESM, so relative imports end in `.js`.
  The client uses the bundler resolution and `@/` points to `client/src`.
- **Order of the AI tools** (the owner's): Claude Code, Codex, Antigravity, Grok, OpenCode. Lists and default picks take
  it from `TOOL_ORDER` in `shared/tools.ts`.
- **No new dependencies** without a clear reason; record the reason in the handover. Don't use native
  modules (Windows users must not need build tools). Prefer the Node stdlib.
- **Run external commands with `execFile`/`spawn` and argument arrays.** Never build a shell string
  out of user or repo data.
- **Security model:** the server binds `127.0.0.1`, only accepts allowlisted `Host` headers, and
  requires `Content-Type: application/json` on writes. Keep all three. It can read any folder and run
  agent CLIs, so it must never be exposed to the network. There is no listener for other devices: they come in
  through the account at projectbot.me, which this computer dials out to (below, `docs/DECISIONS.md` 19), or over the
  owner's own `ssh -L`. Never bind the server wider (`HOST` is ignored, `ownHost` in `server/config.ts`), and never bring back a listener of its own without the owner's word.
  A request that carries Cloudflare's headers is refused (`viaCloudflare`): somebody pointed a tunnel at the port, and
  with the Host rewritten it would pass as this computer. Keep that for requests and WebSocket upgrades.
- **Every route says who may use it** (PM-1800): `server/deviceRoutes.txt` lists all of them as for this computer only, for a
  remote session too, or for every signed-in device. A new route fails `server/deviceRoutes.test.ts` until it is listed there,
  and each refusal is tried. What changes logins, keys or access, shows a secret or opens something here is for this computer.
- **Browser tabs (PB-115)** share `PreviewTabStrip` and `shared/browserTabs.ts`. Keep the profiles
  and navigation rules separate. Check the owner's view on each tab command and the confirmed
  origin before clearing site data. Keep sign-in callbacks out of Duplicate and Reopen. Clear the
  closed-tab list at handoff. A bot's tab number stays with its page through moves and closes.
- **Preview proxies (`server/preview.ts`, `server/previewHost.ts`):** `127.0.0.1` targets only, never this
  app's own ports, no redirects off the app. Path mode (`/api/preview/<port>/`, used on
  other devices) is GET/HEAD only and shown in a sandbox **without** `allow-same-origin`; never open it as a
  top-level page (it would run as this origin). Own-origin mode (`p<port>.localhost`) is routed ONLY
  by `route` in `index.ts`, and what comes through the site never reaches it: `SiteOpen.ask` calls the app's own name. Never accept a preview WebSocket from another website's origin. Both modes add
  one script to HTML pages, the element picker (`server/previewPicker.ts`, PM-311): inert until the
  framing app sends "start", never in nested frames, reporting only to `window.parent`; the app
  accepts its messages only from the shown frame while picking and treats them as untrusted (parsed,
  capped, shown as text). It must stay read-only: it never sends requests or changes the page.
  Under a strict page policy (`'strict-dynamic'`, as Next.js sets) the own-origin proxy gives the
  picker's tag the page's own nonce, or adds one nonce of its own to `script-src` when the page has
  none (`pickerCsp` in `server/previewPicker.ts`); it never loosens the policy otherwise.
  **Streamed preview (PM-693, `server/previewStream.ts`):** off this computer the Preview shows a
  headless browser on this computer instead of the path mode. It is interactive by the card's
  scope (whoever looks from another device clicks and types in the app), so keep its limits: it opens only
  `127.0.0.1:<port>` with the preview's port rules, refuses any other main-frame load, refuses
  loopback subframe documents below 1024, on this app's ports or on the browser's DevTools port,
  denies downloads and file pickers, answers dialogs itself, caps streams at 4 and input batches at
  64 events, and serves frames and input only under `/api/`, where every request from outside carries its marks.
  Frames are pushed as server-sent events (PM-727): keep the acknowledgement window, or a slow
  link queues frames and the picture falls further behind the longer it runs. Streams run in a
  browser of their own at a fixed 2x scale (PM-730), never the element picker's capture browser:
  the switch changes how every tab's size is read.
- **The account at projectbot.me (PM-1761, `docs/WEB-APP.md`)** lists computers, and opens one that allows it. Keep its rules: linking starts
  on this computer and ends with a yes on this computer to the address shown; its routes answer here only (another
  device gets 403); the app only connects out, follows the site nowhere and seals what it proves itself with; the site
  keeps hashes, takes page writes only from its own origin and computer requests only without an `Origin`.
  **Opening a computer from the site** (`server/site/open.ts`) is the one way in from other devices. Keep: off until the owner turns it on, on this computer; its
  settings answer here only; the computer only connects out; signing in at the site is enough (the owner's decision,
  `docs/DECISIONS.md` 21), so each new browser stands in this computer's inbox until somebody here answers, and one that is signed out
  here stays out whatever the site says; the email code keeps its eight digits and its limits; the
  computer signs each connection with its linked key; every request that comes through carries the LAN, remote and
  `x-pb-site` markers, set here and never by the browser, so it gets what a remote session gets (the owner's decision,
  `docs/DECISIONS.md` 20) and nothing that answers on this computer only; a browser can sign itself out, which
  forgets it here; a connection that names no sign-in is refused; no cookies
  either way, a short list of request headers, no redirects followed; each computer has an address of its own at the
  site, apart from the account's, framed only by the account's `/app` page (`frame-ancestors` and `frame-src` locked
  to the site and its subdomains), and an address of the app that is loaded directly there goes to the opening page
  behind the `#`, never `/api/`. **Webhooks through the site** (PM-1842) use the same connection. Keep: they reach
  `RoutineHooks.receive` and never the app, only for a routine the owner allowed, and only signed (the site refuses a
  bare secret, which it could read); turning opening off sends every browser away by itself, since the connection may stay.
- **Remote chat** (PM-1968) skips computer-only tool suggestions. Check `isRemoteClient()` before
  mounting the tools and vault forms. Keep the server's route checks in place.
- **Opening a computer** (PM-1967) gives each connection step 15 seconds. A retry uses a new
  connection. Never replay a ticket, code or in-flight request. Only the current attempt may show
  the app. Keep the frame during a network drop so the owner can keep typing.
  Wait for the service worker to control the opening page. Only the site's `data-pb-missed` reply
  permits one fresh frame for a page GET that never reached the computer (PM-1972).
- **Never modify or delete files inside tracked projects** from ProjectBot itself. Only agent runs
  the user explicitly starts may change project files. The one other exception is a pull request
  action the user confirms in the Pull requests tab: it may delete the PR's _local_ branch, and only
  when that branch is not checked out and points exactly at the PR head. Never use gh's own
  `--delete-branch` (it switches the project's checkout). The third exception (PM-259) is the Files
  tab's context menu (`server/projectFileActions.ts`): **rename one entry in its own folder** (a
  single plain name, never overwriting, never `.git`, never through a link out of the project, the
  project root excluded) and **open or reveal** an entry on the host (argument arrays only; files the
  system would run, like .bat or .exe, are never opened). Both answer on this computer only: another
  device gets 403. The one exception is **Run in terminal** for a Windows .bat/.cmd
  launcher, which also answers a browser that came through the site (the owner's
  decisions: that session is signed in to the owner's account, and can already run commands in its agent
  terminals); never a request with the first marker alone. Keep every one
  of those checks. Preview's **Stop process** (PM-270,
  `stopLocalApp` in `server/localPorts.ts`) ends a program listening on a listed loopback port: only
  the pid a fresh detection still sees on that port, never this server or its launcher, this app's
  ports or system services, after the user confirms, and on this computer only (another device gets
  403).
  **Git on its own** (PM-428, the owner's decision on 2026-11-05) is an orchestrator setting, off by
  default and ignored in Watch only. With it on, that orchestrator's chat may push, open and merge
  pull requests and manage branches in its projects without asking, only through its `git` tool
  (`server/orchestrator/gitTool.ts`): argument arrays, the project's own git identity, and refused
  force pushes, pushes to a URL, deleting the main branch, discarding uncommitted work, skipped hooks,
  gh's `--delete-branch` and `--admin`, and repository deletion. Keep those refusals.
- **DB changes:** ProjectBot's own tables go in `TEAM_MIGRATIONS` (`server/team/schema.ts`) or a
  list of their own beside it. `MIGRATIONS` in `server/db.ts` is ProjectManager's and is counted by
  position, so adding ours there would make the next one merged from upstream be skipped. Both lists
  are append only: never edit a migration that has shipped (this happened once upstream, and
  `repairSchema()` exists to clean up after it).
- **Account pools** (PM-1955) use `server/accounts/pool.ts` for both new and continuing turns.
  A null login means the computer's login. An empty list has no eligible login. Keep that distinction
  through dispatch, including background work. The account list tells Settings who can change a
  pool. Enforce that same rule on each write. Only the local owner or a signed-in remote session
  may change it. Adding, removing or signing in to accounts stays local. Resolve a Codex workspace
  by its own identity and workspace ID. Several workspaces can share an email address.
  Model lists belong to individual logins. Use the account service's model book for the picker and
  dispatch. Keep an explicit login, even when the owner leaves it out of the pool.
- **Removing a login** (PM-1964) requires local confirmation. A pending removal stays in memory.
  Keep the login out of new work, let active turns and subagents finish and leave terminals to the
  owner. Release saved pins only on removal. Subagent account IDs are strings.
- **Shared models** (PB-20) store the first model, ordered backups and switch point together.
  Shared targets use automatic logins. Keep existing choices and pins until the owner opts in.
  Update linked definitions in the same transaction as their settings. Only a confirmed global
  **Apply to all** replaces custom definitions. Keep thread choices and running sessions intact.
- **Phone plan limits** (PM-1965) show remaining allowance per login. Never combine windows from
  different accounts or assume a fresh allowance after a reset. Keep API keys out of plan meters.
- **Provider sign-in** (PM-1962) stays local. A code or cancellation belongs to one sign-in attempt.
  Discard failed new logins, keep the original row on renewal and verify the CLI before reporting success.
  Only reconnect the terminal login after a fresh check confirms it is signed out and idle.
  Keep explicit login pins when changing models. A pool assignment belongs to the running session.
  The picker and dispatch use the same saved OpenCode Go login outside a pool (PB-97).
  A missing usage reading alone leaves a verified login available. Keep Google's explicit
  verification refusal out of the pool through timeouts until the provider answers (PB-36).
  For saved Muse logins, keep the config, data, cache and state folders together under that
  login. Use `account/read` for identity and `model/list` for choices. Check bundled choices
  against the login before offering them (PB-52, PB-56).
- **Chat approvals** (PM-1954) use fresh card IDs in every owner view. Provider request IDs can repeat.
  Only the local owner can save a command scope, and only for a command the adapter recognised.
- **Pinned messages** (PM-1969) refer to one half of a turn in a bot's own thread. Keep the
  message ID when moving queued work, leave pins behind on branches and cascade source deletion.
- **Live activity** (PM-1966) belongs to one turn. Use provider summaries, public messages and
  masked tool details. Ignore raw Codex reasoning. Mask tasks and updates before shortening them
  and omit them while the masking keys are unavailable. Plans are snapshots, never commands.
- **Chat sends** (PM-1953) carry a request ID. Check it before saving files or acting on Do it now.
  Keep the ID on the original delivery. A branch, an explicit Send again or another message with
  the same text is a new request.
- **Interrupted turns** (PB-25) respect Stop across restarts. Only a confirmed empty provider
  cancellation before work may recover automatically. Group direct retries by the saved lead
  message, recheck membership on the server and queue all the messages together.
  When a tool reconnects between polls (PB-110), take a final result only from the connection
  that received that turn. Keep masked updates and require an explicit resume for an unknown result.
- **Live follow-ups** (PB-37) stay on the active turn when its model and permissions still fit.
  Keep pending questions open. Reserve messages before sending. Only a confirmed refusal can
  put them back in the queue. An uncertain receipt must never repeat a command automatically.
- **Public replies** (PB-63) stay with the delivery that prompted them. Move the boundary
  only after a follow-up is accepted. Mask before saving and use reply IDs to avoid duplicates.
  Keep completed replies outside the rolling limits on live activity, including between saves.
- **Chat actions** (PB-54) belong to one part of a message in one direct thread. Resolve quoted
  text on the server, keep reply IDs through promotion to an answer and drop deleted sources
  from summaries. Reactions stay out of prompts. Read aloud uses only a local browser voice.
- **UI:** follow `DESIGN.md`. Use token variables, not raw hex. Every drag interaction needs a
  keyboard alternative. Use `ConfirmDelete` for destructive actions, never `window.confirm`.
- **Bot pictures** (PB-94) keep the twelve workshop hats in saved order, starting at zero.
  Use the bot ID to look up its upload, portrait and colour. A name can recur in another project.
- **Rare UI attribution** (licence requirement): keep the README credit (a visible link to rareui.com).
- **Writing style (PM-314):** write prose, UI text, docs and commit messages like a person writing for
  one reader. No em dashes (use a period, comma, colon or parentheses), no stock openers or closers,
  no overused words, no contrast framing that argues with nobody, no chatbot residue, no emoji in
  headings. The full pattern list is [blader/humanizer](https://github.com/blader/humanizer); it
  edits prose only, never code, data or link targets. `npm run prose:audit` counts the
  pattern-detectable tells in a project's markdown and text, and `npm run prose:audit -- --diff`
  fails on any added line that has one. Run the `--diff` form before every commit. Existing text is
  not a failure; fix it when you touch it.
- **Process cleanup (PM-332):** stop only processes you started (by the PID you got) or ones you
  have verified belong to this project (their full command line points inside this project folder,
  or a PID file this project wrote). Never stop processes by a loose name, command-line or port
  match (`node.exe`, `*launch.mjs*`, `*dev*`, whatever listens on 5180 or 5480). ProjectManager
  runs beside this app with the same script names, and other projects use the same tools. A match
  like that once ended ProjectManager's launcher every 20 minutes (see `docs/GOTCHAS.md`). The
  launcher is started as `scripts/run-app.mjs`: never put "launch.mjs" back into a start command,
  and keep `npm run launch` pointing at `run-app.mjs`.
- **Names** are compared with `sameName` and sorted with `byName` or `compareNames` (`shared/names.ts`), never by the database:
  it knows neither accents nor numbers.
- **Screen Use** (`server/desktop/service.ts`) checks the window and control before each action, even when the last
  read is reused. A `desktop_steps` batch starting with `open` accepts only named presses and typing after it.
  Count the opening in all step and time limits, and end the batch when the owner is asked.
  Fast control (PB-77) counts confirmed Windows actions separately from reads. Skip only the final scan
  after success. Never replay a request through the CLI after trying an action or losing its reply.
  A stalled direct request may hand off only the unfinished work after confirmed actions (PB-108).
  Carry each confirmed step and discard the earlier window. An uncertain Windows reply ends the task.
  Keep Esc twice and chat Stop available while a direct request waits for its model. Cancel that request
  and its queued steps together. A correction gets its own window reading.
  Keep Screen Use timing local to development. Record times and counts only. Compare direct Fast
  control separately from bot turns and use paired readings for time after the first action.
- Errors: API errors are `{ error: string }` with a fitting status code. The UI shows them in
  `.error-banner`. Log unexpected server errors with a `[area]` prefix.

## Launching

- `npm run launch` is the one obvious entry point. It also runs from `launch.bat`, `launch.ps1` and
  `./launch.sh`.
- The preferred port comes from `PORT` in the environment or `.env`, falling back to
  `package.json` → `config.port` (5480). If that port is busy, the launcher tries the next ports and
  prints the actual URL. The server prints `[server] EADDRINUSE` on a port race, and the launcher
  relies on that line, so keep it.
- The server listens on both loopbacks (127.0.0.1 and ::1), and a port counts as free only if
  neither answers. Local helper scripts call `127.0.0.1` directly.
- Launcher windows are titled with the project name only, `ProjectBot` (the URL is printed in the
  window): `launch.bat`, `launch.ps1` and `launch.sh` set it, and `scripts/launch.mjs` sets it again
  once the server is up, when stdout is a terminal.
- Don't break the launcher, the title or the automatic port selection. If you change startup,
  re-verify them.

## Verification (Definition of Done)

1. `npm run check`: typecheck (client and server), ESLint, Prettier check, Vitest (server tests in
   Node; client component tests on jsdom via `// @vitest-environment jsdom` at the top of the file). A
   test that starts a real program belongs in `PROGRAMS` in `vite.config.ts`, so that it runs apart from the others.
2. `npm run launch`: the app starts, the printed URL works, and the UI flow you changed works in the
   browser.
3. If startup changed: occupy the preferred port (e.g.
   `node -e "require('net').createServer().listen(5480,'127.0.0.1')"`) and confirm the launcher
   falls back to the next port.
4. Update docs when behaviour, architecture, setup or design changes: README (and screenshots when
   the UI changes visibly), DESIGN.md, `docs/`, and this file. Important knowledge lives in the
   repo, never only in chat.
5. Update `AGENT_HANDOVER.md` after every meaningful unit of work. Keep it a current-state snapshot,
   not a diary, so the next agent can resume without the chat.
6. When the project's state changed, update `ROADMAP.md`, `owner-pages.data/` and the desk, then
   `npm run owner:pages` and `npm run owner:pages -- --check`.
7. Review `git status` and `git diff --cached`. No `data/`, `.env`, `dist/`, `Research/`,
   `References/`, `.temp/`, `AGENT_HANDOVER.md`, logs or temp files.
8. **Commit atomically** (unless your task says not to commit): one coherent change per commit,
   with a message that says what changed and why, referencing its card (`Refs PM-1600` while working,
   `Fixes PM-1600` when complete). No card for the work yet? Create one first. Leave the repo
   resumable.

## Upstream

The git remote `projectmanager` is fetch only. Never push to it. Merging newer ProjectManager work is
described in `docs/UPSTREAM.md`.

## Secrets and local files

- `AGENT_HANDOVER.md` is local and git-ignored. Never stage or commit it; if it is ever tracked,
  untrack it without deleting the file. The same goes for everything under `Research/`,
  `References/`, `data/` and `.temp/`.
- Never read, copy, print or change real credentials (`~/.claude`, `~/.codex`, `~/.grok`, app data
  folders), and never run a real login or logout to test. Tests use temp folders and fake CLIs.
- Never put a secret, account name or email address in a tracked file, a card or an owner page.

## Roadmap, Owner Pages and owner actions

- `ROADMAP.md` holds the vision, scope, phases with exit criteria, dependencies and risks. Update
  it when a phase changes status or the scope changes. Never invent scope the owner has not
  committed to, and keep it marked Draft until the owner has confirmed it.
- **Owner Pages** (`npm run owner:pages`) are what the owner reads: a hub, the Owner desk, a QA
  scorecard and a feature parity page, generated into `References/owner-pages/` (local). The
  tracked generator is `scripts/owner-pages.mjs`; the tracked data is in `owner-pages.data/`. Edit
  the data and rebuild; never edit the generated HTML.
- The desk's own data, `References/owner-pages/owner-desk.json`, is **not tracked**, because it can
  name private things. `owner-pages.data/owner-desk.example.json` and
  `owner-desk.schema.json` show its shape.
- **An owner action** is work only a person can do: an account, a credential, spending money,
  accepting terms, a licence or product decision, a check on a real device. If an agent could do
  it, do it. Add a task only when a human really has to act, with exact steps, how to tell it is
  done, and what you continue with meanwhile.
- Mark a task Completed only with evidence or the owner's confirmation (the generator refuses a
  Completed task without `evidence`). Never imply that a tick in the browser was saved to the data.
- Grade the QA scorecard and parity pages only on evidence. Otherwise write "not audited".
- **Learning from other apps** (`docs/LEARNING.md`): before building something another app already has, and when the
  "Learned from others" page says "Look again", run `npm run learn` and record each idea with its verdict in
  `owner-pages.data/practices.json`.
