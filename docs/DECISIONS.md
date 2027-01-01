# Decisions

Short records of choices that would be expensive to reopen by accident. Newest rules win; add a record
when a choice changes.

## 1. Built on ProjectManager's code, with shared history

ProjectBot starts from ProjectManager's repository and keeps its git history. The board, files,
statistics, GitHub tab and terminal sessions already work there, and shared history lets later fixes be
merged (`docs/UPSTREAM.md`). The stack stays TypeScript, React, Node, Hono and SQLite.

## 2. OpenBot is a behaviour reference only

OpenBot is licensed under PolyForm Noncommercial. We read it to learn what it does and write our own
version. No OpenBot code or text is copied into this repository. On 2026-12-27 the owner chose the
PolyForm Noncommercial License 1.0.0 (`LICENSE`) and OpenBot's legal posture for provider terms and
disclaimers (`NOTICE`, `README.md`, `deploy/site/public/terms.html`), while keeping zero copied
OpenBot code or text.

## 3. Sessions may message each other, with guards

ProjectManager once decided against sessions messaging each other. The owner asked for it in
ProjectBot, so it exists here (`docs/TEAM.md`) with these guards:

- Every message is stored with a status before it is typed. One whose arrival is uncertain is never
  sent again by itself. One whose model reported a limit or an error may move to a backup model. One
  that the CLI confirmed and that was cut off when the app stopped goes on once by itself after the
  restart, whoever sent it, with the note to check what is done (PM-1934, PM-1938).
- A message names its sender and says that an agent is not the owner and cannot approve anything.
- The sender comes from the calling session's own grant.
- Chains stop after 8 agent messages without the owner; 30 messages an hour per thread; 10 waiting
  per thread.

## 4. A migration list of our own

ProjectBot's tables are versioned apart from ProjectManager's `MIGRATIONS` (`projectbot_schema`,
`server/team/schema.ts`). That list is counted by position, so adding our steps to it would make the
next migration merged from upstream be skipped.

## 5. Runs beside ProjectManager

The two apps use separate folders, data, cookies and ports (ProjectBot prefers 5480, ProjectManager
5180), so the owner can keep working while ProjectBot is built. On 2026-12-27 the owner approved
continuing to run ProjectBot beside ProjectManager on separate folders, data, cookies and ports
while moving forward on ProjectBot's roadmap.

## 6. Simple first, in the shape of OpenBot

The app's own needs come first: friendly, with one obvious next step. The owner asked for OpenBot's
shape (bots on the left, the conversation beside them, threads as tabs, a slim menu) with
ProjectManager's strengths (board, files and GitHub per project). The calm look came from YouTube's.
OpenBot's pictures, characters and words are not used. `DESIGN.md` is the source of truth.

## 7. Bots, threads and subagents, and no orchestrators

The owner talks to bots in a chat.
Bots plan, share out and follow up on work, so ProjectManager's orchestrators were taken out of the
app. Their server code stays, idle, because the team uses parts of it and upstream merges touch it.

## 8. A bot's subagents are the owner's

