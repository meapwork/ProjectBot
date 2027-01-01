# Gotchas

Lessons that cost time once. Read the entries that touch what you are changing (search by file name
or feature).

Most entries came over from ProjectManager, whose code ProjectBot is built on. There a `PM-n` key
names a card on ProjectManager's board, and "ProjectManager" in an entry means this app unless the
entry is about that board. Add new entries at the top, with a `PB-` key.

- PB-56: On Windows, Muse 1.5.5 reads its host profile from `XDG_DATA_HOME` even when `HOME`,
  `USERPROFILE` and `XDG_CONFIG_HOME` point at a separate login. In a scratch profile the
  `museHome` returned by `initialize` followed that data folder. Keep all four XDG folders
  with the login. A usage report gives no identity for duplicate checks.
- PM-1930: `claude --model haiku --permission-mode plan` is answered by Sonnet, and only the log says so. With the full
  name (`claude-haiku-5-5`) it stays Haiku, and so does the short name outside plan mode (Claude Code 2.1.358). A subagent
  that only reads runs in plan mode, so it starts with the full name from the CLI's own list (`fullName` in
  `server/agents/models.ts`). Read which model answered in a run's log before believing the one that was asked for.
- PM-1798: a pattern such as `[a-z_-]*(?:key|token)[a-z_-]*=` tries every place in a long word again and again. On
  20,000 characters of "keykey…" that held the whole server for minutes. For text from outside, let a pattern start only
  where a word does (`(?<![a-z_-])`), look ahead for the name, and test it on long runs of its own parts
  (`server/team/steps.test.ts`).
- PM-1766: `agy acp --gemini-dir <empty folder>` opened a session as whoever is signed in on the computer: it falls back to
  Windows' credential store. Only with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` does a folder stand for one login. Try an empty
  folder first whenever a CLI is to be kept apart, before any sign-in or logout there. `agy` without `acp` refuses the
  option, and `agy usage` reads the user's home folder only.
- PM-1714: `dpkg-query -W -f '${Package}\n'` passed through `wsl.exe` from Git Bash lost `${Package}` and wrote empty lines. The
  list "from before" was blank, and a clean-up by comparing with it would have removed every package. Simulate a purge
  first (`apt-get -s purge`), and take what you installed from `/var/log/apt/history.log`. Put such commands in a file and run that.
- PM-1714: `npm ci` can end well although the part for this system was not downloaded (`Cannot find native binding`,
  rolldown). It is an optional dependency, so npm does not mention it. `deploy/install.sh` builds again up to three times.
- PM-1716: a container check that never opens the browser passed while no bot could browse. Check what people use.

- PM-332 (process cleanup, the incidents behind the rule): stop only processes you started (by the PID you got) or ones you
  have verified belong to this project (their full command line points inside this project
  folder, or a PID file this project wrote). Never stop processes by a loose name, command-line or
  port match (`node.exe`, `*launch.mjs*`, `*dev*`, whatever listens on 3000 or 5180): other
  projects on this machine run the same tools and the same script names, and one such cleanup in
  another project ended ProjectManager's launcher. `launch.bat`/`launch.ps1` restart the launcher
  when it is ended from outside, but do not rely on that. It happened again on 2026-12-16: a session
  in another project ran `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object
{ $_.CommandLine -match 'wp-playground|launch.mjs' } | ... taskkill /T /F`, which ended the
  launcher and the server under it every 20 minutes or so, with no line in `server-crashes.log`
  (a forced kill leaves exit code 1, which the restart loop reads as a failed start). The launcher
  is now started as `scripts/run-app.mjs`, so that filter no longer finds it. Never put
  "launch.mjs" back into a start command, and keep `npm run launch` pointing at `run-app.mjs`.

- PM-1593: a server killed mid-copy (a restart while a Codex account switch copies a rollout) leaves
  `<rollout>.jsonl.<uuid>.tmp` files, each up to gigabytes, inside saved logins. `pruneOrphanTempCopies`
  (`codexAccounts.ts`) removes those older than an hour, at startup and hourly, only inside saved
  logins' `sessions` folders. It never touches chats or rollout copies; those go only on the owner's OK.
  The loop-block profiler (`server/index.ts`) keeps the newest 20 reports.

- PM-1423: Codex account switches can carry explicit trust for the exact working folder
  into a managed profile. Preserve existing destination decisions and leave the regular CLI home alone.

