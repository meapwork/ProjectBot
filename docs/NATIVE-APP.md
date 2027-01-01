# The native app

ProjectBot as a program of its own for the desktop, in `native/`. It draws its screens itself on the graphics card:
there is no browser inside, as there is in an Electron app. Why it is built this way is in `docs/DECISIONS.md` 22.

It is being built. What works today is under "Where this stands". There is nothing to download yet: the folder
that a download would hold can be made on Windows (below), and nothing is published.

## What it is

- **A second face of the same server.** The app finds ProjectBot on this computer and talks to it over the loopback
  address, with the routes the browser uses (`native/src/api.rs`). Nothing is kept in the app: what it shows is what
  the server says, and it asks again every four seconds, so a card a bot moves shows here as it does in the browser.
- **Rust and GPUI Kit** (`gpui-kit`, Apache-2.0), with its GPUI Fast backend. One code base for Windows, macOS and
  Linux, and the same components on all three.
- **It only ever calls `127.0.0.1`.** Plain sockets do, so the app carries no HTTP or TLS library. It comes to the
  server as this computer does, so it may use what answers on this computer only, Screen Use among it.
- **It runs by itself.** When no ProjectBot answers, the app starts the server that came in its folder, and stops it
  when the app ends. A server somebody else started is joined and left running.

## One folder that runs by itself

`npm run native:bundle` makes it, for the system it runs on:

```
ProjectBot-<version>-<system>-<arch>/
  ProjectBot(.exe)    the native app
  node/               the Node runtime the script itself ran on
  app/                the built server and client, with only what they need to run
```

- It builds from what is committed (`git archive` of HEAD), never from the working tree, so no unfinished work
  ends up in it. The steps are the Docker package's (`deploy/Dockerfile`).
- Nothing is installed and nothing else is needed: no Node, no npm, no browser. Unpack and start.
- The data is kept apart from the program, so a newer folder takes over the old one's data: `%LOCALAPPDATA%\ProjectBot\data`
  on Windows, `~/Library/Application Support/ProjectBot/data` on macOS, `~/.local/share/ProjectBot/data` on Linux
  (or `XDG_DATA_HOME`). `PROJECTBOT_DATA` names another folder. What the server prints goes to `server.log` there.
- The server gets the first free port from 5480, on `127.0.0.1` as always. `PROJECTBOT_PORT` names another first
  port, for a second ProjectBot beside the first.
- **Ending.** Closing the window ends the app, and the app stops the server it started by its process id, with
  the tools that server started. If the app is ended by force, the server notices within three seconds and ends by
  itself (the launcher's watchdog in `server/index.ts`, given the app's id).

Before a folder like this is published: the licence texts of Node and of the Rust crates have to go into it (the
Windows installer of Node keeps no licence file beside `node.exe`, so the script finds none there), the program has
to be signed, and it needs an icon of its own. See the Owner desk for what waits for the owner.

## The goal: everything the browser has

The owner's word of 29 December 2026: the native app is to be "perfectly in sync with the web version for full
feature parity", with Screen Use.

`native/screens.txt` lists every page of the app in the browser, every tab of a project and every tab of Settings,
each as `native`, `part` or `browser`. The goal is `native` on every line. Until then a screen that is not drawn
natively opens in the browser at the same address, so nothing is out of reach.

`server/nativeApp.test.ts` runs with the other tests and keeps the two in step:

- A page or a tab that is added in the browser fails the test until it has a line in `native/screens.txt`.
- The board's columns, their labels and the three kinds of board must be the ones in `shared/types.ts`.
- The Screen Use shortcuts must be the ones in `shared/screenUse.ts`.
- The AI tools must be the ones in `shared/tools.ts`, in that order, with the names the server gives them.
- The app's code may hold no colour of its own.

When you add a screen to the browser, add its line. When you build one natively, change its line.

## One look for both

The colours and corners are decided in one place, `client/src/styles.css` (`DESIGN.md`). `native/build.rs` reads the
light and the dark tokens from that file when the app is built and `native/src/look.rs` lays them over the Kit's
theme. A token that is renamed or removed there stops the native build. So a change to a token changes both.

What is shared so far: colours, corners, the main button, the names of the columns and the wording of Screen Use. The
icons are Lucide's, a few chosen ones (`icon_assets!` in `main.rs`). Not shared yet: the font (the app uses the
system's), spacing and the wording of most screens, which is typed again in Rust.

The Kit can also draw in a browser. Using it for the browser client too would give one code base for every screen,
at the price of writing the client again. That is not decided.

## Where this stands

Built and seen in a window on Windows, against a scratch server with two projects, eight cards and two bots:

- Finds the server (the address in `PROJECTBOT_URL`, else the first ProjectBot on ports 5480 to 5489). When none
  runs it starts the one in its folder, or says that none runs when it has none. It looks again by itself.
- **Projects:** the list, with open and done cards, the branch, changed files and running sessions. "Add project"
  asks for a folder with the system's own window and opens the new project's board, so a first start needs no
  browser.
- **The list on the left** has the browser's entries in the browser's order: Bots, Projects, Board, Preview,
  Marketplace, then Settings and every project's board. Preview, Marketplace and Settings are not drawn yet: their
  entries carry the sign for it and open the browser.
- **Board (all projects):** every project's cards in one board, each with its project's name, and a new card that
  belongs to none. Cards open, move and are dragged as on a project's board. Not there yet: the browser's filter,
  its list view, and Done showing only the newest.