Once a project has subagents, its Claude Code bots start without Claude's own (`--disallowedTools
Agent,Task`, `server/boardMcp.ts`). Told only in words, a bot picked Claude's own, which has no backup
models and does not show in the chat. Terminals the owner opens are not changed.

## 9. Terminals are a tool, not a place

Bots no longer run in one: every AI tool has a direct connection (`docs/TEAM.md`). A terminal stays useful for a
command of one's own, a running dev server, a CLI's own sign-in, and taking over a bot's conversation by
hand. So Terminals left the main menu and stays as a tab of each project and in a bot's menu. Nothing
was removed.

## 10. The project is the scope

A bot belongs to one project: its folder, its teammates, its board, its routines. There is no second
setting for that. The folder is where a bot starts and not a wall: what it may touch elsewhere is decided
by the CLI's own permission mode, set per AI tool in Settings.

## 11. Each login has a home folder, as in OpenBot

ProjectManager keeps encrypted copies and swaps one of them into the computer's own login. That changes every program on
the computer, and only one login works at a time. OpenBot gives each login a folder and lets the CLI keep it, so
several work at once. ProjectBot does the same for all four tools with logins (`docs/TEAM.md`, Logins). The price is that
Grok and Antigravity tokens lie in the CLI's own plain files, as after a normal sign-in.

Logins saved by ProjectManager are taken over in the way each provider allows: Claude Code and Codex are linked, because a
copy would sign one of the two apps out. Antigravity is copied. Grok is copied without what renews it.

## 12. Other apps write to a bot, not to a channel

An app reads the answer to what it sent. In a channel every bot reads what the owner said there, so an answer
could repeat it to the app. An app therefore has a thread of its own with each chosen bot
(`docs/OTHER-APPS.md`), and that bot can ask its teammates.

## 13. A bot does not spread its work over models

Subagents can take turns over their models, because each job stands alone. A bot keeps a conversation, and that lives on
one model. Spreading would only make every new thread answer as another model. Its logins already take turns by which one
has room, and its backups take over at a limit, so the quota is shared without that setting.

## 14. Desktop control is our own, and asks for each app

Benson was tried behind a test bot first. It worked, but asked up to 17 times for one task and knew nothing of Stop in the
chat. So bots have tools of their own for the apps of a Windows computer (`docs/DESKTOP.md`). The owner allows one app for
one task, and never a browser, a terminal or a password manager, because with those a bot could answer its own questions.
The helper is C# that Windows compiles itself, so there is no binary to trust and nothing to install.

Changed on 2026-12-27: the owner wants it on or off for a project or a bot, with no question for each app, and mainly by voice.
So **On** asks nothing and includes the owner's browser. Asking for each app stays as a careful third choice. What replaces
the questions: only the owner's own words start it, ProjectBot's own pages stay out of reach, and Stop works from anywhere. Speech
is recognised on this computer. That needs one binary after all, sherpa-onnx, fetched when the owner turns voice on and
checked by its hash, because Windows' own offline dictation was too often wrong.

Changed again the same day: the owner wants no blocking as long as something is on the screen and Screen Use is on. The list of
apps left out, the check for ProjectBot's own pages, the password fields and the question for work from Telegram are gone
with **On**. What is left: only the owner's own words start it, Stop works from anywhere, and one bot at a time. The risk is
known and accepted: misleading text on a page can lead a bot to act anywhere on the screen.

Changed on 2026-12-28: the owner wants it closer to Skydive. The microphone stays open while a bot works, so that the next
sentence can change its work, and answers come as bubbles on the screen instead of in the chat. With **On** a bot sees the whole
screen, clicks and drags anywhere, and has every key, the clipboard among them. What stays: a yes to an app or a command is
given by hand, and no bot touches ProjectBot's own robot. The price: everybody in the room is heard while it listens.

## 15. ProjectBot brings its own Google app, and its secret stays on our site

Nobody should have to make a Google project to read their mail. So ProjectBot has one registration with Google for
everybody (`docs/OWN-APP.md`), as OpenBot has. Google gives a sign-in only with the app's secret, and a secret inside a
program is none. It is kept at projectbot.me, where a sign-in code is exchanged and nothing is stored. The sign-in itself
and everything the tools read stay on the owner's computer. Who wants nothing to pass our site uses a client of their
own, which is one press away. Slack, Box and X stay as they were, because their rules allow no app for everybody.

## 16. Voice input only, and optional real-time control

On 2026-12-27 the owner approved dictation (voice input only, with no voice output or speech
synthesis) in the chat composer and the bots' browser panel, plus an opt-in real-time control mode
for browser and desktop tasks using the owner's own API key. It is off by default, requests text
and JSON actions only, and routes every action through the existing browser and desktop guards.

## 16. An account at projectbot.me is optional, and only lists computers

The roadmap had no hosted service. On 27 December 2026 the owner asked for what OpenBot's web app has: one sign-in on
our site that shows every computer running ProjectBot (`docs/WEB-APP.md`). So there is an account now, with these
limits:

- It is optional. The app works without it, and nothing a computer does passes the site.
- Sign-in is by Google or by a code sent by email, as the owner chose. No password is kept.
- Everything is on Cloudflare, where the site already was. Firebase was left out: five sign-in mails a day on its free
  plan, and a second company between the owner and the account.
- Linking begins and ends on the computer. A code typed on the site attaches nothing until the computer's owner says
  yes to the address that typed it.
- Opening a computer from the site came second, with a review of its own (entry 18).

## 17. A bot looks back only when told to, and only at the owner's words

OpenBot reads finished chats with a second model call and is set to do so from the start. Here it is a choice per bot and
off at first, because it costs a call each time and the bot notes most things itself. It reads the owner's messages and no
answers: a note is told in every later conversation, so words from a website must never become one (`docs/MEMORY.md`).

## 18. A computer opens from the site only with a code from the owner's phone

On 27 December 2026 the owner said "continue" after slice one of the account and answered none of the open questions.
Opening a linked computer from projectbot.me was built with the careful answer to each, to be confirmed or changed:

- It is off until the owner turns it on in Settings on that computer.
- The site's word is not enough. Each new browser types a code from an authenticator app, which the computer checks
  itself, inside a connection the site cannot read. OpenBot has no such step: there, whoever gets into the account
  runs commands on every computer in it.
- The computer connects out and the site passes sealed bytes on. No WebRTC, because it needs a native module in Node.
- What comes through counts as coming from outside, so the settings that answer on the computer only stay there.
- The limit is written down, not hidden (`docs/WEB-APP.md`, "The review"): the site serves the opening page, so a
  site that turns hostile while it is used can take over that session.

## 19. From another device only through the website

The owner's decision on 28 December 2026: ProjectBot has no LAN access and no Cloudflare Remote access of its own. Signing
in from another device goes through projectbot.me, similar to OpenBot. Both came with ProjectManager's code, which keeps
them. One door is easier to understand and to guard than three.

- What stays: the server listens on this computer only, requests from outside are refused what belongs to this computer,
  and a request that carries Cloudflare's headers is refused.
- `ssh -L` to a server of your own stays (`docs/SERVER.md`). It opens nothing.
- PM-1839 took them out on the same day, after a computer had been opened through the live site. Gone with them: the
  two kinds of native preview, so another device sees the streamed picture, and webhooks through a tunnel of one's own.
- What they had stored (hashed devices, the sealed secret of the authenticator) is deleted at the next start.
- `HOST` in the environment no longer widens the address either: without the two sign-ins it would have opened the app
  to everybody on the network.

## 20. Through the website the owner has everything a remote session had

On 28 December 2026 the owner wrote: "make sure that you deploy the website and have full feature parity with openbot
with login and have access to everything via that". Until then a browser that came through the site had a LAN device's
rights (entry 18).

- A request through the site carries the remote marker as well. It may do what the remote session could: "Run in
  terminal", a bot's browser, lending a sign-in, taking away a browser profile.
- What answers on this computer only stays there: the vault, the settings of access, the logins of the AI tools,
  linking, opening and renaming files, stopping a process. OpenBot's web app has those too. Giving them to a browser
  from outside is a decision of its own, and the owner has not made it. On 30 December 2026 the owner enabled account
  pool controls (`pool`, `pool-mode`, `pool-member`, `use`) through the signed-in website session while keeping logins,
  keys, adding and removing accounts local to this computer.
- The code from the authenticator app for each new browser stays (entry 18). It now guards more.

## 21. Signing in at the website is enough, and webhooks come through it

On 28 December 2026 the owner was asked whether to keep the authenticator code for each new browser, and whether
webhooks from the internet are needed. The answer to both was "same as openbot". For the code: "no keeping", with
signing in by an email code. This replaces what entries 18 and 20 say about the code. Built with PM-1848.

The same day went back and forth, so here is the order. Asked again by dialog, with what it means spelled out, the owner
chose "Keep the code", and the code came back (`bc00a5e`) and went live. Late that day the owner saw the step itself, the
panel that asks to scan a code into an authenticator app, and wrote: "lets have the last steps possiblee: dont have
this step btw, also do make sure the webapp also requires signin to sync instead of the current setup". That is the
answer that holds: no authenticator code. Linking became signing in: the app opens the site with its code, and the yes
on the computer also turns opening on, with a box to leave it off (PM-1761).

- Whoever gets into the owner's mailbox then gets into every computer that allows opening. So opening stays off until it
  is turned on at the computer. A computer that had it on with the code has to turn it on again.
- What came with it: an email code of eight digits with a limit for the day, a notice on the computer for each new
  browser, and signing a browser out there, which the site cannot undo.
- The owner's reason was also that bots keep to their folders. That holds in part: the project folder is where a bot
  starts, not a wall (`docs/TEAM.md`), and a session through the site can use a terminal.
- Webhooks from the internet go through the site to the computer, which checks a signature itself (PM-1842). They need no
  Cloudflare setup by the owner any more.
- On 30 December 2026 the owner asked to drop pairing codes and add computers through the account directly, as OpenBot
  does (PB-14). Clicking Sign in in Settings, Access opens `projectbot.me/app#connect=<token>` with a 24-byte random
  token held in `sessionStorage` across Google or email sign-in redirects. Confirming **Add computer** once on the
  account page lets the computer finish connecting and turn on remote opening automatically, with a single switch in
  Settings to turn it off again.