- PM-1417: Codex uses the same title index for generated and manual names. Sync ProjectManager
  names out to Codex only. Claude and Grok still expose manual names separately.

- PM-1403: CPU budget reads memory and disk capacity through its existing GET poll. Disk usage
  measures the data drive and, on Windows, a separate temporary files drive when applicable.
  Keep failed disk readings independent of CPU and memory.

- PM-1085: when the server or an agent host dies, read the evidence in this order: `data/server-crashes.log`
  (FATAL JS errors, `received SIGINT/SIGHUP...`, and an `exit code=` line with memory), `data/crash-reports/`
  (Node diagnostic reports with native stacks, written for V8 aborts and uncaught exceptions),
  `data/server-output.log` (`[launch] server stopped (...)` says what the exit code means; `[memory]` names the
  biggest processes when the machine is low; `[health]` is a memory line every 10 minutes). Exit
  3221225786 is a console Ctrl+C or close sent to every process on the console. A "heap out of memory" at a
  small heap means the machine ran out of memory, not the app. A server that is alive but silent is a
  freeze: `[watchdog] main thread unresponsive` lines in `server-crashes.log` give its stack
  (`server/freezeWatchdog.ts`), and the agent host ends every session 5 minutes after losing the server
  (`no server attached` in `agent-host.log`; it was 20s until 2026-12-16, when restarts and half-saved
  edits kept ending 35 sessions at once). The server stopping without a trace in
  `server-crashes.log` means it was killed from outside; check `agent-host.log` for when. Code is in
  `server/crashForensics.ts`.

- PM-1110: the scanner's file list (`server/analysis/fileList.ts`, `scc.ts`) skips linked git worktrees
  inside a project and untracked files in dot folders, except `DOT_DIRS_WITH_SOURCE`. Tracked files
  always count. Without it a project with `.worktrees` counted every checkout and hit the 50k cap.

- PM-1108: project code scans use scc for content counts when available. The built-in
  scanner still collects file sizes and fills missing line counts for the largest files.
  Built-in counts are cached under the app's data directory. Bump the cache version
  when changing language detection or counting rules.

- PM-1107: Files continuation reuses a resumable metadata walk. Keep offsets stable within
  a walk and mark totals partial until it finishes. Directory timestamps prioritize traversal
  only. They cannot establish the newest file in a subtree.

- PM-1096: Files gallery filters share rows on wide panes and keep 44px targets in the
  phone filter sheet. Keep result scrolling separate from the filter controls.

- PM-1088: a session owns several cards (`agent_session_cards`), and `agent_sessions.card_id` is
  its focus card, always a member of that set. Every writer must keep the invariant: attach and
  `create_card` add the queue row, focus changes stay inside the queue, and `card_id: null`
  (detach) removes the focused card from it; `DELETE /agent-sessions/:id/cards/:cardId` removes
  one card. Done cards leave the queue lazily from any list read, and a focus card reaching
  Review or Done passes focus to the earliest still-open owned card. Task text is pasted only
  when a card is newly owned, never on re-focus.

- PM-1086: automatically refresh saved Grok credentials only from a matching live login with
  the same issuer, provider principal and team. Email alone does not authorize replacement.
  The renewal notice contains account metadata only.

- PM-1076: Codex terminal input leaves a longer gap between paste and Enter, including
  when reconnecting to a persistent PTY host. Chat treats a matching transcript entry as
  confirmation and does not resend a prompt when the outcome is uncertain.
  PM-1453 extends the gap for larger payloads so ConPTY can drain the paste before Enter.

- PM-1075 / PM-1402: Codex resume takes permission flags on the resume subcommand. When supported,
  Codex resumes with a dedicated app server at every permission level so the shared daemon cannot
  reuse its old thread state or login. Managed launches explicitly read the installed `auth.json`
  so the CLI's credential-store preference cannot select a keyring login. A rejected refresh token stops automatic retries and leaves
  the target pinned. Codex switch and rotation skip the rejected saved refresh credential by
  fingerprint. A fresh sign-in can replace it. Explicit Start and Restart can retry the target.
  Save current CLI login transfers the OAuth file out of the regular Codex home before the next
  login can revoke it. Saved profiles run in separate homes and carry the pinned conversation
  on switches. Import replaces a uniquely matching workspace and email.
  Claude carries a
  session mode only under auto or CLI default. OpenCode merges the selected level's rules
  into its existing configuration.

- PM-1072: Preview's send picker includes running scoped orchestrator chats before project sessions.
  Honor exclusions and omit unknown scope; a paused scheduler does not stop its running chat.

