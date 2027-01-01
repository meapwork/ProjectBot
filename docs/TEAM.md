# The team: agents, threads and messages

**Where this lives:** the service in `server/team/`, its types in `shared/team.ts`, API routes in
`server/team/routes.ts`, the messaging tools agents get through the board bridge in
`server/team/tools.ts`, and the screen (a project's Bots tab) in `client/src/team/`.

**Change a bot's picture.** Open **Edit bot**, then **Customize** under
[Appearance](screenshots/bot-appearance.png). Choose a workshop hat or use **Random** to
try a different one. **Upload** accepts PNG, JPEG, GIF and WebP. **Remove** brings back
the portrait underneath. To try a colour of your own, choose the plus sign under **Accent
color**. The crossed circle restores the default. **Done** folds the choices away.
**Save** applies them. **Cancel** keeps the previous look.

The picture belongs to the bot's ID. Two projects can each have an Atlas with a different
picture. An upload stays with the bot on this computer and travels with the team to its
connected browsers. The Inbox asks for pictures when you open it with bot items waiting.

**Reply and react.** In a direct chat, hover over a message, focus its buttons or tap **More**.
Choose **Reply** to keep writing with a short quote above the box. Escape or **Cancel reply**
removes the quote and keeps your draft. Select a sent quote to see the original. You can
reply to your own message, a finished answer or a public update while the bot works.

Only the message number and part travel with the request. The server checks the thread,
looks up the words and sends up to 320 characters as background. The send ID covers the
reference. A branch points to its own copies. Removing the source clears its preview.
**React** saves one choice per part for you. Select the reaction again to clear it.
Reactions stay in this chat and never call the model. A public update keeps its ID when
it becomes the final answer.

**Mark unread** includes the chosen answer and later replies until you return to the chat
or send another message. **Read aloud** appears when a local browser voice is available.
It starts only when you select it. Use **Stop reading** to end it.

**Pinned messages.** Choose **Pin message** or **Pin answer** under **More**. Open **Pinned messages**
in the bot menu to see the newest pins first, including those in archived threads. Select a row
to jump to that part of the conversation. Select its pin to remove it from the list.
If more than 5,000 messages would have to load, the older turn appears above the recent messages.

Each pin refers to the original message and its part on the computer. The list reads previews
in groups of 50. Moving a queued message moves its pin. Branching leaves pins in the original
chat. A pinned message stays visible after a retry even if the first attempt had no reply.
Deleting the message removes both pins. Only the owner controls pins. They stay out of
bot memory, channel conversations and prompts.

**Desktop bot shortcuts** (PB-60). Ctrl+↑ and Ctrl+↓ follow the displayed bot order, including
other project groups. They skip channels and closed folders. They also work in the message box
unless the draft has several lines. Change the keys under Settings, Shortcuts.

**Pinned bots.** Choose **Pin to the top** to move a bot into the horizontal row above the list
on any screen. Only pinned bots appear there. A shortcut opens a question or unread thread
first, then active work or the latest open conversation. Its menu includes **Unpin**.

**Bots on a phone.** Browsing the list leaves messages unread.
Tap Search to the right of **All** and **Unread** to find a name or
recent preview. Type `@` and choose a bot to create a thread without sending a message.

Tap the rings to see **Plan limits**. For each tool the header uses the login with the most room
in its tightest reported window. It shows up to two tools, starting with the lower allowance.
This is separate from the pool's choice for the next turn. Open the sheet for all signed-in
plan accounts in tool order, including those left out of rotation. The bar shows allowance left.
The tick shows the time left as a fraction of the window. Reset times use the phone's time zone.
While the list is visible it reads the saved account reports every 30 seconds and when the sheet
opens. An expired window waits for the provider's next report.

**Phone chat.** Tap the bot's name for the thread list, including New thread and the archive.
The row above the composer opens **Thinking**. It follows new steps until you scroll up.
Close the sheet with its button, Escape or a downward swipe on its heading. Each failed tool
can show the error excerpt if one is available. Desktop keeps its inline disclosure.

**Live tasks and updates.** A Codex `turn/plan/updated`, an ACP `plan` or a Claude Code
`TodoWrite` replaces the current turn's checklist. The server accepts up to 40 entries and
shows up to 240 characters of each after masking. An empty plan clears it. This display has
no effect on board cards, permissions or retries. The last five public updates can appear
between the steps that produced them. Codex supplies public summaries only. The list and
updates disappear when the turn ends. If masking keys cannot be loaded the server omits them.

**What has been checked (2026-12-25), with real CLIs:** Claude Code and Codex agents asking and
answering each other over the direct connection; approvals, a question to the owner, Stop, and a restart
in the middle of a turn; a message held for the owner and let through; recent context going along; reading
a teammate's conversation, and the refusal when two bots are not connected; a routine made by hand and one
made by asking a bot; the backup model taking over when the first does not exist. **With fake CLIs only:**
OpenCode, Grok and Antigravity agents, a Codex approval, compaction, and moving at a real usage limit.

On screen an agent is a "bot", a thread is a tab in the conversation's header, closing a tab only takes it off the screen (archiving is in the list of threads), a specialist is a "subagent", compacting is "Free up memory" and
starting fresh is "Start over". The code and this document use the technical names.

## The model

A project has **agents**. An agent has a name, an optional short role, instructions from the owner,
and a model (a CLI, optionally an account, model and reasoning effort) with up to 8 backups in order. Each agent has one **main thread** and up to 8 open
**side threads**. A thread runs in one CLI session, started on its first message or adopted from an
existing session of the same CLI. A new thread is named after its first message.

**Make it a bot** (in Terminals, for Claude Code and Codex) puts a new bot behind a session: it starts again without a
terminal, with its conversation and login. New session has lists for the model
and login, and the bot keeps those. A model chosen inside the CLI is not known here: a restart and the bot use the one
from New session, or else the tool's default. What was said before is not in the chat; the terminal of the bot shows it. It is
refused while the session works or asks something, and for Codex also when two conversations could be the one of this
terminal. If the start in the chat fails, the session is a terminal again and there is no bot.

**Files and pictures** (`server/team/messageFiles.ts`) go with a message of the owner: six at most and 30 MB together. The
message row names them, so a backup model gets them as well, and the text lists their paths.

- A picture (PNG, JPEG, GIF or WebP) goes to the model itself: Claude Code gets the bytes, Codex the path, and a tool on ACP
  the bytes if it said that it takes them. The browser scales a large one to 2,000 pixels and refuses one it cannot open. The
  server checks the kind and size again, because a picture that a model refuses stays in the conversation and fails every
  turn after it. A model without sight says so itself.
- Any other file is opened by the bot. Where a tool would ask first (Claude Code, OpenCode), it need not for the files of its
  own chat or channel. Another file in the same folder, or writing to one of these, goes by the bot's rules as always. Codex,
  Antigravity and Grok read outside the project without asking, so there the rule changes nothing (`wasGiven` in `channel.ts`, `opensGiven` in
  `acpPolicy.ts`). Whether it can read a PDF depends on the tool and the model.

They are in `attachments/chat` in the data folder and go when no message shows them. The CLI keeps a copy of what it read in
its own history. The app shows pictures and only saves other files, since a page could otherwise run as part of the app. A bot
in a terminal gets the paths alone and may ask before it opens one. Bots cannot attach files; what they make in the project
is linked (below).

**Files that an answer names** (`client/src/components/namedFiles.tsx`) are links to Files when they are in the project, in
chats, channels and the chat view of a terminal. The names are taken from code marks and links, and picture names from
anywhere; `POST /projects/:id/files/named` says which of them are there. It never looks at a path outside the project. A
link may write a space as it is, as `%20` or in `<…>`, or be a `file:///` address, and a place such as `src/app.ts:12` or `#L12-L20` opens the source at
that line and marks it (`shared/filePlace.ts`). Up to six pictures show under the answer. A picture from the web stays a link and is not loaded by itself.

**Files and links** in the bot's menu (`server/team/library.ts`) lists all of that for one bot, its channels and archived
threads too: files the owner sent, files of the project its answers name that are still there, and web links as the chat
draws them. Each shows once, where it was said last, and leads to that message. It is read from the messages when it is
opened and stored nowhere, so what is deleted is gone from it. The last 2,000 messages and 2,000 names are looked through, and
it says when there is more. A file that changed without being named is under its answer only.

Choose **Copy message** under **More** for the original text, Markdown included. A code block has its own Copy button.
**Save as a file** in the menu of a chat or a channel gives the whole conversation as Markdown (`server/team/saved.ts`): who
said what and when, what the bots asked each other for it, and the names of files, not the files.

**New thread from here** (`POST /team/messages/:id/branch`), on an answer in a bot's chat, copies what the thread was told and
answered until then into a new one. The bot begins there in a new session with an extract of that, as after a change of model,
so in a long conversation it knows the last part in full and can miss the oldest. Failed messages, and what the bot asked its
teammates, are not copied. `copy_of` marks a copy, and search leaves it out. A channel has no such button.

**Deleting a message** (`DELETE /team/messages/:id`, under **More** on your message) removes it with its answer and its
files, from every thread it was copied to. What bots asked each other for it goes too, over any number of them (`origin_id`),
and those bots start a new session as well. It also goes from the name of a thread that was called after it, from what the
bot passed to teammates as background since then, and from the logs of ended sessions that had it. The bot leaves its session and goes on
in a new one, with an extract that is without that turn. It is refused while the bot, a teammate or something in the
background still works, and waits up to 15 seconds for a connection that has just answered. What stays: later answers that
repeat it (delete those as well), what a bot told a teammate for another message, tasks of subagents, the AI tool's own
history and notes on this computer, such as Claude Code's memory (this app never touches them), and the service behind the tool. So a password that was in a message
has to be changed.

In a **channel** the bin takes the whole exchange that began with the message: what the bots asked each other for it, and
their answers. Everyone reads a channel, so every bot that heard it leaves its session, also one that only got it as background with a
later message. It is refused while any bot of the channel works. What a bot said that was deleted before this version stays.

**What a turn changed** (`server/agents/structured/edits.ts`, `server/team/changes.ts`, `client/src/team/Changes.tsx`). Under
an answer stands which files the bot changed for it, with the lines added and removed, and each opens to show the change
(`GET /team/messages/:id/changes`). It comes from what the tool itself reports of its edits, never from git: bots and
terminals share one folder, and a comparison would put the work of one down to another. So a file that a command changed
is not listed, and a line says when commands ran. Nothing is read from or written to the project for this. A file that
can hold a password or a key (`.env`, `*.pem`, names with "secret" or "credential") is listed without its change, which is
not kept either. At most 100 files a message and 60,000 characters a file. A bot in a terminal reports nothing.

**What a new session is told.** Whenever a bot begins in a new session (another tool or login after a limit, Start over, a
conversation that did not reopen), its first message carries an extract of the whole chat: the last session's own record,
and before it what this app has of the chat and that record has not (`saidIn` in `service.ts`). So it holds after a second
and a third change, and for a tool that leaves no record. It is bounded: about 24,000 characters, the newest first.

**When a tool no longer has the conversation.** Its record can be deleted, or be on another login. The session is then left,
and the message that waited goes to a new one (`goOnAnew`). A tool that stays running says so when it opens
(`Channel.lost`). For Claude Code and Grok the app looks before the start, and never starts a bot's session afresh by
itself: that one would know neither the chat nor who it is. A limit or a missing sign-in is not a lost conversation.

**On a backup.** The chat header and model picker show the active tool, model, effort and login.
Hover over the header button for the reason and the expected return time, when known.
Opening the picker or choosing the checked backup leaves the saved order alone.
Changing effort keeps an automatic login in the pool. Changing the login or effort updates
that backup for the next turn. A thread with its own model shows the bot's backup settings
read-only. Use **Backups and more** to edit the bot's list.
When the first choice has room again the picker follows it, even while open.
If every model is below the chosen allowance threshold, the first can run up to its limit.

**The bell** (`GET /team/waiting`, `client/src/team/WaitingBots.tsx`) lists, from every project and on every page, what bots ask,
which of them cannot go on (every model at its limit or not usable) with the reason and the time, and which chats and channels have an answer that was not read. A permission or a question is answered there with the same
card as in the chat. An answer leaves the list when its chat is opened. The number is in the title of the browser tab as
well. With "Notify me" on, each of them is one desktop notification, once per browser, while the app is not in front.
Browsers allow that on this computer and over https only, so not on a phone in the local network. Terminals keep their own
part of the list.

**Editing a message** (`POST /team/messages/:id/edit`, under **More** on your message) opens a new thread with everything
that came before it, and puts the text and the files back in the box. Nothing is sent until you send it, and the first
thread stays as it was. Files are not uploaded again: they go along by the name they are stored under (`kept`), which is
taken only when a message has that file. The files in the box are kept in the page, so a reload before sending loses
them, as with any file that was picked. Channels have no such button: a channel is one conversation for all of its bots.

**Search** (`GET /team/search?q=`) finds messages and answers that have all the words, in every project. A conversation
shows its newest 200 messages, a channel 300; "Earlier messages" and a search hit ask for more with `from` (a message)
and `more` (how many before it), at most 5,000 in all. What a deleted bot said in a channel is found in
what was kept of it (`saidByGone`).

Agents are addressed by name: `Forge` is its main thread, `Forge / Pricing page` a side thread. A name
cannot contain `/` and cannot be `owner`, `the owner` or `all`.

Agents on every CLI can send messages (`TEAM_SENDERS`). One exception: a Grok agent whose conversation was
moved to a terminal can receive and answer there, and not send.

## Two ways to a CLI

Agents run over a **direct connection** (`server/agents/structured/`): Claude Code with its JSON stream in
both directions, Codex with its `app-server`, and Antigravity, Grok and OpenCode with the Agent Client
Protocol (`agy acp`, `grok agent stdio`, `opencode acp`). The CLI confirms each message by
id, says when a turn ends, asks for approval in a form the chat can show, and reports its context and
limits. There is no terminal. "Continue in a terminal" in the bot's menu moves the same conversation to
one, and back.

In a terminal a message is typed, and the CLI's own transcript shows what happened to it. Sessions that
started in one before their CLI had a connection stay there until they are started over. The rest of this
document says "typed" for both.

### Adding to a request while the bot works

Write in the same chat. Claude Code and Codex can take the follow-up directly.
Grok uses its interject request. Antigravity from 1.5 can take a second prompt
after the first update. Devin and OpenCode must offer the feature when they connect.
An active backup keeps the turn even if the first choice becomes available again.
Changing the model, login eligibility, access or keys takes effect between turns.

In a direct chat, each accepted follow-up adds context to the same job. Completed public
messages stay beside the request the bot was answering. A new reply appears below your
follow-up, including after a reload. The unfinished text belongs to the message where it
started. A batch of follow-ups can share one answer.

The service saves masked public messages in `team_messages.replies_json` on each pass
and promotes the last reply for each request to its answer when the turn ends (PB-63).
The reply ID distinguishes two messages with the same words. A long turn keeps every
completed public reply, including bursts between saves. Each reply uses the same
8,000-character limit as an answer, applied after masking. If the keys are still loading
when a turn ends, other bots can keep working. If the keys cannot be read, the chat shows
an error and leaves the unchecked text out. A branch or saved chat keeps the same order.
Tool activity and private reasoning stay out of those messages.

When a bot must finish first, you can cancel any waiting message. A direct chat
gives consecutive messages to the provider together in order, up to ten messages,
30,000 characters and the usual attachment limits. The final answer belongs to the
last message. Channels, routines and messages with their own context stay separate.

A question still needs an answer on its card. Only one follow-up at a time can be
in transit per thread. If the provider refuses it, the bot can take it next turn.
If the receipt is lost, check the answer before you retry. Other bots keep working.

### Command approvals in direct chats

**Settings, AI tools & usage, Bot command approvals** (PM-1945) controls how ProjectBot answers identifiable native shell questions. The bot overrides its project, which overrides the global default of Ask. Inherit follows later parent changes independently of other bot rules. Deleting a project or bot clears its command overrides in the same database operation. A tool can already allow commands on its own. Ask cannot force that tool to ask.

Only the local owner can save these choices or approve the remaining commands of a turn. Allow covers pending and future eligible commands when selected on the card. Commands can access files outside the project and use the network. Ask again pauses automatic approval for the turn. A refusal, Stop or a new turn ends a temporary grant. Read-only bots, channels, routines, messages from other bots and external apps are excluded. Tool connections, file approvals, separate access requests and questions retain their own checks.

In a direct chat, **Approval scope** starts at **This command only** (PM-1954). Choose
**This turn only** for temporary permission. **Allow and save** changes the selected default
and releases eligible waiting commands that inherit it, just like a change in Settings. An
explicit bot rule hides the project and global choices. An explicit project rule hides the
global choice. The server checks again before saving. A paused turn stays paused until the
owner grants it another approval for multiple commands or the turn ends.

The inbox, chat and Screen Use share a fresh ID for each question. If the tool withdraws or
replaces it, a reply to the old card expires even when the provider repeats its request ID.

### When a direct chat tries again

The browser gives each send a new `requestId` (PM-1953). If the network loses the response, it
tries once more with that ID. An unchanged text draft keeps it across a reload. Attachments and
their retry ID last while the page is open, including a switch between chats. A completed send
frees the composer for new work, even if the next message has the same words.

The server records the ID and a digest of the text, files and **Do it now** choice on the message
itself. A repeat in the same thread returns the current delivery before saving files, interrupting
work or adding anything to the queue. A different payload with the same ID gets a 409. Deleting
the message removes the receipt. Clients that omit the ID still submit a new message each time.

### When an AI tool stops during a request

The original message stays in the queue. It keeps its recovery count across restarts (PM-1947).

| What the AI tool reports                                                                              | What ProjectBot does                                                                                               |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| An empty final result or a recognized temporary connection error before any work                      | Tries up to two available backups. If none is ready at the first failure, waits three seconds and tries once more. |
| A missing conversation before any work                                                                | Opens a replacement once, using the saved chat.                                                                    |
| A connection error or overload after an action, a tool result, an approval request or a written reply | Stops and keeps the result so far. Check the last step before sending another request.                             |
| A provider cancellation with a final result and no work, reply or approval                            | Tries a direct chat once more in place, including follow-ups accepted in that turn.                                |
| You pressed Stop, the connection closed, or the provider interrupted work in progress                 | Keeps the partial reply and waits for you.                                                                         |
| An explicit usage limit                                                                               | Uses the bot's backup order and tells the next model if work began.                                                |

ProjectBot records Stop before asking the tool to stop. A restart while the tool is responding
respects that choice. Automatic recovery uses the same deliveries and attachments.

If you added messages to a direct chat while the tool was working on an earlier one, you may
see one **Retry** button with a message count. It covers only messages the tool accepted into
that turn. ProjectBot checks that they still belong together and queues them all in order in a
single transaction. A repeated click cannot queue another copy. Separate turns keep their own buttons.

### Who decides over the Agent Client Protocol

These three CLIs ask before they act, and `acpPolicy.ts` answers with the bot's rules. What the rules leave
open is shown to the owner. The app only ever answers "this once".

| What bots may do                                 | Allowed                                                  | Asked                                             | Refused         |
| ------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------- | --------------- |
| Only read                                        | messages to teammates                                    | reading, searching or fetching, when the CLI asks | everything else |
| Change files in the project, or decide by itself | messages, and changes whose every file is in the project | everything else                                   |                 |
| As its AI tool is set up                         | follows Settings -> Permissions for that tool            | what that level leaves open                       |                 |
| Full access (local computer only)                | everything the CLI asks to run or change                 | only questions the bot puts to the owner          |                 |

- **A request to change files** shows each file with the lines that go and come (`asked` in `edits.ts`), in the chat, in a
  channel and in the bell. `placed` adds a word for a file outside the project, also through a link, and for one that git
  or the CLIs obey. Every file is named; of long changes 20,000 characters are shown, and it says that this is not all.
  Codex names no file in its question, so they come from the change it announced before. OpenCode asks about a file
  outside before it says what for. For a command nothing says where it writes, and we do not guess.
- With "As its AI tool is set up", Codex may let a model of its own answer its requests, also for a file outside the
  project (seen live). "Change files, and ask me for the rest" sends them to the owner.
- A file counts as in the project only after links are followed. `.git` and the CLIs' own settings
  (`.claude`, `opencode.json` and the like) always ask, because they decide what may run.
- **Codex** can start in a sandbox that only reads, and then took that for the answer about one time in three. A bot that may
  ask is told so with its first message (`ASK_PAST_SANDBOX`, PM-1939): twelve of twelve then asked, and wrote the file.
- **Grok** is started with `--permission-mode default`. Without it the owner's `always-approve` setting
  applies and nothing is asked, which is what "As its AI tool is set up" means. It runs a few harmless commands,
  such as `git status`, without asking.
- **Antigravity** does not ask for commands its owner has allowed in its own settings.
- **OpenCode** asks for nothing by default, and a project's `opencode.json` can loosen any agent it can name.
  The app gives it an agent of its own with a name no project knows, sets that mode each time the conversation
  opens, and sends nothing if it is not taken. Its subagents are off, because they follow rules of their own.
  In a terminal these rules do not apply.
- Grok and Antigravity end a turn without a word after a refusal. The app then asks once for an answer that
  says what could not be done.
- Connected tools ask, with one exception: Grok as it is set up, when its owner turned on `always-approve`
  (`docs/TOOL-SERVERS.md`).
- A sign-in or quota error is passed on in the CLI's own words. Which words each uses for a spent quota has
  not been seen yet over this connection.

A message that was under way over a direct connection when the app stopped **goes on by itself** once the app is there again
(PM-1934, PM-1938, PB-4, `cutOffByRestart` in `service.ts`), whoever sent it: you, a teammate, a channel, another program or a
routine. It is the same message, put back before what waits with the note to check what is done already, so nothing shows
twice and nobody hears of a failure. Only once the CLI had confirmed it, up to 8 app restarts within a day, so repeated
restarts do not cut off work in progress. After that cap, or when the CLI alone restarted without the app restarting, it
becomes `interrupted`. A routine's run goes on only when a missed one would be made up for (PM-1936): not at an interval, and
not with the next one less than an hour away.

When a tool reconnects between checks, ProjectBot reads the result from the connection that
received the message. A confirmed answer stays complete. An unfinished turn keeps its public
updates and offers **Resume**. This sends the request again with a reminder to check the work
already done. Only the owner can start that retry. A line at the end of a transcript cannot
confirm the result of a particular turn.

A subagent that was at work then is failed with "ProjectBot stopped while it ran", and the bot that goes on can ask it
again. Its process can outlive an app that was stopped hard, so the next start ends it first
(`server/specialists/leftover.ts`, PM-1937): only one with the noted number and the noted start time.

**Send again** makes a new message of it with the same files. When work on it had begun, the bot is
told so, and to check what is done already before it goes on. The old message then says that it was sent again, and is not
offered a second time (`again_id`).

## Messages are deliveries

Everything said to a thread is a stored row with a status, whoever sent it. The kinds are
**request** (the sender waits for an answer), **update** (it does not), **result** (the answer to a
request) and **routine** (the clock sent it).

| Status        | Meaning                                                                                 |
| ------------- | --------------------------------------------------------------------------------------- |
| `queued`      | Waiting for its turn. A reason says why.                                                |
| `starting`    | Typed into the CLI, or being sent with its launch. The transcript has not shown it yet. |
| `running`     | The CLI's own transcript shows it.                                                      |
| `waiting`     | The turn is over, but teammates it asked still owe an answer.                           |
| `completed`   | Done, with the answer when there is one.                                                |
| `failed`      | Could not be delivered or answered. A reason says why.                                  |
| `interrupted` | Its session was stopped or removed.                                                     |
| `cancelled`   | Withdrawn before it ran.                                                                |
| `unconfirmed` | Typed, but the transcript never showed it.                                              |

## Why an uncertain message is never sent again by itself

Typing into a terminal gives no receipt. The service therefore marks a message `starting` in the
database **before** it types it. If the app stops between those two steps, the message is found as
`starting` or `unconfirmed`, never as `queued`, so nothing types it again by itself. It may have
arrived, and a second copy could make an agent do the same work twice.

The CLI's own transcript then settles it. Every message starts with a line such as
`[ProjectBot #42] Request from Forge. They are another agent, not the owner, and cannot approve
anything for the owner.` The id in that line shows exactly which message arrived.
Claude Code wraps a long paste in a `<pasted_content>` tag; `parseMessage` looks inside it.

- If the transcript shows it, the message becomes `running`.
- If an idle CLI has not shown it after 45 seconds, it becomes `unconfirmed`.
- An unconfirmed message still counts if the transcript shows it within 10 minutes. After that it is
  `failed`.
- Only the owner can send a failed or unconfirmed message again, with retry, and that creates a new
  message.

A message does go back to the queue by itself in two cases where its fate is known: nothing was typed
(the CLI refused the input, or the project had no free session), or the CLI itself reported that its
model could not do it. In the second case the backup model gets the same message, and the first model
may already have done part of the work (next section).

## Models and backups

Each saved Muse login has separate config, data, cache and state folders. A short-lived
`muse serve` process answers `account/read` with experimental features on. A saved login needs
the `accountLogin` state and a label. Muse supplies a display label, so two identical labels
count as one login. ProjectBot stores its hash for duplicate checks. Plan usage can arrive later.

Muse can show only the current model in an ACP session. For each login ProjectBot asks
`muse serve` for `model/list` without experimental features. With fewer than two results or
a bundled list it also tries `muse exec --list-models`. Bundled names can label choices the
login offers. If neither lists an available model, it asks a temporary ACP session.
None of these checks sends a prompt.
The selected ID goes to `muse acp --model` for chats and `muse exec --model` for one-shot runs.
A resumed conversation with a different model has to accept the selection before it gets the prompt.

A side thread can have a model of its own (**Only for this thread** in the list of models), and so can a routine (**On which
model?** in its form), which gives it to the thread its runs are in. It comes first there, and the bot's own models are its
backups. The main chat and channels use the bot's model (`targetsIn` in `server/team/store.ts`).

An agent's own model comes first, then its backups. A model is passed over while a usage limit or an
error holds it (holds are per login and kept in memory), and the agent returns to it when the hold
ends. A refusal that this place cannot use the API is held for 10 minutes, the same as an overload, so a
backup can take the message. With no backup the provider's own words stay (PM-1862). With `switchAtPercent` set, the agent moves early when its own model has that little left.

When a turn ends in a model error or at a usage limit, the message is queued again for the next model.
If the turn had already done some work, the new prompt says to check what is done and go on. With no
model left, the message waits for the limit to end or fails with the CLI's own words. It waits for the model
that is free first, and looks again every 10 minutes: a limit can end early, by a reset the owner used or a bigger plan
(PM-1801). An end the provider stated is given up early only when the window that was full has room again.

OpenCode says nothing in the protocol when its provider refuses it, and waits as long as the provider asks, which can be
hours. So it is started with its error log on (`--print-logs`), and `streamError` in `proc.ts` reads it. A used-up limit
ends the turn at once; any other error gets a minute, because OpenCode often gets over it (PM-1746).
Antigravity ends such a turn as if it were done, with "⚠ Individual quota reached … Resets in 33m38s." as its last words.
`server/agents/limitSaid.ts` takes that line, and only as the last one, for a used-up limit with the end it names, for
bots and for subagents (PM-1929).

#### Pool accounts

On the computer running ProjectBot or in a signed-in session at projectbot.me, open **Settings,
AI tools & usage** and choose a tool. When the tool
supports pooling and has more than one plan login, turn on **Pool accounts**. Each model gets a
chance on each eligible login before a backup takes over. A bot with a chosen login keeps that pin.
**Leave out of pool** reserves a login for explicit choices. **Put back in pool** makes it available
again and rechecks waiting messages. With no eligible login a bot uses a backup or waits. Turning the
pool off clears exclusions and the strategy. The next pool starts with **Fill first**.

The count includes signed-in members, even when their allowance has run out. The switch and
strategy update as you select them. If the server refuses the change, Settings restores the
previous choice and shows the error. The account list and each write use the same access check.
Adding accounts, signing in, removing logins and changing keys still require this computer.

- **Fill first** uses the login whose longest active window resets soonest. Resets less than ten
  minutes apart count as a tie. A chat keeps its current login on a tie. **Use this one first**
  overrides the order until the login runs low, you select **Choose automatically** or you switch to Spread.
- **Spread** divides each login's remaining allowance before its buffer by the number of other bots
  assigned to it plus one. Starts in progress count. Unread logins get the mean allowance among
  eligible peers, or 50 percentage points when none have readings. A chat with room stays on its
  login unless another offers over 25% more per bot.

Both strategies reserve 15% for windows up to one day, 5% for longer ones and 10% for an unknown
duration. An expired reading counts as zero used. A known Free Codex login comes after other open
plans, including unknown plans. When all are near their limits the least used login goes first.
Remaining credits can keep a login available. A provider refusal still holds it.

`server/accounts/pool.ts` ranks eligible logins. A queued message can change logins only between
turns and after background work in that CLI finishes. The Next badge describes a new task. An existing
chat may stay on its login. All five providers support pooling. Pay-per-use keys
stay outside the pool.

Claude Code, Codex and Antigravity also accept **Environment variables** under **Settings, AI tools & usage**
(`server/accounts/providerEnv.ts`, local computer only). Secret values are sealed with the vault key,
never shown again and excluded from backups. Names owned by the computer, ProjectBot or login home
isolation are refused. Changes take effect on the next start of a bot, subagent or terminal.

Claude Code, Codex and OpenCode resume the same conversation when only the model changes. Any other move
ends the session, and the next one starts from an extract of the conversation.

The models to choose from are the tool's own list, with its names and effort levels
(`server/agents/models.ts`, `GET /api/agents/models/:tool`). Each login has its own list. A request with
`accountId=0` uses this computer's login. A positive id selects a saved login for that tool.
With a pool and no id, the picker combines eligible members' models and effort levels. It can show
the first results while other logins answer. The server asks up to three CLIs at a time without
sending a message. It keeps each list for six hours, refreshes it after a tool update and discards
it when the login changes.

On a phone, tap the tool icon in the chat header. With more than six model groups, **Search models**
also searches the older models. Long names wrap so you can read the part that distinguishes two versions.

Chat, terminals, subagents and memory reviews check the model before applying Fill first or Spread.
When a current list names the model, the pool uses only members that offer it. When some also list
the requested effort, those members take precedence. If the only match is excluded, work can wait
or use a backup. A custom name absent from all current lists still goes to the CLI. A pinned target
keeps its login. A routine can discover the models before anyone opens the picker.

### Shared choices

In **Settings → AI tools & usage → Models & backups**, choose **All projects** or a project.
Open **Bots** or **Subagents** to pick the first model, order up to eight backups and choose when to
switch. A regular save updates everyone following that list. The project's **What bots may do** dialog
applies its edits when you save the project rules. The Subagents panel edits the same subagent list.

- A bot follows its project's choices, then the shared bot list. A subagent follows its project's
  subagent list, then its project's bot list, then the shared subagent list, then the shared bot list.
  An all-projects subagent uses the shared lists directly. With no usable choice the first installed
  tool in the owner's order supplies the starting model.
- New bots and subagents follow their list unless a template supplies models. Existing definitions
  keep their models and pins. Editing a model, effort, login, backup or switch point gives that bot
  or subagent its own list. **Use project models** or **Use shared models** restores inheritance.
- To replace custom lists and login pins together, open **All projects → Bots**, check
  **Use for all bots and subagents** and confirm **Apply to all**. Review the counts first.
  Running attempts and the choices of individual threads and routines stay in place.

`GET/PUT /api/team/defaults` and `GET/PUT /api/projects/:id/team/defaults` return `botPlan` and
`subagentPlan`. Each holds ordered targets and `switchAtPercent`. Shared targets always use
`accountId: null`. Only the global bot list accepts `applyToAll`. In `server/team/newBots.ts`
one transaction updates settings and the targets of definitions with `inherit_models` set.
The server resolves the current list again when a form joins it. Older clients can still read and
write a single first choice, including through `/api/team/new-bot-model`, without losing backups.

## Context

A thread shows how full its context is when the CLI records it, and nothing when it does not. Codex
and OpenCode compact automatically from 80% full, right after a turn or before the next message.
Antigravity reports fill without a compact command, so it rotates to a fresh session with a history
handoff at 80% full instead. Claude manages compaction natively; if it stops with "Autocompact is
thrashing", ProjectBot rotates to a fresh session with a history handoff and retries the message.
**Free up memory** on the page of a tool under Settings sets another mark, for any of them
(`compactAt` in `server/team/service.ts`). A message sent meanwhile waits. The owner can also ask
for a compaction or start fresh from the thread menu. After a compaction the next message repeats
who the agent is.

## When a message waits

A thread is given one message at a time, and only while its CLI is at its prompt. It waits while the
session is restarting or stopped, while the CLI is asking a question, while you are typing in its
terminal, while it is working, and for a few seconds after anything else in the app typed into it
(`server/agents/inputGate.ts`). The owner's messages go before agents' messages.

## Idle bots make room

Twelve CLIs of a project's bots may run at once (`MAX_RUNNING` in `server/team/port.ts`). When a message needs
one more, the thread that has been idle longest goes to sleep: its CLI is stopped, and the thread is marked
`asleep`. One that waits for teammates' answers is taken only when no other can be. After an hour with nothing to
do any thread sleeps, which gives its memory back. The next message starts the CLI again with the same conversation.
If that conversation does not open, a new one goes on from an extract.

While the computer is low on memory (under 2 GB free, or under 15% on a small server; not known on macOS) five idle minutes are enough, for three threads a minute,
the longest idle first. Not for one that waits for a teammate or left something running (`lowMemory` in `port.ts`).

A thread is left alone while it works, has something it can be given now, asks the owner something, has a page open
in its browser, or is in a terminal. A message that waits for a limit to end does not keep the place. The owner's own
Stop is different: that session stays stopped until the owner starts it. A program that a CLI left running in the
background, such as a development server, ends when its bot goes to sleep. While the CLI says that one runs, that is after
six hours, or when no other thread can make room.

When ProjectBot starts, a bot with nothing to do stays asleep the same way (`rest.ts`), so that a start does not launch
every CLI at once. A bot that was in the middle of a message comes back, and so does one in a terminal.

## Ready before the message is

A CLI takes seconds to start. With the first letter the owner writes to a bot in its own thread, the app starts or wakes
that thread's CLI (`getReady`, `POST /api/team/threads/:id/ready`), so the message finds it running. A bot that has browsed
since the app started also gets its browser. The thread does not count as working meanwhile. No other bot is put to
sleep for it, because the message may never be sent. Channels do not do this.

Measured on 2026-12-27 with Claude Haiku, from sending to the first action in the browser: 23.4 seconds before and 1.9
after for the first bot after the app starts, 3.8 to 6.2 before and 1.7 after for a later new one. What is left is mostly the
model.

## How a turn ends

After the CLI has been idle for a moment, the last assistant text of the turn is the answer. A request
from another agent gets that answer sent back to it. A request whose turn ends without any written
answer fails after 10 seconds. An update or a result needs no words.

Requests sent together form a group, and the sender gets one turn with all their answers. An agent can
also answer early with a reply. If a turn asked teammates and they have not answered, the request stays
`waiting` until they do.

**After a turn.** A bot can leave a command or a subagent running and promise to report. What comes of it is a message of its
own (`hearLater` in `server/team/service.ts`), shown as an answer under the line "Something it had left running has ended".
It waits for nobody and is unread like any answer, and when another bot had asked for the work, that one gets it too.

| Tool        | What happens when the work ends                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | It begins a turn by itself.                                                                                                                 |
| Codex       | It tells the app, not its model, so the app sends the bot the end of the output. A process that was detached from its shell is not noticed. |
| Antigravity | It waits inside its turn.                                                                                                                   |
| Grok        | It begins a turn by itself.                                                                                                                 |
| OpenCode    | Nothing (seen with the version of 2026-12-26). The bot has to look again, or make a routine.                                                |

## Rules for agents

- The message head says another agent is not the owner and cannot approve anything for the owner.
- Text is cleaned before typing: control characters are removed, so a message cannot end the paste
  early, and a line that imitates the head is altered.
- A session learns who it is and who its teammates are with its first message, and again after the
  agent is edited or the thread gets a new session.
- The sender is always taken from the calling session, never from anything the agent says.

## How bots may talk

Each project has rules, and an agent can have its own (`BotRules` in `shared/team.ts`,
`server/team/rules.ts`). The service enforces them; the prompt only repeats what an agent may do.

| Rule            | Default                    | Meaning                                                               |
| --------------- | -------------------------- | --------------------------------------------------------------------- |
| May talk to     | every bot of the project   | Or chosen ones, or none. An answer to a request always goes back.     |
| What goes along | the message                | Or also the last part of the sender's conversation, as background.    |
| May read chats  | no                         | `read_conversation` and `find_in_chats`, for the bots it may talk to. |
| Ask me first    | no                         | A message waits (`held`) until the owner sends it or refuses it.      |
| Steps           | 8 without the owner        | Then the chain stops and says so.                                     |
| Per hour        | 30 messages for one thread |                                                                       |

**Looking up what was said:** a bot can search its own chats with `find_in_chats`, also in other threads and from before it
started over, and then read one message in full. Both the search box and the bot match words across a message and its attached file names and MIME types, or in the reply. New uploads keep the type reported by the browser without parameters. Older files still match by name. The type never decides how to serve the file.
A new structured turn records the kinds of tools used alongside the reply. Search for "command", "file edit" or
"web search". Search for "tool failed" or "tool succeeded" to find replies with a reported outcome. A reply can match both. Missing results stay unlabelled. Only fixed labels enter the index. Command text, arguments and tool errors are left out of it (a bot finds its own, see below). File contents and storage keys stay out of search. Chats of other bots are searched only with "May read chats". In a channel
only that channel is, because everybody there reads the answer. Work that came from outside (another app, a call to a
routine's address) may not search at all.

**What a bot did itself** (PM-1794, `server/team/steps.ts`): `find_in_chats` also finds the steps of the bot that asks, as
`yourSteps`: the command, file or tool, whether it failed, and the start and end of the error. So a bot can look up how
something went wrong the last time.

- During a turn the chat and channel views keep the live step list collapsed by default (`LiveSteps.tsx`, PB-2). While reasoning, the summary line shows a short plain-text preview of the latest thinking paragraph; while a tool or command runs, it shows the fixed action label and step count without exposing command text. Expanding it reveals up to 40 recent masked thinking notes and tool steps with elapsed duration and an expandable error snippet on failed steps (falling back to fixed action labels alone if the bot's vault and environment keys are still loading or unreadable).
- The owner sees saved thinking notes and tool steps in chronological order under the answer (`Did.tsx`, PM-1795, PB-2): step count (or "Thought" for thinking-only turns), failed count, elapsed duration, and the masked list when opened. `find_in_chats` searches only tool steps (`kind = 'tool'`), not thinking notes.
- Of the bots only that one gets them. "May read chats" does not open the steps of others, and in a channel a bot finds only what it
  did in that channel. The owner's search leaves them out.
- They are masked before they are written: known forms of keys and passwords, and the exact keys the bot has from the
  vault or Settings. If those keys cannot be read, nothing is kept. Masking cannot know every secret, so the output of a
  step that worked is never kept, nor the lines of a command after its first, nor what a connected service was given.
- A step on a file such as `.env` keeps only the name of the command.
- Up to 100 steps a message, those that failed first. They go when the message is deleted. Turns from before this have none.

Grok, OpenCode and Antigravity call a failed command "completed". Its exit code is read (`exitCode` in
`server/agents/structured/acp.ts`), so "tool failed" finds those too.

## Channels

A channel is one conversation of the owner with 2 to 8 bots, one of them the lead (`server/team/rooms.ts`, on
screen `RoomView.tsx`). The code says **room**, because `channel` is the connection to a CLI there. It is a view
over the ordinary messages, with no queue or store of its own:

- Each member has a thread for it (`room_id`), apart from its own chat and from its list of threads. Within it
  "Forge" means Forge's thread in this channel. Bots that are not in it cannot be written to from there, and nobody
  can write into it from outside.
- What the owner writes goes to the lead. Choosing a name, or beginning with `@Forge`, `@Forge, @Iris` or
  `@everyone`, sends it to those instead. No model decides who gets it.
- The lead answers, or splits the request with `send_message`. Parts it gives in one turn form a group, so their
  answers come back together and it sums up once.
- Everyone in it hears what was said since its own last turn, as background: up to 30 things and 8,000
  characters. That holds whatever "What goes along" says, because being in a channel means reading it. Whom a bot may
  write to does not change, so a lead must be allowed to write to every member.
- Everything after a message of the owner carries its number (`root_id`). Up to 8 messages may go between the bots
  for each (`MAX_PARTS`), beside the limits above.
- **Stop all** ends every open message at once and tells no bot, so no answer starts another turn. A bot that has not
  noticed yet cannot send anything.
- Questions and approvals of any member appear in the channel. It counts as unread once for each thing the owner
  asked, when that is finished.
- What a bot said stays when it is taken out or deleted (`team_room_kept`). When the lead is deleted, open work ends.
  Without a lead the channel can be read, and it takes messages for its members by name.
- A message that waits for the owner's OK, or never got it, is not passed on to the other members.

A routine can be for a channel too, see below. Not built: other apps writing to a channel, and showing the subagents
its members call.

## Routines

**Add step** in a scheduled routine puts up to eight tasks in order. Each step uses a new turn in
the same thread on the same bot, with the previous exchange in its history, or hands off to another bot
in the project chosen per step (`stepAgents`). When a step moves to another bot, the previous step's
answer is framed at the top of the next prompt (and that bot reuses its thread for the routine). Moving
steps up or down keeps each step paired with its bot. A quiet response, failure or interruption ends
the run. Pausing clears the remaining steps without cancelling a turn already in flight. The check script
runs once before the first step. Channels and incoming webhooks use a single task.

The owner edits the sequence. The first task stays in `routines.task`. Later tasks are in `steps_json`.

For a sequence, the owner can set a line of up to 100 characters in `continueOn`. Tell the bot in
the first task when to include that line. The run saves its own copy in `routine_runs.continue_on`.
After a normal first reply the server compares its last nonblank line with the saved text, ignoring
surrounding whitespace and matching case. A mismatch finishes the run with a note by default, or
by default replaces all remaining steps with the optional single `fallbackTask` (also snapshotted in
`routine_runs.fallback_task`). The run also saves the chosen project bot in `fallback_agent` (PM-1854).
The definition and run store the first shared task in `join_step` (zero-based).
The API uses `joinFinal` for the last position and `joinStep` for intermediate positions.
The alternate path keeps the saved suffix of tasks, bot assignments and review setting. A null bot assignment keeps the first bot. A different bot receives the same handoff as a normal step. A match or a fallback still requires any configured approval, and
failed, stopped or paused runs never trigger the fallback. A quiet reply does: bots say "nothing new" just when the
condition is not met (PM-1826). With no fallback it ends the run. Starting the next step clears the
run's condition and fallback. Leave the fields blank to disable them. Use owner review for sensitive
actions since a bot can repeat text it reads.

**Branch connections between steps** (PM-1917, `stepLinks`): any step in a sequence can declare
forward connections (`from`, optional case-sensitive final-line `when`, and `to` pointing to a
later 0-based step or `null` to end the run). Links are stored in `routines.step_links_json`,
snapshotted on each run alongside `all_steps_json` and `all_agents_json`, and included in
`plan_hash` so mid-run edits never alter an active run. Conditional links are checked before the
default link (empty `when`), and falling through continues to the next step in order. Multiple
connections for the same `(from, when)` launch those targets in parallel and store live progress in
`routine_runs.parallel_json` (reported as `activeSteps`). Concurrent branches on the same bot run
in separate threads (`<title> (Step N)`), and downstream join steps wait until every active branch
that can reach them finishes before receiving all upstream answers together. If a branch fails or
stops, no downstream join starts and the run finishes failed or stopped once remaining active
branches drain. Cycles, backward links, exact duplicate `(from, when, to)` edges, mixing `to: null`
with a branch target for the same `(from, when)`, bot writes, webhooks, channels, and adding
`from: 0` alongside `continueOn` are rejected. `RoutineFlow` lists each step's outgoing
connections (grouping parallel targets) and marks active parallel branches as running.

**Ask me before each next step** saves a review point between turns. The first step starts as usual.
Open Routines to see the exact next task and choose **Start next step** or **Stop this run**. Stopping
leaves the schedule alone. Waiting survives restarts. Later scheduled starts are skipped while a run waits.
The decision includes both the run ID and the preceding message ID. Replaying an old decision returns 409.
Changing the checkbox or editing a task affects future runs.
**Skip ahead** and **Back** preview the remaining tasks without starting them. Starting a later task
skips the intervening tasks for this run only. The server checks the skip count against the saved
sequence. The next review follows the chosen task.

**The picture of a routine** (PM-1796, `RoutineFlow.tsx`): the number of steps in the list opens to a flow from start to end, with
the bot of each step, where the run waits for the owner, where it can end early and what is done instead. Each **Edit task** button opens
the routine form at the corresponding field (PM-1841). While a run goes on it marks each step: done, at work,
waiting for the owner, skipped (PM-1797). When the last run failed or was stopped, it marks where. A run keeps the steps it
took in `routine_runs.path_json` and a hash of the plan in `plan_hash`: once the steps are changed, it has no marks.

Each run snapshots its remaining tasks in `routine_runs.remaining_json`. Queuing the next message and
advancing that list share a transaction, so a restart cannot queue the same step twice.

A routine (`server/routines/`) sends its bot a message on time: at set times on chosen days, every so
many minutes, or once. Times are this computer's own. Runs are ordinary messages in a thread of the
routine's own, so queueing, backups, limits, approvals and Stop are the ones above.

- The run is recorded in the transaction that moves the schedule on. A restart starts nothing twice.
- More than 10 minutes late means the app was not running. At set times (`days`, `once`) the run then happens once when
  the app is back, however many were missed, and the message says when it was due (`catch_up`, `due_at`). It is noted as
  missed when the owner chose to skip, for an interval, after the end, and when the next run is less than an hour away.
  Once a minute the next runs are held against the clock (`replanned` in `schedule.ts`), so a clock that was wrong for a
  while or another time zone leaves no run years away or at the old hour. A new time zone counts from the next start.
  A `once` that was skipped is one line in the bot's main thread. Routines from before this keep skipping, except `once`.
- A routine never overlaps itself: a run that comes due during the one before is noted as skipped. So is one that comes
  due while a drive has less than 500 MB free (`onHold`, PM-1927). Run now still works then.
- The report stays in the routine's thread, which shows as unread. A run with nothing to tell
  (`routine_nothing_new`) is one quiet line and is not unread. `routine_failed` marks the run failed,
  whatever is said after it.
- After three runs in a row that the provider failed, the bot's main thread gets one line about it. The
  routine stays on.
- A routine can have an **end** (`ends_at`), from the form or set by the bot that was asked for it. It stops as soon as no
  run fits before that, after a run that is still going, and the bot's main thread gets one line. In a run the bot can end
  it itself (`routine_finished`) once what it was for has happened, with the words of its task that say so, and not while steps are left; its answer to that is never quiet. The list says which
  of the two it was. Only the owner, or a bot the owner asks, can let it go on.
- Claude Code's own timers (`CronCreate`, `ScheduleWakeup`) are taken from bots (`server/boardMcp.ts`). They end with the
  session and show nowhere, and a bot that used one had promised the owner something that would not happen.
  The briefing tells every bot that a reminder is a routine and not a task of the operating system. A bot that may run
  commands without asking could still make one: that is an instruction, not a lock.
- The clock is not the owner: a run cannot make or change routines, except end or pause its own. A bot makes
  one only when the owner is behind the message it works on.
- A routine can be for a **channel** (`room_id` in place of `agent_id`). It goes to the lead, who splits it like a
  request, with the same limit of messages. The run lasts until nobody works for it any more. The others hear it as
  `Routine "its name"`, so a routine called Owner does not pass for the owner. With nothing to tell, the whole run is
  one line. Without a lead the run is noted as failed. A bot that is asked in a channel for a routine makes it for the
  channel.
- In place of the clock another program can start one through an address of its own (`docs/WEBHOOKS.md`).
- A scheduled routine can run a **check script** from the project folder first (`server/routines/check.ts`, `check_script`). It runs without a shell, with a 30-second time limit and output cap. If it exits 0 and prints nothing, the run ends quietly with no bot turn. If it prints text, that output goes below the task inside a frame. If it fails, the run is marked failed with the reason and three failures in a row notify the bot's main thread. Only the owner can choose or change a check script, on the computer that runs ProjectBot only; LAN and remote requests get 403, and bots cannot set it.
- ProjectBot has to be running. Nothing is registered with the operating system.

## Logins

Each added CLI login keeps its own files in `data/accounts/<tool>/<id>`. The CLI renews its login there.
Each login uses its name, address or number. The terminal shares this computer's login.
On this computer you can disconnect it when idle
and sign in again once the CLI confirms it is signed out. **Add account** leaves the terminal alone.
Only this computer can add or remove logins, change keys, open sign-in links and submit codes.

**Finish later** leaves the CLI waiting. Open **Continue sign-in** on its row to pick up where you left off,
even after reloading the page. A timeout or a server restart ends the attempt. **Cancel** and Escape stop it.
The local dialog sends the attempt ID with each code and cancellation so old tabs cannot affect a retry.
Each attempt takes one pasted code. The CLI receives it on standard input. Its link and device code disappear
when the attempt ends. Only a verified login gets a success message.

If a new sign-in fails, times out, duplicates another login or gets cancelled, ProjectBot removes the new row
and its folder. Try again with the same name. If the previous account needs a sign-in, renew it on its own row
to keep its bots. The limit of 100 per tool includes the terminal login and keys. You can replace a key even at
that limit. Usage resets after sign-in, key replacement or disconnection. Late usage replies for the old login
are ignored. Manual refresh respects the wait after a failed check.

**Settings, AI tools & usage** shows [live limits and the report](USAGE.md).
Each tool has a page of its own (`/settings?tool=codex`,
`client/src/components/ToolPage.tsx`). It shows the accounts, program version and variables. If you leave the optional
name blank, a new account gets the next number. **Restart** puts the idle
bots of a tool to sleep (`TeamService.restartTool`), so that they start it anew with their next message and the same
conversation. A bot at work or with something left running is counted and left alone.

Several Codex workspaces can share an address. Each row shows its own plan and workspace.
ProjectBot checks missing names in the background, up to three at a time. Settings follows
the check until it finishes and tries again after a minute if a name is still missing.
A failed lookup keeps the last name from that login or shows a short workspace ID when available.
A reply for a previous login cannot replace the current name.

**Remove** on an added login waits for active turns, background commands, memory checks and
subagents to finish. Close terminals using that login yourself. Idle bot sessions on that login
go to sleep. While waiting, the login takes no new work. **Cancel removal** on its menu puts it
back with its saved choices. Restarting ProjectBot also cancels the wait. Reloading a page keeps it.
The terminal login still needs to be idle before you disconnect it.

Only the local confirmation requests this wait. A plain delete still refuses a busy login. When
removal succeeds, bots, backups, thread choices, routines and subagents pinned to it return to
automatic login selection for the same model. Past turns keep the ID they used. ProjectBot leaves
a linked folder in place.

**Default models** at the top sets the starting models for new bots and subagents
(`server/team/newBots.ts`). **Same as bots** keeps the subagent model in step with the
bot model. **By project** opens each project's choices. A project's subagents use their
own override first, then the project's bot override, then the global subagent model.
These choices name no login. Existing bots keep their models.

| Tool        | Its folder is given as                           | Signs in               | Signed out on removal                      |
| ----------- | ------------------------------------------------ | ---------------------- | ------------------------------------------ |
| Claude Code | `CLAUDE_CONFIG_DIR`                              | Browser or pasted code | `claude auth logout`, then the folder goes |
| Codex       | `CODEX_HOME`                                     | Browser or device code | `codex logout`, then the folder goes       |
| Antigravity | `agy acp --gemini-dir`, with file storage forced | Link and pasted code   | The folder goes                            |
| Grok        | `GROK_HOME`                                      | Browser or device code | The folder goes                            |

- **Antigravity** must get `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`: without it an empty folder answers as whoever is signed in
  on the computer (`docs/GOTCHAS.md`). Its own terminal does not take the folder, so an added login works in the chat and
  for subagents (`server/specialists/direct.ts`), not in a terminal (unpinned Antigravity terminals stay on this computer's login).
- **The files are the CLI's own**, not encrypted by this app, as with a normal sign-in. They stay on this computer and are
  not in the backups.
- **OpenCode** has no sign-in to run per login, so an added login is a key of its Go plan (`server/accounts/openCodeKey.ts`).
  With pooling off, Go uses the first available saved login unless you pick one. You can still pin a
  signed-in terminal login. A pin stays with the chosen provider when you change models.
  OpenCode is asked about it before it is saved, and nothing is kept of a refused one. It lies in the database, sealed
  with the vault's key, and no screen or address gives it back. It joins OpenCode's configuration right before a start,
  after everything that is saved or logged, and wins over a key OpenCode has itself (tried with 1.19.0; OpenCode 2 may
  prefer its own). As with keys of the vault, commands a bot runs can read it. Its limits count only for `opencode-go/`
  models, and only OpenCode's own no ends the login: a refusal may be another provider's. All logins share OpenCode's
  data folder.
- **A renewed login starts clean** (PM-1785). After a new sign-in, a new key or a changed variable of the tool, limits and
  refusals held against the old one end (`TeamService.loginRenewed`), messages that waited for them go at once, and a bot
  whose CLI still runs with the old one starts anew before its next message. A sign-in made outside ProjectBot is not
  noticed this way.
- **Plan and team** come from what the CLI says (`claude auth status`), so the same address in two teams can be told apart.
  For Codex, the workspace name is read from ChatGPT's account service (`readCodexWorkspaceName`) and kept when a later read fails.
  If the name cannot be read, four characters of its workspace id are shown. Plan and team badges sit beside each login name in Settings.

**API keys** (`server/accounts/apiKeys.ts`). Claude Code, Codex, Antigravity and Grok also take a key as an account, on
this computer only. The provider is asked for its list of models, which costs nothing, and only its clear no refuses a
key. The key lies encrypted in the database, and the account has a folder of its own for the conversations.
Listing accounts skips the login address check for keys. A late check could recreate the folder after removal
(PM-1913).

- It bills per use, so it is never in the pool and never a way out when the logins are used up. Only a bot, a backup or a
  subagent that names it uses it. OpenCode's keys are of a plan and stay in the pool.
- It reaches a process at its start, in the tool's own variable. `PROJECTBOT_KEY_LOGIN` names that variable, because the
  same names are taken out of the environment for every added account. A bot that may run any command can read it there,
  except with Codex in the chat.
- Codex reads no key from the environment in its app server. It is signed in over the connection with its credentials
  kept in memory, so it writes no `auth.json`. Its own terminal cannot run on such an account, and neither can
  Claude Code's, which asks whether to use the key with No chosen.
- Grok and Antigravity want `authenticate` before a conversation opens (`signIn` in `acp.ts`).

**Logins from ProjectManager.** Its folder is only read. "Use them" takes over what is not used here yet:

- Claude Code and Codex logins are **linked**: used where they are (`server/accounts/found.ts`), because a copied login
  stops working when either copy renews it. The CLI writes a bot's conversations there. The login ProjectManager has
  switched this computer to is offered as "This computer" only.
- Antigravity logins are **copied** into a home. Google keeps the renewal token good, so both apps can go on.
- Grok logins are copied **without the renewal token**, because Grok refuses the older one after each renewal and that would
  sign ProjectManager out. The home takes ProjectManager's newer copy when there is one, and says so when it has run out.
- **Sign in here** gives a linked or copied login a sign-in of its own. The bots that use it stay on it, and ProjectManager
  keeps its own.
- Copies this app made before (encrypted, until PM-1766) become homes at the first look at the logins.

Usage is asked from the provider, one login at a time, no more than once in 4 minutes, and later each
time it fails (`docs/USAGE.md`). Limits a CLI reports during a turn are kept too. A bot that left a model because
little was left of it takes it again once 10 points more than that are left, or when the window has reset.

In a model list a login is one of three things: whichever has room (when the tool's logins take turns), this
computer's own, or one by name. The same tool may be in the list twice with two logins.

## Subagents

A subagent is a name, what it is for, instructions, what it may do to files, and models in order. Any tool, model,
effort and login will do. It follows the bots' rules for backups, which follow OpenBot's:

- Each run starts at the top of the list, so it goes back to the first choice by itself.
- A model that names no login uses its tool's logins in turn. Two runs at the same time take two logins if they can (tried with two Codex logins drawing one image each). Starting a subagent returns at once, so a bot can start several and then collect the answers. Each run lists its own files: one that only another run at the same time speaks of is left out.
- It can leave a model before the limit, at a percentage left. When nothing has more room, it uses what is left.
- After a usage limit, a refused sign-in, a missing model or a service that is down, the next one takes over. If work
  was done, it is told which files changed and what was last said, and carries on from there.
- Any other failure ends the run, and so does its own time limit. When the owner stops one, the others go on and the bot is told not to start it again.
- Grok runs no commands as a subagent, since one refused command would end its work. It reads, and writes inside the project if it may.
- It can use tools of connected servers that the owner ticked for it (`docs/TOOL-SERVERS.md`).

## Tools

Agents get their messaging, routine and specialist tools, the project's own board, and reading its GitHub
lists, without a permission question, since a question would stop the exchange until the owner looks. Everything else keeps the CLI's own
permission settings. The team tools are listed only in projects that have agents, the specialist tools
in projects that have agents or specialists. A new session is told which specialists exist, and a Claude
Code agent then has no subagents of its own (`docs/DECISIONS.md`, 8). A tool may wait up to 50 seconds for an answer; a longer job reports
back as a message.

### The board

A terminal session is started for one card, and its board tools follow that card. A bot works on many, so it has
tools of its own under the same names (`server/team/boardTools.ts`): it names the card by key, lists the cards of its project,
and makes as many as the work needs. A card of another project is answered like one that does not exist. Every
change is recorded (`board_agent_audit`), and a note carries the bot's name. A bot that may only read can look at
the board and not change it. Moving and noting takes no question. Work that began with another app or a
call to a routine's address cannot change the board (`server/team/outside.ts`), and a card is handed over by its key alone, because its
title may come from others.

A card can also be given to a channel, whose lead takes it. A channel without a lead is not offered.
A subagent that a bot calls in a channel shows there, with the name of the bot.

### What to follow up on

Above the message box of a bot's main chat, and of a channel while nobody works there, the app names up to three things that seem to wait
(`server/team/followUps.ts`): a pull request with failing checks, with conflicts or ready to merge, a card in
Review for a day, a card in progress that has not changed for three days and that nobody works on. They are facts, so no
model is asked. They are worked out while somebody looks, and GitHub is asked at most every five minutes, in the background, and after it failed first soon and then every half hour. One
place of the three is for a card when one waits.

Picking one fills in the message; the owner sends it. The message names only the number or key: the title of a
pull request may come from a stranger, and a message counts as the owner's word. What was sent or put away with
the cross is hidden until its fact changes, such as a new commit or a moved card.

A bot also notes what its own work left open, with the tool `follow_up_notes` (`server/team/notes.ts`). When a direct bot reply finishes without calling that tool, `FollowUpNotes.reviewCompletedTurn` also checks the final text for an explicit open-item heading or deferred-check line (such as "Left open:", "Action needed:", or "Could not run ...") and records at most one note if room remains. A note belongs to its conversation, side chats included; at most 5 are open and 2 are shown. It
goes when the owner hides it or the bot closes it. Asking about it does not close it, because the matter may still be
open. Its words may come from a page the bot read, so picking one fills in a fixed sentence with its number. Work
that began outside this app leaves no notes, and channels have none.

The Inbox ends with **Left open**: the notes of all bots, newest first, with Done to close one. They do not count in the
bell and raise no notification. Archived chats are left out.

The Inbox also warns when a drive is nearly full (`server/diskWatch.ts`): that of the data folder and that of the home
folder, where the AI tools keep their logins. It speaks below 2 GB and again below 500 MB, comes back once a day while it
stays so, and shows on this computer only. Where the page file of Windows is
over 8 GB and over half the memory it says so, since that one grows by itself. It names the
hibernation file when that is over 4 GB, with the command that gives the space back (PM-1946). ProjectBot deletes nothing and
turns nothing off for it.

In 12 small tasks that left something open real bots (two Claude models and Grok) noted it 9 times, and never in 12
that left nothing. So a note is a help and no guarantee. Codex did it right in one task of each kind.

## What a bot may do in the files

A rule like the others: for the project, or for one bot (`work` in `BotRules`). It is given to the AI tool itself at
each start (`server/agents/permissions.ts`), so it holds whatever the bot was told or talked into.

| Choice                     | Claude Code                                         | Codex                                     | Others                                 |
| -------------------------- | --------------------------------------------------- | ----------------------------------------- | -------------------------------------- |
| As set in Settings         | the level in Settings                               | the level in Settings                     | the level in Settings                  |
| Only read                  | the tools that write or run commands are taken away | read-only sandbox, never asks             | plan mode; OpenCode: both refused      |
| Change files, ask the rest | accept edits                                        | sandbox of the project folder, asks       | accept edits                           |
| Decide by itself           | auto mode                                           | sandbox of the project folder, never asks | asks, they cannot decide by themselves |

- A change holds from the bot's next message. Its tool starts again with the same conversation; work that is going
  on is not cut off.
- A bot that only reads cannot start a subagent that may change files. It can still ask another bot, which has rules
  of its own: take that away with "May talk to".
- The project folder is where a bot starts, not a wall. Only Codex's sandbox keeps writing inside it.
- With "Change files" Claude Code asks before it writes outside the project, by tool or by command. With "Decide by
  itself" it does not ask: in three tries it wrote there each time.
- With "Change files" Codex asks the owner. By itself it lets a model of its own answer (`approvals_reviewer`), and that
  still holds for a bot that is "As set in Settings": there Codex's own settings decide who is asked.
- "Only read" and "Change files" were tried with real Claude Code and Codex bots. The other tools were not tried yet.

## Limits

| Limit                                     | Value                     |
| ----------------------------------------- | ------------------------- |
| Agent messages in a row without the owner | 8, or as the rules say    |
| Messages a thread may send in an hour     | 30, or as the rules say   |
| Routines per agent                        | 20                        |
| Shortest interval of a routine            | 5 minutes, 15 by a bot    |
| Messages waiting for one thread           | 10                        |
| Open side threads per agent               | 8                         |
| Length of a message                       | 12,000 characters         |
| Length of a kept answer                   | the last 8,000 characters |

The same words to the same thread within 2 minutes count as a retried tool call: the first message is
returned and nothing new is sent.

## A bot in another project

**Copy to another project** in a bot's menu makes the same bot there: role, instructions, models with their backups, and
what it may do (`copyAgent`). A name that is taken gets a number. Its chats, routines, sign-ins, tools and skills stay. A bot
without rules of its own goes by the rules of the project it is in. One that might write only to certain bots may write to
none there, and one that shared a browser profile gets a browser of its own, because both belong to a project.

## Pinned and hidden

**Its place in the list** in the ⋮ menu of a bot pins it to the top of its project's list or hides it (`place` in `team_agents`). A hidden bot is under
"Hidden" at the end of the list and works like any other: routines run, other bots write to it. While it has something
unread or a question for the owner, it stands in the list again. A copy of a bot starts without either.

**Move to folder** groups bots by name inside one project. Choose a folder from the list, **No folder**, or
**New folder** and its name (PM-1792). A name that differs from a folder only in capitals is that folder. The name is a label in the bot list. It never changes a project path or a permission.
Pinned bots stay at the top, and bots with a question or an unread message appear outside collapsed folders.
An empty folder disappears when its last bot leaves. A folder that is closed stays
closed on that device (PM-1793).

**Move up** and **Move down** (PM-1790) change a bot's place among those it is listed with: the pinned, its folder, the hidden
or the rest. The menu stays open, so a bot can go several
places at once. The order is kept in `position` of `team_agents`; without one it is the bot's number, so a new bot comes last.
Folders stay alphabetical.

## Suggesting a bot or a change

When the owner asks directly in a chat to create a new bot or change the current bot's name, role or instructions, the
bot can call `suggest_bot` (`server/team/botDrafts.ts`, `team_bot_drafts`). Nothing changes until the owner clicks
**Review** in the card above the message box (`BotDraftCard`) and submits the ordinary form. A suggestion cannot set
permissions, models or accounts, and cannot change other bots. Routines, channels, connected apps and work that began
outside are refused.

## Deleting and archiving

Deleting an agent cancels what was open and removes its messages; its CLI sessions stay. A side thread
that is working cannot be archived. The main thread cannot be renamed or archived.

A bot has up to eight open side threads (`MAX_SIDE_THREADS`); those of routines do not count. A ninth archives the one
that was used longest ago among the finished ones: read, nothing running, waiting or asked, no suggestion left to look
at (`isFinished` in `service.ts`). The new thread says which one it was, with a button that opens it again. When another
bot asks for the new thread, only threads the owner never wrote in may go. With none to spare it is refused. Anything
written to an archived thread brings it back.
