<div align="center">

<img src="client/public/favicon.svg" width="88" alt="ProjectBot logo">

# ProjectBot

A local-first workspace for your projects and the AI agents that work on them.

</div>

ProjectBot is a web app that runs on your computer. Every project gets a team of bots you talk to in a
chat. They use the AI tools you already have (Claude Code, Codex, Grok, Antigravity, OpenCode), ask each
other for help, and work in your project folder. Around them are a board, statistics, files and GitHub.
It is built from [ProjectManager](https://github.com/meap158/ProjectManager) and is early software.

![A bot looks something up in its own browser, beside the chat](docs/screenshots/bots.png)

![Under its answer: the files a bot changed](docs/screenshots/changes.png)

![Choosing a bot's model](docs/screenshots/models.png)

![The Marketplace, with the services people use most first](docs/screenshots/marketplace.png)

## What bots can do

- **Choose a face.** In New bot or Edit bot, open [Appearance](docs/screenshots/bot-appearance.png).
  Pick one of twelve workshop portraits or upload a picture. An accent colour marks the portrait,
  your messages and the send button.
- **Work as a team.** Tell one what you want. It asks the others and comes back with the answer. You decide
  who may talk to whom, and whether you see a message first ([docs/TEAM.md](docs/TEAM.md)).
- **Meet in a channel.** Put several bots in one conversation. The lead splits what you ask, the others do their
  part, and you get one summary. Write to one of them by choosing their name.
- **Keep jobs apart.** Each bot has a main chat and as many threads as you like, shown as tabs.
  On a phone, tap the bot's name to switch threads. Follow its [task list](docs/screenshots/chat-tasks-phone.png)
  and tap the activity above the message box for [recent steps and errors](docs/screenshots/chat-activity-phone.png).
  Pin a message or answer, then open [Pinned messages](docs/screenshots/pinned-messages-phone.png)
  in the bot's menu to return to it from any thread.
- **Reply to a message.** In a bot chat, hover over a message or tap **More** on your phone.
  [React or quote it](docs/screenshots/chat-actions.png), copy it or mark an answer unread.
  Choose **Read aloud** if your browser has a local voice.
- **Add to a request.** Send a follow-up while the bot works. [Earlier replies stay in order](docs/screenshots/chat-order.png)
  as the bot takes in new details, even after a long run of updates or a reload. A provider that needs to finish first
  gets the [waiting messages together](docs/TEAM.md#adding-to-a-request-while-the-bot-works).
  Use Cancel beside a message to take it back while it waits.
- **Retry a conversation turn.** If a bot stops after taking several messages together,
  [one Retry button](docs/screenshots/chat-retry.png) queues them in order. A provider
  cancellation before any work gets one automatic retry. The [red Stop button](docs/screenshots/chat-follow-ups.png)
  in the message box stops the turn and keeps your draft. [Voice, Stop and Send](docs/screenshots/stop-send.png)
  have separate tap targets.
- **Keep the list tidy.** Pin a bot, move it, hide it or put it in a folder, from its menu.
  **Edit bot** opens on the right so you can still read the chat while you change settings.
  On Bots, Ctrl+↑ and Ctrl+↓ move through the [list of bots](docs/screenshots/bot-list.png) across projects.
  In the [project drawer](docs/screenshots/project-dots.png), a gray dot means no tasks are in
  progress or review. A green dot means at least one is.
- **On your phone**, [open a recent chat](docs/screenshots/bots-phone.png) or tap Search at the right of the bot filters.
  Type `@` and pick a bot to start a new thread.
  Tap the rings beside **Bots** for [Plan limits](docs/screenshots/plan-limits-phone.png), including each workspace's remaining allowance and reset time.
- **Use any model.** Choose the tool, model, effort and login in the [chat header](docs/screenshots/chat-model.png). At a usage
  limit the next login or backup model takes over. The [model picker](docs/screenshots/chat-backup.png)
  opens on the active backup. Open **Backups and more** to see the saved order.
  A [green dot beside a login](docs/screenshots/account-plan.png)
  means it has plan allowance left in every window. Open **Account** to see the limits beside each name.
  One thread or routine can have a model of its own.
  On a phone, tap the tool icon to [search the model list](docs/screenshots/model-search-phone.png).
  [Older models](docs/screenshots/older-models.png) folds longer lists. Search includes those models too.
  [Muse choices](docs/screenshots/muse-choices.png) come from the catalog for that login.
  Select a saved Muse login to see its models. The pool combines the lists for its available logins.
- **Share a model and backups.** In **Settings → AI tools & usage → Models & backups**, open **Bots**
  under **All projects**. [Choose the order](docs/screenshots/shared-models.png) and when to switch.
  Save keeps custom choices. To replace them, select **Use for all bots and subagents** and confirm
  **Apply to all**. Choose a project in the same panel to give it a different list.
- **Remember.** Tell a bot something that lasts, and it knows it in every thread. You see and change what it keeps,
  and can tell it to every bot in the project ([docs/MEMORY.md](docs/MEMORY.md)).
- **Use the web.** Watch a bot browse, click or type to pause it, or **Take over** to sign in.
  Check the profile beside the tabs to see who shares the sign-in. The arrow beside **New tab**
  opens the [tab list](docs/screenshots/browser-tabs.png). As in Preview, you can pin a tab,
  drag it or press Alt+Left or Alt+Right to move it. A bot browser holds up to five tabs.
  You can reopen a closed page until you give the browser back. [The bot browser](docs/BROWSER.md)
  keeps its sign-ins separate from Preview and cannot reach apps on your computer or home network.
- **Screen Use: tell a bot what to do from any app on Windows.** Press the robot in its chat, or a shortcut, and
  speak. The bot uses your apps and answers on the screen. Opening an app, scrolling and other plain requests happen
  at once, without a bot. A bot that knows the controls can open an app and use them in one call.
  Speech is recognised on your computer. Requests that need a model go to the bot with the text of the window
  in front, or straight to your chosen provider with [Fast control](docs/REALTIME.md) on.
  Press Stop in the chat or Esc twice to stop it, even while it waits for the model. If an action goes
  unconfirmed, check the screen before trying again. [Screen Use](docs/DESKTOP.md) is off until you turn
  it on for a project or a bot. Then it can use anything on the screen. In development, the
  [timing report](docs/screenshots/screen-use-times.png) shows how long each route takes.
- **Sign in for you.** Save a sign-in for a website and a bot can use it without seeing the password. It asks
  you each time unless you turn that off. The vault also keeps keys for the bots you choose
  ([docs/VAULT.md](docs/VAULT.md)).
- **Connect tools.** Pick a service such as Notion or Linear by name, or give the address of any other MCP server.
  You choose which bots get it, and which of its tools their subagents may use
  ([docs/TOOL-SERVERS.md](docs/TOOL-SERVERS.md)).
  Manage tools and vault entries on the computer running ProjectBot. On a phone,
  [the project menu shows where to go](docs/screenshots/remote-tools-phone.png).
- **Skills.** Write down once how you want a release, a review or an answer done, and every bot follows it
  ([docs/SKILLS.md](docs/SKILLS.md)).
- **Marketplace.** Add ready-made bots, skills and subagents, or connect a service, and change them as you like.
  The services people use most come first
  ([docs/MARKETPLACE.md](docs/MARKETPLACE.md)).
  Gmail, Calendar, Drive and the other Google apps need no setup: you sign in, and that is all
  ([docs/OWN-APP.md](docs/OWN-APP.md)).
- **Usage.** Compare each login’s limits with the turns and tokens your bots used ([docs/USAGE.md](docs/USAGE.md)).
- **Go back.** Your bots, chats and boards are backed up once a day, to another disk if you like, and one click puts a
  backup back ([docs/BACKUPS.md](docs/BACKUPS.md)).
- **Let another AI app ask your bots.** Claude Desktop or Cursor on the same computer can write to the bots you
  choose and read their answers ([docs/OTHER-APPS.md](docs/OTHER-APPS.md)).
- **Give a bot a picture or a file.** Paste, drop or pick up to six with a message, in a chat or a channel.
- **Dictate a message.** Where your browser supports speech recognition over localhost or HTTPS, a microphone button fills the chat or browser message box without sending it automatically. Voice input only (no voice output).
- **Fast control (opt-in).** Under **Settings → AI tools & usage → Fast control**, add your own Gemini or OpenAI API key to let eligible bots run short multi-step browser or Windows app loops (`browser_drive` / `desktop_drive`, text and JSON actions only, no voice output, [docs/REALTIME.md](docs/REALTIME.md)).
- **See what a bot made.** Files it names open with a click, and its pictures show under the answer.
- **Try another direction.** Any answer can open a new thread that goes on from there. The first one stays as it is.
- **Change what you said.** The pencil next to your message opens a new thread from that point, with your text and files back in the box. The bin deletes it with its answer, and the bot goes on without it. In a channel it takes what the bots said to each other for it too.
- **See what a bot changed.** Under its answer: the files, and in each one the lines added and removed.
- **See what waits for you.** The bell shows what bots ask and answered, on every page, and you can allow or refuse right there. Turn on notifications to hear of it in another tab.
- **Find what was said.** Search messages, tool categories and outcomes (try `tool failed` or `tool succeeded`), attached file names and MIME types across chats and channels. Pick a result to open the message.
- **Look after the board.** Give a bot a card, and it reads it, notes what it did and moves it.
- **Pick up what waits.** Old cards and pull requests in trouble show above the message box. One click writes the message.
- **Start by the clock.** Make a routine for a bot or a channel from the menu, or just ask for one. It can end on a date, or when what it waited for has happened. If the computer was off at that time, it runs when ProjectBot is back.
- **Run steps in order.** A routine can have several steps, each after the one before it succeeded, with your yes in
  between if you like. Open the step count and choose **Edit task** to jump to a task in the [routine editor](docs/ROUTINES.md). Change the condition, alternate task and its bot directly in the diagram. The alternate path can resume at any later step. Open the diagram after a run to see which steps ran.
- **Hand out single jobs** to subagents on any tool, model and login. A backup carries on where the first one
  had to stop.

Open the live step in a bot conversation to see recent actions while the bot works.

![Example bot conversation with simulated progress](docs/screenshots/activity.png)

On a command card, **Approval scope** starts at **This command only**. Choose this turn or
save a default for the bot, the project or all projects. A narrower rule takes priority.

![Choosing a command approval in a sample chat](docs/screenshots/command-scope.png)

## Around them

- Add one folder or several at once. They appear in Projects while their first scan runs.
- A board per project and across projects. Cards with a `PB-` key move when commits, branches and pull
  requests mention them. Drag them, or use Shift and the arrows.
- Code statistics, files with previews, and pull requests and issues through `gh`.
- [**Settings, AI providers & usage**](docs/screenshots/ai-tools-usage.png) shows the limits of the
  next login beside each tool. Choose **All logins** to compare reset times. The [usage report](docs/USAGE.md)
  shows turns and tokens for today, the last week or the last 30 days. **View breakdown** groups
  them by bot, project or model. On a [phone](docs/screenshots/ai-tools-usage-phone.png) the
  report follows the tools.
  Choose a provider to install it, update it or [manage its logins](docs/screenshots/login-status.png). Each login shows when
  the provider is still checking usage. A Google verification request has its own check button.
  [Add an account](docs/screenshots/add-account.png) on this computer. You can name it, sign in
  through the browser or use a code when the tool supports it. **Finish later** lets you come
  back to **Continue sign-in** while the tool waits.
  On this computer or through a signed-in session at projectbot.me, open **Settings, AI providers & usage**,
  choose a tool and turn on **Pool accounts**. Codex shows the workspace beside each Team login
  when the provider supplies its name, even if several share an address. Choose **Fill first**
  to use the account whose longest window resets soonest, or **Spread** to share capacity across bots.
  Use the menu on a login to leave it out of rotation. Bots pinned to it can still use it.
  The model picker combines the lists of accounts in the pool. Choose a login to see its own models.
  Your choice stays with that provider when you change models. Select **Pool** to use automatic selection again.
  [See the account controls](docs/screenshots/account-pool.png).
  If you [remove a busy login](docs/screenshots/account-waiting.png), ProjectBot waits for the
  work to finish. You can cancel the removal from the same menu while it waits.
- Terminals for the same tools (a Claude Code or Codex one can become a bot and keep its conversation), a Preview of apps running on this computer, and an Inbox.
- From your phone or another computer: an optional account at [projectbot.me](https://projectbot.me/app) lists your
  computers after one sign-in, and opens one in the browser once you allow that on the computer
  ([docs/WEB-APP.md](docs/WEB-APP.md)).
  The browser tries once more if the first page misses the connection. If opening stalls,
  [check which step timed out](docs/screenshots/site-retry-phone.png) and choose
  **Try again** or **Go to your account**. An open chat keeps its draft while reconnecting.

Bots on all five tools talk to ProjectBot directly, with no terminal to look at, and have been tried for real
([docs/TEAM.md](docs/TEAM.md)).

The plan is in [ROADMAP.md](ROADMAP.md).

## You need

- [Node.js](https://nodejs.org) 22.13 or newer.
- At least one agent CLI, signed in: `claude`, `codex`, `grok`, `agy` or `opencode`.
- Recommended: `git`, and the [GitHub CLI](https://cli.github.com) for pull requests and issues.

## Quick start

From the ProjectBot folder:

```bash
npm install
npm run launch
```

On Windows you can double-click `launch.bat`; on macOS or Linux run `./launch.sh`.

**Port:** ProjectBot prefers 5480. If it is busy, the launcher takes the next free port and prints the
address. Set `PORT` in `.env` to prefer another one (copy `.env.example`).

**Window title:** the launcher window is titled `ProjectBot`. It stays open while the app runs; press
Ctrl+C to stop. After an unexpected exit the server is restarted, at most five times in five minutes.

**On a server:** `sudo bash deploy/install.sh` sets it up on Ubuntu or Debian as a service that is always on. It was
tried on Ubuntu in WSL, not on a rented server yet ([docs/SERVER.md](docs/SERVER.md)). Open it from here under
**Settings, Access, Your servers**, over your own SSH. There is a
[Docker setup for Linux](docs/SERVER.md#docker-on-linux) too.

## Everyday use

1. Add a project: choose its folder in a window of your computer, or open it in the list. No path to type.
2. Choose "Start with a team of three", or make your own bot.
3. Tell a bot what you want. In **Settings, AI tools & usage, Bot command approvals**, choose a default for
   all projects, then choose a project to set its own rule or a rule for one bot. **Allow** covers
   shell requests in direct chat and can affect files outside the project. Leave **Ask** on to
   decide in chat when the tool asks. You can allow commands for just one turn.
   If the connection drops while sending, retry the unchanged draft in the same chat. ProjectBot
   recognises the send and keeps one copy. Keep the page open for drafts with attachments.
4. Keep track of work with cards on the board, and give a card to a bot from its window. Mention the card key in commits (`Refs PB-12`, `Fixes PB-12`) so the board follows the work.
5. Answer what needs you from the Inbox.

## Your data

Everything is kept in `data/` inside the ProjectBot folder (change it with `DATA_DIR`), separate from
ProjectManager's. The server listens on your computer only.
ProjectBot does not change files in your projects itself; agents you start do.

## For developers

| Command                          | What it does                                           |
| -------------------------------- | ------------------------------------------------------ |
| `npm run check`                  | Typecheck, lint, format check and tests                |
| `npm run build` then `npm start` | Production build                                       |
| `npm run owner:pages`            | Build the owner's pages into `References/owner-pages/` |
| `npm run learn`                  | See what is new in the apps we learn from              |

Start with [AGENTS.md](AGENTS.md) (how we work) and [DESIGN.md](DESIGN.md) (how it looks).

## Licence

ProjectBot is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE). It is free for
personal, hobby, educational, research and charitable noncommercial use. Commercial or business use
(including internal company operations or client work) requires a separate commercial licence.
Third-party notices are in [NOTICE](NOTICE).

## Provider terms and disclaimer

ProjectBot does not sell, resell or bundle AI model access. Each CLI runs with your own account
under your agreement with that provider (Anthropic, OpenAI, Google, xAI, OpenCode). You are
responsible for following each provider's terms of service, including rules on consumer
subscriptions versus API keys.

ProjectBot is provided as is, without warranty of any kind. Bots run on your computer within the
permissions you choose, and you are responsible for what they do.

## Credits

- Animated components by [Rare UI](https://rareui.com) (MIT + Commons Clause; attribution required).
- Built on [ProjectManager](https://github.com/meap158/ProjectManager).
- [OpenBot](https://github.com/openbot-hub/openbot) is the inspiration for the agent side. None of
  its code is used.
- Agent marks: Claude Code and OpenCode from [Simple Icons](https://simpleicons.org) (CC0); Codex
  (the OpenAI mark), Grok and Antigravity from
  [LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT, Copyright (c) 2023 LobeHub). The
  trademarks belong to their owners.
- The icons of the Marketplace's apps are the vendors' own, taken from their sites and shown only to say which
  service is meant. The trademarks belong to their owners.
- Screen Use understands speech with [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0),
  [Parakeet](https://huggingface.co/nvidia/parakeet-tdt_ctc-110m) by NVIDIA for English (CC BY 4.0) and
  [Silero VAD](https://github.com/snakers4/silero-vad) (MIT), fetched when you turn voice on.