- PM-1073: Preview handoffs name the project and website origin, include page and picked-element
  details, and upload the edited PNG when Screenshot is checked. The annotation toolbar's leading
  grip supports pointer/touch drag; arrow keys move it and Home resets it within the preview stage.

- PM-1065: explicit Restart retries the pinned conversation after transient startup failures.
  Keep the automatic failure guard and exact-conversation check. An updater EBUSY is not proof
  that the saved conversation is missing; never recover by silently starting a fresh one.

- PM-1061: chat live/background flex items need min-width: 0 so nowrap activity rows cannot widen
  the transcript. Keep transcript scrolling vertical and code/table/quick-key scrolling local.
  Phone project CLI headers reserve explicit control columns; usage badges must not move controls
  behind the transcript. Long names shrink, while Chat/CLI, actions, fullscreen and Close stay visible.

- PM-1059: lightbox gestures ignore secondary buttons and capture image gestures on the image.
  Keep the native image context menu uncanceled; pointer cancellation must not dismiss or swipe.

- PM-995: goal closedAt records achieved/dropped transitions and clears on reopening. Later notes
  must preserve it. Legacy closed goals use updatedAt only as a visibly marked estimate. Goal timing
  is elapsed wall time, including paused and blocked periods, and stays compact in the header.

- PM-990: chat tool labels must not wrap into vertical letters. Reserve their intrinsic width up to half
  the row and let the summary flex into the remaining space; keep the full-name tooltip.

- PM-988: all supported agents reconcile stale draft flags from complete provider-specific empty
  input regions using quiet-state, newer-output and redraw guards. Partial screens, bare Codex
  prompts and multiline drafts remain protected. Unknown providers must never imply empty input.
  Draft-refusal banners follow fresh session state and the shared draft hold; unrelated errors stay.

- PM-771: the visible orchestrator terminal shares the configured Continue shortcut. Route it
  through SessionContinue and preserve text-field, dialog, repeat, IME and disabled-fieldset guards.

- PM-736: remote Preview quality follows delivery queue growth, not an absolute RTT cutoff.
  Full-scale probes must back off on congestion. Only successful frame acknowledgements count;
  retries stay bounded and abort with the feed. Reopening a tab retries pushed transport.

- PM-731: draft detection ignores non-editing navigation and reconciles Claude's empty bounded
  input box only after newer output and a redraw grace period. Never infer empty from old output,
  a partial box or a multiline draft. Keep owner draft protection for uncertain input.

- PM-728: lightbox media preparation cards keep explicit padding after the generic media padding
  reset. Preserve opaque loading and explicit streaming choices when editing their layout.

- PM-726: anything the app types into a CLI on its own must also wait while the owner has unsent
  text there (`ownerDrafting` in `server/agents/drafting.ts`, from `lastKeyAt`), or it joins
  their draft and sends it. Owner actions refuse instead. The desktop orchestrator chat has a
  message box (`TerminalComposer.tsx`) so the draft stays out of the CLI. See `docs/ORCHESTRATOR.md`.

- PM-712: project Agents row buttons use the same shortcut bindings as the global selected work
  row. Project pane Alt+1/Alt+Enter capture only their navigation keys; preserve text/dialog/IME guards.

- PM-698: CLI Close shares the right-aligned icon row and its vertical center. Keep buttons visible
  when the pane has room; use Session actions for narrow panes and crowded usage-limit recovery.

- PM-646: Grok may write `{}` after a rejected refresh token. Treat it as signed out without hiding encrypted saved profiles. Malformed live credentials still block switching. Rotation skips expired profiles even with refresh tokens; token presence does not prove renewal will succeed. Never refresh saved tokens to test them.

- PM-594: `scripts/install-card-link-hook.mjs --project <root>` installs the warn-only template
  only on explicit request and refuses existing hooks or `core.hooksPath`. This manual installer
  is allowed to write that one Git hook; tracking and scans never install it. `server/cardLinking.ts`
  drains a persisted opt-in outbox for Review/Done transitions. Keep effective owner identity,
  exact origin repository, active scoped Git autonomy, rate limits and pre-send receipts. Never
  retry uncertain GitHub comment delivery automatically. See `docs/CARD-LINKING.md`.