## 22. A native app that draws itself, beside the browser

On 29 December 2026 the owner asked for a native app like OpenBot's, ready to download for the different platforms:
it "should not be a wrapper" and should have "the highest performance possible". OpenBot's desktop app is Electron, a
browser packed with the app. On the owner's computer that day it held 3.4 GB of memory.

- **What it is built with.** Rust and GPUI Kit (Apache-2.0): the app draws its own screens on the graphics card. No
  Electron and no web view, so no browser is inside. One code base gives Windows, macOS and Linux. The library has
  what a chat and a board need (lists that draw only what shows, Markdown, a code view, names and roles for screen
  readers, tests that drive a real window), and Zoes, an app for coding agents that ships for all three systems, is
  built on it. Zoes is under the Sustainable Use License: ideas only, none of its code.
- **It is a second face of the same server.** The app starts the server it ships with, or joins one that runs, and
  talks to it over this computer's own address like the browser does. The server's 85,000 lines stay TypeScript.
- **The goal is everything the browser has.** The owner the same day: the native app is to be "perfectly in sync
  with the web version for full feature parity", and "should also enable Screen Use". The browser client is 56,000
  lines in 142 files, so the screens come over one at a time: projects, the board and Screen Use first, the bots'
  chat next. A place that has no native screen yet opens in the browser at the same address. `native/screens.txt`
  lists every page and tab with where it stands, and a test fails when the browser gains one that the list lacks.
- **One look for both.** The owner: "share same library or something to make the UI consistent across platforms".
  The native build reads its colours and corners from `client/src/styles.css`, the one place they are decided, and
  keeps none of its own. One UI library draws Windows, macOS and Linux alike. That library can draw in a browser
  too: writing the browser client again with it would give one code base for every screen. Not decided, and not
  needed for the two to look alike.
- **It is optional.** Running ProjectBot from its folder needs no Rust. The rule against native modules is about what
  `npm install` needs and stays as it is.
- **Phones later.** The site already opens a computer from a phone (entry 19).
- **Downloads need the owner** (Owner desk): where the files are kept, a Mac or a build machine for the Mac app, and
  an account for signing.
- **Rattle was asked about the same day** ("can the app be in rattle"). Not now: its own page says it "only supports
  x86-64 Linux", that it is a research preview that is not maintained, and asks not to use it for production. So it
  can build neither the Windows nor the Mac app, and it has no window or graphics libraries. Look again if that
  changes: a small part that must be right, such as the rules for what a request from outside may do, could be proved
  with it on a Linux server.