- **Board:** the columns of the project's kind of board, cards in the server's order, a new card from the field
  above. A card that is picked opens its panel beside the board: title, column and notes, with the browser's words,
  and deleting it after a question. Saving sends only what was changed, so it never undoes what a bot wrote into
  the card meanwhile. The picked card also has buttons to the next and the previous column. A card's images, its
  GitHub issue and handing it to a bot are in the browser.
- **Bots:** every project's bots, a bot's threads as tabs with what is unread, a new thread, the chat with answers
  drawn as Markdown (lists, code, bold), a message that failed with the server's reason and "Send again", "Withdraw"
  on one that waits, "Stop" while the bot works, and a field to write to the bot. Opening a thread marks it read.
  While a bot is on a message the chat asks again every second.
- **A bot's form:** a new bot in a project (the + beside the project), and changing or deleting one (the pencil
  in its chat), with the browser's words. It shows the name, what the bot should do and its role. The models with
  their backups, when to move on and the rules are not shown: they go back to the server as they came, so saving
  here undoes nothing that was set in the browser. A new bot starts with what the owner chose for new bots.
  Deleting asks first.
- **A bot's questions:** when a bot waits for a yes or no (a command, files it wants to change with the change
  itself, a file outside the project) or asks something with options, the card is in its chat with the browser's
  words: Allow, Don’t allow, Answer, Skip. The list says "Needs you" beside that bot.
- **Before a bot uses an app or presses something:** what Screen Use asks (may it use this app for the task, may
  it press this once) and what a bot asks on a page of its own browser (a press that pays, sends, publishes or
  deletes, a saved sign-in) are cards in its chat too, with the browser's words and a yes or no. The server takes
  such a yes only on the computer that runs ProjectBot, which is where this app runs. A page that is only open is
  one line. Looking at the page, and saving a sign-in, open the browser at that chat.
- **Screen Use:** the same panel as Settings, AI tools in the browser, with its words: on and off, the bot, speed, the
  shortcut, getting the voice, trying it, and the server's own message when something is wrong.
- "Open in browser" for everything else.

Checked: choosing another bot in the native window changed it on the server, and so did moving a card with its button.
A card's column and notes changed in its panel were saved on the real server, a card was deleted there after the
question, and a card typed on the board of all projects was made there with no project. The chat was tried against a
stand-in for the server that answers by itself, so that no AI tool was started: a message typed and sent from the
native window arrived there, and its answer showed three seconds later. Send again, Withdraw, Stop, a new thread and
marking read were each clicked in the native window and arrived there too. So did the form: a changed role came back
with the bot's two models, its switch point and its rules untouched, a new bot took the model set for new bots, a bot
was deleted after the question, and a bot without a name was refused with the server's words. And the questions:
"Don’t allow" arrived as a no, and a picked option with a typed answer arrived as the two answers. A yes to an app for
the task and a no to a press on a page arrived there as well, each on its own route, and the real server takes the
same words (it answers that the bot no longer asks, for a question that was made up). Against the real server the list
of bots and an empty chat were seen, and a bot's role changed in the form was saved there with its model as it was.

The optimised build (`cargo build --release`, 36 minutes the first time) is a program of 22 MB. On this busy
computer its window was there between 0.5 and 2.2 seconds after the start, it held 54 to 67 MB of memory, and it
used 0.3 seconds of processor time in a run of 15 seconds with three screens opened.

The folder was made on Windows: 207 MB unpacked (Node 82, the server 113, the app 22), 67 MB as a zip. Started
from it with a data folder and a port of its own, the app started its server, which answered 3.9 seconds after
the start, and showed the empty list of projects. (It was 22 to 26 seconds while the app looked through its ten
ports one after another before it started the server. It asks them all at once now.) Closing the window
ended the server 2 seconds later. Ending the app by force ended it 5 seconds later, by the watchdog.

Not tried by the builders: a message to a real bot from the native app, dragging a card with a real mouse (the code
is there), typing a new card, adding a project (the button is seen, the folder window would have opened on the owner's
screen), turning Screen Use on from the app (it would put the icon on the owner's screen), dark
mode, macOS and Linux, the folder on a computer that has no Node and no ProjectBot.

Not built: every line that says `browser` or `part` in `native/screens.txt`. Of the Bots page that is a bot's
models and rules, channels, files in a message, what a bot did step by step, and the bot's own browser (the page
itself, and saving a sign-in).
Also not built: an installer, updates, a download on the site. Those need the owner first (the Owner desk): where
the files are kept, a Mac or a build service for the Mac app, and accounts for signing.

## Building it

Rust, built here with 1.101 (an older one was not tried). On Windows the MSVC tools and the Windows SDK. Nothing of this is needed to run ProjectBot from
its folder: `npm install` and `npm run check` do not touch `native/`, apart from the one test that reads its files.

```
cd native
cargo build            # the first time takes long: about 380 crates, 24 minutes on a busy computer
cargo test
cargo run
```

Build output goes to `.temp/native-target`, which is not tracked. To try the app against another server than the one
on the usual port, set `PROJECTBOT_URL=http://127.0.0.1:<port>`.

`npm run native:bundle` makes the folder and packs it into `.temp/native-bundle`, with its size and SHA-256. With
`--keep-app` it reuses the server an earlier run built, and with `--keep-native` the native app.

## Rules

- The app is a face. A rule, a check or a number belongs in the server, where the browser gets it too.
- It calls this computer's loopback address and nothing else. Opening a page in the browser and starting the
  server in its own folder are the other things it does.
- It stops only the server it started itself, by the process id it got.
- Take ideas from other apps, not code. Zoes, the app that showed this can ship on three systems, is under a licence
  that allows no reuse.