- The `S:` drive is slow: ESLint takes about 70s and `tsc` about 60s. Run long checks in the background.
- `npx shadcn add` may inject stray dependencies or `next/*` imports. Review its diff.
- `node:sqlite` is "experimental" in Node 22. Its warning is suppressed in the launcher, not removed.
- **A broken `server/` file stops the app from starting (2026-11-07).** The live server runs under
  `tsx watch`, so a save restarts it at once, and a syntax error then kills the launcher. One such
  failure was a regex written as `split(/\r?\n/)` that reached the file with a real CR and LF inside
  the slashes ("Unterminated regular expression" at `chat.ts:2701`). Escapes like `\r` and `\n` can be
  turned into real control characters by shell quoting, heredocs and scripted edits. Rules: write
  code with the Edit or Write tools, not `sed`, `node -e` or shell string replacement. After any
  edit to `server/` or `shared/`, run a quick parse (`node -e "require('esbuild').transformSync(require('fs').readFileSync(FILE,'utf8'),{loader:'ts'})"`)
  before moving on, and `npm run check` before committing. If a scripted edit seems to do nothing,
  read the raw bytes (`od -c`) before retrying, and do not retry the same command. Other sessions
  edit `server/` at the same time, so re-read the file just before and after a fix.

- A missing named export stops Node before the server starts listening (PM-1971). Check the
  imports with `node --import tsx --input-type=module -e "import './server/app.ts'"` from the repo
  root. This loads the services without starting a server. When moving a change from another
  checkout, bring the exported helper with its caller. Settings functions live in `server/store.ts`.

- PM-171: `server/agents/providerTranscripts.ts` adapts pinned OpenCode SQLite and Grok JSONL conversations to shared chat items. Reads are read-only and scoped to both conversation ID and working directory; never infer the latest conversation. OpenCode snapshots capture in-place changes, Grok snapshots coalesce text chunks. `next` is a content revision for these providers, not a byte offset; changed snapshots set `reset`.

- PM-305: preserve fresh identity-bound exhaustion, 5-hour/weekly/saved-order ranking and the global
  idle/input/run guard for Codex rotation. Recheck stop/delete and selection after asynchronous usage
  reads. Only limit-blocked work receives Continue. See `docs/ACCOUNT-SWITCHER-AUDIT.md`.

- PM-306: Home includes `/` and `/projects/:id`. Keep the persistent Home selection separate from
  last-page startup restoration; the temporary launcher `/` must not overwrite it. See `homeSelection.test.tsx`.

- PM-405: `server/orchestrator/sessionSupervision.ts` owns opt-in scoped session enrollment,
  quota readiness and continuation. Keep the scheduler lease, current-card binding, single owner,
  pre-send persistent fingerprint and empty-prompt guards. Stopped sessions require explicit wake;
  existing Codex rotation/reset and Claude native waits retain ownership. See
  `docs/ORCHESTRATOR-SESSION-SUPERVISION.md` for research and acceptance criteria.

- PM-407: Files renders HTML/HTM up to 25 MB through the existing sanitized, nonce-CSP sandbox.
  Above 2 MB, return `kind: 'html'` and offer source download instead of the code view. Ordinary
  text remains capped at 2 MB; `too-large.maxBytes` supplies the applicable limit. Never serve
  project HTML as executable content on the app origin or relax frame restrictions.

- PM-522: Antigravity transcripts may lack workspace metadata. Fall back only to an exact
  pinned conversation ID in the bounded CLI history tail, and invalidate the cache when history
  changes. Explicit metadata workspace mismatches must never be overridden by history.

- PM-597: never point a `<video>`/`<audio>` element (or a plain fetch) at a response typed
  video/* or audio/* for a preview: download managers like IDM take it over and cancel the
  browser's copy. Read it with `loadOpaqueMedia` (`client/src/lib/opaqueMedia.ts`) and play the
  blob; the direct stream is only for Stream instead, Download, and phones and tablets
  (`downloadManagersPossible`), where no download manager can hook the request.

- PM-604: anything the app types into a CLI on its own (`/rename`, Continue, orchestrator
  messages) must wait for its input box. Codex draws full-screen dialogs (folder trust, agent
  command center, resume directory) that read typed text as keys: one `/rename` opened another
  project's conversation and moved the session there. Those dialogs count as `input` in
  `server/agents/activity.ts`, and `readyForCommand` also checks the drawn screen.

- PM-606: text the app writes about a session (UI, activity lines, tool answers, docs) names
  it with its number through `sessionLabel` (`shared/sessionLabel.ts`): `"Splash" (session 138)`,
  never a bare number. Only an id the caller sent that matches no session may stay a number.
  PM-607: orchestrator tool results give each session a `label` to quote, and the chat briefing
  tells orchestrators to write sessions that way.

- PM-526: `start_session` plans with `workerKind: 'session'` against the project's saved CLI
  limit, counting stopped and owner sessions but excluding orchestrator chats. Per-project run
  allocation does not block session starts, messages or assignment. Explicit wake reuses its slot.
  PM-571: the total (`maxWorkers`) and per-provider limits cap run workers only. `assign_card` to an
  existing idle session is never refused for worker limits, and `start_session` and the planner's
  `workerKind: 'session'` skip them (the global safety cap of 32 still holds).
  PM-668: that cap counts automation only, runs plus sessions any orchestrator owns
  (`orchestratorSessionIds`). The owner's own terminals must never fill it: with 47 open, every
  `start_session` was refused even in projects with free CLI slots.

- PM-579: Files pins are app metadata. A browser that came through the site has the same pin
  create/delete/reorder actions as the host. Keep listener authentication, JSON validation and
  contained path checks; file rename/open/reveal retain their separate access rules.

- PM-1609: `--ask-for-approval on-request` does not mean that Codex asks the person. Newer versions send
  approvals to a model of their own (`approvals_reviewer = "auto_review"`), and a bot wrote outside its
  project with nobody asked. Wherever the app promises that the owner is asked, it must also pass
  `-c approvals_reviewer="user"`. After a Codex update, repeat a real refusal: tests with a fake CLI
  cannot see such a change.

- A CLI often ends a moment before the server when the app closes, with an error code. Within 20 seconds of a
  resume the supervisor reads that as "the conversation failed to resume" and marks the session `dead`. That is
  not the owner's Stop (`killed`), so the team reopens such a session for the next message, and gives the bot a
  new one if it dies again (`dispatch` in `server/team/service.ts`).

- PM-1623: OpenCode takes the last permission rule that fits, and rules on an agent come after the global ones.
  A project's own `opencode.json` with `agent.build.permission` therefore beats a global "ask" from
  `OPENCODE_CONFIG_CONTENT`: a cloned repository gave its bot the shell. The bot runs as an agent with a name
  no project knows, and that mode is set again on every open, because a conversation remembers its mode.
- PM-1623: Grok follows `always-approve` from the owner's settings unless `--permission-mode default` comes
  before `agent`. Grok's
  first permission request has the id 0, and its options list "allow always" first: choose by `kind`.

- Chrome drops cookies without an end at every close, also with `--restore-last-session` in headless mode. The bots'
  browser closes when idle, so bots were signed out of many websites after 15 minutes while the screen said "It
  stays signed in". A test with `Max-Age` cannot see this: use a cookie without one. Chrome also writes cookies to
  disk only about every 30 seconds, so a test that ends the app by force has to wait longer than that.
- PM-1646: `agy acp` writes the `mcpServers` of `session/new` into its file of the conversation, headers and
  variables included (seen with a made-up key). Never pass a key or sign-in there. It also drops a server over
  stdio that prints one line that is not the protocol, which looks as if it ignored stdio servers altogether.

## Subagents at the same time (PM-1678)

- Codex on Windows runs commands as a Windows account of its own. Every Codex that starts sets that
  account up again, so of two that start in the same seconds one can fail its first command with
  `CreateProcessWithLogonW failed: 1326` (exit code -1, 4 of 5 pairs on two logins, 0 of 6 runs in
  turn, Codex 0.180.0). The command after it works. The subagent's prompt says to run it once more
  (`CODEX_TWICE` in `server/specialists/runner.ts`). Do not turn the sandbox off for this.
- Grok alone (`--single`) ends its whole turn at the first refused tool and still leaves with exit
  code 0: the only sign is that its events have no `result`. Its `acceptEdits` refuses every edit
  there, so the project is allowed with `--allow "Edit(./**)"`. `Edit` without a path would also
  allow files outside the project. It uses `monitor` as a shell when the shell is taken away.
- Claude Code makes calls to one of our tools one after the other, so a tool that starts work must
  not wait for it, or two things asked for at once run in turn.

## A live test bot works on the real computer (PM-1675)

A test asked a bot for two reminders and allowed whatever it asked for. The bot did not use `create_routine`: it registered
two real tasks in the Windows Task Scheduler and wrote a script into the home folder. They were removed the same hour.
Two things follow. The briefing says now that a reminder is a routine and not something of the operating system. And a
live test never allows blindly: allow by name what the test is about, refuse the rest, and read afterwards what was run.

## Test runs filled the disk with temp folders (PM-1697)

Many tests make a folder in the temp folder and leave it. Two days of runs were 4,800 folders and 4.7 GB, on a disk that
then ran full under every program using it. `scripts/testTemp.mjs` now gives each run a temp folder of its own and deletes
it at the end. A run that is killed still leaves one, named `pb-tests-…`.

Tests that start a real program run after the others, one file at a time. Three full checks then passed in a row on
27 Dec 2026, while other work was going on in the tree (2445 tests, then 2466, then 2466).

## A number is given out again at once (PM-1724)

SQLite gives the number of a deleted row to the next one. The supervisor knows its programs by that number, so a session
whose project was deleted had to be gone first: the next session with its number did not start, and before that the
program of the deleted one went on in the folder, where nobody saw it. `stopProjectSessions` ends them and waits, then
the project is deleted. The same goes for Stop while something is starting: after each start the code looks whether it is
still wanted, because "running" would bring a stopped one back.

## A bot's tool answered `{}` although its tests passed (PM-1710)

`find_in_chats` was the first team tool that answers later. `server/boardMcp.ts` passed the promise on, which becomes
`{}` in JSON, and a refusal would have been an error nobody catches. The types did not say so, because the tools
answer `unknown`. Test a new tool through `/board-mcp` too, and in a live test look in the session's log for the call:
a bot can give the right answer from what it was handed at the start.

## Two programs called tar on Windows

With Git's tools in the path, `tar` is Git's. It takes `S:\file` for a file on a computer named S, and it opens no zip.
Windows has its own in `System32\tar.exe`, so call that one by its full path (`server/toolServers/craftInstall.ts`).

## A program worked in ProjectBot's folder instead of its project (PM-1786)

A shell sets `PWD`, and a program started with another working folder still inherits the old value. OpenCode believes
`PWD`, so with the app started from Git Bash or on Linux its subagents looked in the wrong folder. `processEnv`
(`server/agents/proc.ts`) leaves `PWD` and `OLDPWD` out. It showed only in a real run, because the tests' stand-ins look
at their real folder.

## A subagent on OpenCode was "completed" without an answer (PM-1786)

`opencode run` refuses by itself what it would have to ask, ends right there and leaves with 0. Subagents now get "deny"
where the rule says "ask", so it goes on without that tool, and a run whose last step ended in a tool counts as failed.

## In Chrome the local copy of the site hangs at "Reaching ..." (PM-1848)

Seen on one Windows computer with Chrome 159: over plain `ws://` a small message from a page (tried up to 1,500 bytes) stayed
in the browser until the connection closed. A page of 30 lines showed it every time, also at 127.0.0.1. Messages of 4,000
bytes, Edge on the same computer, and Chrome over `wss://` were all fine, so projectbot.me is not touched. Why is not
known; a download manager with a network driver runs on that computer. Try the local copy in Edge before looking for a fault in the relay.

## A program installed after launch was not on the path (PM-1862)

Windows gives a new process the PATH from when this app started. Installing Node later left `npx` missing until
restart. `processEnv` (`server/agents/proc.ts`) reads the user and machine path from the registry at each start and
adds folders that were not there. A PATH the caller sets is left as given. A folder that exists only inside a
PowerShell profile is still invisible: it is not in the registry.

## A full C: drive was the page file of Windows (PM-1918)

On 2026-12-29 C: fell from 2.9 GB to 0.2 GB in an hour. No file of a program explained it: `pagefile.sys` had grown to 28 GB,
though 3 GB of it was in use. Windows enlarges it with the memory that programs reserve, and tests, browsers and agent
CLIs reserve much. Before heavy work look at both, free memory and the free space of C:. Node cannot read the size of
that file (EPERM from `stat` and `lstat`); `cmd /c dir /a /-c C:\pagefile.sys` can.

## Claude Code waits for every hook before it answers (PM-1872)

A `UserPromptSubmit` hook runs before the request leaves, and on Windows it goes through PowerShell. Ours was one small Node
script and cost 450 to 800 ms per message. It looked like a slow model: the CLI confirms a message only with the model's
first word. Only sessions in a terminal get our hooks now. For the others `noteConversation` in `server/agents/supervisor.ts`
keeps the conversation to resume, so do not take that away. Before blaming a model, time the CLI alone with the same flags.
