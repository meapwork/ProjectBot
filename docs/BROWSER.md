# The bots' browser

A bot can open websites beside your chat. You can watch it work, take over to sign in and
give it back when you're ready. [Preview](BUILT-IN-BROWSER.md) opens apps on this computer.
Both browsers share tab controls. The bot browser, Preview's stream and the element picker
also share the Chromium engine in `server/browser/engine.ts`. Each runs in a separate process
with its own profile and private pipe. Only the bot browser goes through the egress proxy.

## How it works

| File                                                           | What it does                                                                                                                                                                                                                              |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/chromium.ts`                                           | The shared engine: `findBrowser` (Chrome, Edge, Brave, or `BOT_BROWSER`) and the headless switches, used by this browser and by Preview's capture and streamed previews. Transports and profiles stay separate (above)                    |
| `server/browser/engine.ts`                                     | One Chrome, Edge or Brave process per profile over the private pipe: page creation, capture, input and the user-agent identity. Shared with the Preview stream and the element picker; processes, folders and navigation rules stay apart |
| `server/browser/service.ts`                                    | One headless Chrome or Edge per project, or for one bot alone, started when a bot first needs it. Closes a thread's tabs after 15 minutes without use, and the browser with the last of them. At most 3 at once                           |
| `server/browser/window.ts`                                     | One thread's tabs: what the bot does, who has control, the live picture                                                                                                                                                                   |
| `server/browser/serious.ts`                                    | Which presses the owner is asked about                                                                                                                                                                                                    |
| `server/browser/snapshot.ts`                                   | The page in words: the accessibility tree, with a ref on what can be used                                                                                                                                                                 |
| `server/browser/tools.ts`                                      | The `browser_*` tools a bot gets with the other `projectbot` tools                                                                                                                                                                        |
| `server/browser/proxy.ts`                                      | The only way out to the network                                                                                                                                                                                                           |
| `server/browser/pipe.ts`                                       | The connection to Chrome                                                                                                                                                                                                                  |
| `server/browser/sites.ts`                                      | The websites a bot may visit                                                                                                                                                                                                              |
| `server/browser/routes.ts`, `client/src/team/BrowserPanel.tsx` | The owner's side                                                                                                                                                                                                                          |

- After an action on a page it was told of in the same turn, a bot gets only the lines that changed (`changesOf` in
  `snapshot.ts`). It gets the whole page after going elsewhere, on `browser_read`, in a new turn (another model may have
  taken over), when a password became known since, and when more than half is different. On a long article this was 20
  percent less to read over six actions.
- Every action answers with the page as it is afterwards. With `browser_steps` a bot does up to 10 things in one call.
  A step says what it is about by its ref, or by the words on it. By its words a plan goes on over several pages of one
  website: each step waits until it is there, and the plan ends where a name fits several things or none, another website
  opens, or the owner has to be asked.
  Stop, taking over and the question before a serious press are checked at each of them. It ends early when the page goes
  elsewhere, a tab opens, the page says something or a step does not work, because the next ones were meant for what was
  there. Filling in one form took a Haiku bot 9 seconds this way and 15 one by one (two runs each).
- Claude Code looks tools up before it first calls them. The eight that most browsing starts with are marked
  `anthropic/alwaysLoad` (`LISTED_BROWSER_TOOLS` in `tools.ts`), so the first action does not wait for that. They cost about
  1,000 tokens.
- Sign-ins are kept in `data/bot-browser/project-<id>` and shared by the bots of that project. The owner's
  own Chrome and its profile are never used.
- **Another browser:** "Signed in to websites" in what a bot may do (`signIns` in `BotRules`) gives a bot a browser of its
  own (folder `bot-<id>`) or a **profile** (`profile-<id>`, `server/browser/profiles.ts`): a named browser that only the
  bots with that profile share. Both are signed in nowhere at first. A profile is made in that list and removed in the
  vault, with all its sign-ins, but not while a bot or the rules for every bot still have it.
- A sign-in brought from another computer goes to the project's browser or a profile that a bot uses, as the owner
  chooses. It cannot go to or come from a bot's own browser. The vault fills in wherever its bot is.
- At most 3 browsers run at once. One more closes the one that has rested longest, if it has for a minute and
  no bot in it is at work.
- Removing a bot or a project removes its browser folders. A new project starts without what is left there, because it
  can get the number of a removed one.
- Chrome forgets cookies without an end when it closes, and this browser closes after 15 idle minutes. So the app
  keeps those itself, in `session.locked` beside the profile, encrypted with the key of the vault, for 30 days after
  the browser last ran. If the app is ended by force, up to the last minute can be missing.
- `browser_ask_owner` puts "Needs you" on the thread. When the owner gives the browser back, the bot gets a
  message and goes on.
- **Watching:** while the bot works, a pointer over the picture shows where it clicks and types, and the line below says
  what it does (`doing` and `pointer` in `BrowserState`). Both are drawn by the app and never put into the page. What it
  types is not in that line. Switching tabs clears queued pictures. A disconnected panel drops pending pictures and waits for a fresh one. The bot waits a quarter of a second for the pointer, only while somebody watches.
- **Tabs** use the same strip and menu as Preview (`PreviewTabStrip.tsx` and `tabStrip.css`).
  Both use `shared/browserTabs.ts` to place, pin, move, close and reopen tabs. A bot's web pages
  stay on the server and its sign-ins stay with its profile.
- **A click or a key while you watch** pauses the bot at once, and the line under the picture says so. The bot looks at
  the page again when you press Go on, or after a few seconds with no further click or key. Moving the pointer and
  scrolling do not pause it. Take over still hands you the browser for longer work, such as signing in. The bot still
  cannot see cookies, passwords or the page while it is paused.
- **Showing where (`browser_mark`):** when asked which button, link or field to use, a bot can circle it with a short
  note beside it without pressing it (`mark` in `BrowserState`). Like the pointer, it is drawn by the app and never put
  into the page. It stays after the turn ends and across taking over so the owner can press there, and clears when the
  page changes, the tab changes, the bot acts on the page or the owner presses inside the mark. A polite status line
  reads the mark and note out for screen readers.
- **Stop** (beside the chat, under the picture, or Esc twice while the browser has the keyboard) ends the turn.
  A click in the picture gives it the keyboard. While the bot has something to stop, Esc is for Stop and does not reach the
  page. Stop also ends a pause and calls off the going on after it (`goesOn` in `BrowserState`), even when the bot's turn
  has already ended.
  `BotWindow.halt` drops the actions that wait and refuses every further one of that turn, because its CLI hears of the
  stop a little later than the owner pressed it. The next message starts free. A click that Chrome already has cannot be
  taken back.
- **Before a press that pays, sends, publishes or deletes** the owner is asked, in the chat or under the picture.
  `serious.ts` decides from the words on what would be pressed (English, and the most common ones in German, French,
  Spanish and Vietnamese), from a card field in its form, and from the name of a field whose text Enter would send. It
  covers clicks and the keys Enter and Space, in frames too. After a yes the app presses it itself, once, and only when
  the element, its words, its form and the address are what they were. When the bot does something else on the page, or
  the owner takes over and gives the browser back, the question is gone. Reading and
  looking leave it, and a bot's own `browser_ask_owner` cannot replace it. "Before it buys, sends, publishes or deletes" in
  what a bot may do turns it off for a bot or a project.
- **Clicking at a position** (`browser_click_at`) is for what has no ref: a place on a map, a drawing. The position is
  one in the newest picture from `browser_look`, and is refused once the page was scrolled, went elsewhere, changed
  hands or was acted on, and in a later turn. The answer has the next picture. What is under the position at that moment
  decides: a button there is asked about like any other, also in a frame, and a password, code or card field is refused.
  Where nothing says in words what is there (`drawn` in `PressFacts`: a canvas, a map tile, an empty area) the owner is
  asked once. That yes holds for such places on the same page for 15 minutes, until it loads again, goes to another
  website or the owner takes over, because a map takes many clicks. A page that draws its own buttons can therefore
  get a press the app could not name after that yes. It is not one of the steps of `browser_steps`.
- **Writing to the bot:** where the browser covers the chat (under 900 pixels) there is a message box under the picture.
  While the bot works it offers "Do it now", which stops the work for this message (`TeamService.now`), and "Send for
  later". Edits made while sending stay in the box. Taking over hides the draft until you give the browser back. Closing the panel discards it. In the chat a waiting message has the same button. It is not there for a bot's thread in a channel.
- **Voice input (dictation only):** where the browser supports `SpeechRecognition` in a secure context (localhost or HTTPS;
  hidden on a page that is not secure), a microphone button sits in the chat composer and the message box under the browser picture.
  It fills the box and never sends on its own. There is no voice output.
- With **Settings → AI tools & usage → Fast control** turned on, bots that may browse receive
  `browser_drive` (`docs/REALTIME.md`). It runs short text/JSON loops through the same guarded browser tools.
- While the owner has it, the page has the size of the owner's view, on a phone too. The bot sees 1280 by 800.

## Rules to keep

1. **No open port.** Chrome is driven over a pipe. A debugging port would let any program on this computer
   read the sign-ins.
2. **Everything goes through the proxy**, localhost too (`--proxy-bypass-list=<-loopback>`). It refuses this
   computer, the home network and other addresses that are not on the internet, and connects to the address it
   checked, so a name cannot change its answer in between. WebRTC and QUIC, which would go around it, are off.
3. **Passwords, codes and card numbers are the owner's.** The one exception is a saved sign-in, which the app fills in
   without showing it to the bot (`docs/VAULT.md`). A bot cannot type into those fields, reads only that
   they are filled in, and gets no picture while one shows its value. They are known by the field's type and
   its `autocomplete`, so a site that names neither is not covered.
4. **While the owner has control the bot cannot act, read or take a picture.** The same holds while a click or a key has
   paused it and control is still the bot's, until Go on or a few quiet seconds. `still()` in `window.ts` checks this and
   Stop again right before every press, key and address. Call it before any new action that cannot be taken back.
5. **What a page says is labelled as the website's**, never as the owner's word. No tool runs code in a page.
6. **No tricks to pass a person check.** The browser presents itself as the regular Chrome of the
   installed version, with matching client hints (`browserUserAgent` in `server/chromium.ts`), as
   OpenBot's headed view does. Headless Chrome calls itself HeadlessChrome, and sign-in pages such
   as Google's turn that away before any password is asked. Presenting as the headed browser OpenBot
   already uses is the whole of it: where a site asks for proof of a person, the owner gets it,
   through `browser_ask_owner`. `notPersonCheck` in `window.ts` refuses clicks, typing and keys there, by the
   address of the frame and by what the field is called (`isPersonCheck` and `PERSON_CHECK` in `serious.ts`). One that
   neither shows is not known.
7. **The facts about a press are read in an isolated world**, where the page's scripts cannot change the answer, right
   before the press. The website's words never go into the message a bot gets as the owner's answer.
8. Downloads and file uploads are off, permission prompts are denied, dialogs are answered and reported.
9. A device that is only paired over the local network cannot open it. This computer and a remote sign-in can.

## Limits to know

- The list of websites is checked for the page itself. Pictures, scripts and frames inside a page may come
  from other sites.
- The rules hold for the browser. A bot whose CLI may run any command can use the network without it, as the
  same user of this computer.
- A field that a site shows in plain text can be read by the bot after the browser is given back.
- The question before a serious press goes by words. It misses a button with only a picture on it, other languages, a page
  that names its button something harmless, and one that does its work on a list choice or a plain link. The bot is told
  to ask where the words do not show it. The screen says that it can miss one, and must keep saying so.
- Some websites refuse headless browsers.

`npm test` runs `server/browser/browser.test.ts` against real Chrome and small websites on this computer. It
is skipped where there is no Chrome or Edge.

## Working with tabs

The dot and active tab use the bot's colour, including in channels. The profile button says
which browser holds the sign-ins. The tab's tooltip and screen reader description identify
the bot, the profile and who has control. While a bot browses, arrow keys let you read the
tabs without switching the page under it.

**Take over** to work with up to five tabs. The arrow beside **New tab** opens the
[tab list](screenshots/browser-tabs.png) with a tick beside the active page and the site
under each title. Choose **Actions for** at the top. With one tab, the arrow opens its
actions directly. You can also right-click a tab or press Shift+F10.

- Drag or press Alt+Left or Alt+Right to move a tab within its group. Esc cancels a drag.
  Pins stay at the front. A pinned tab keeps a title and closes only from its menu.
- Delete or a middle click closes a regular tab. You can close the other tabs or just those
  on the left or right. Pins stay open. The server checks the IDs you saw, so a new popup or
  a tab pinned in the meantime stays open.
- **Duplicate** opens a fresh copy beside the source. **Reopen closed tab** restores the
  position and pin, even after you closed the last page. Both load the address again.
  They skip masked addresses, sign-in callbacks and sites outside the current rules.
  A failed reopen can be retried. Giving control back clears the closed-tab list.
- **Clear site data** names the website and profile before you confirm. It closes that
  site's tabs across the profile and removes its cookies and storage. This can sign out
  everyone sharing the profile on that site. A redirect to another site cancels the request.

Tab commands carry the current view ID. The server refuses a previous view after a page
switch, a document change or a handoff. A bot's `browser_tabs` number stays with its page
through reordering and closing other tabs. A bot cannot close a pin.

## Choosing a browser for a website account

Open the bot's rules and find **Signed in to websites**. The default shares website
sessions within this project. **On its own** gives the bot a separate browser across
its threads. Choose **A new profile…** to keep a website account separate and share
it with only the bots you assign. For two accounts on one website, create two
named profiles. Check which one the bot uses before signing in. Changing the bot's
AI provider, model or pooled login leaves this choice alone.

[OpenBot's browser](https://github.com/openbot-hub/openbot/blob/52536e090cfe27c2dbe37d4c4e114ecf4e4fd9dd/PRIVACY.md#L2050-L2059)
uses a shared profile by default across its agents. Its [other choices](https://github.com/openbot-hub/openbot/blob/52536e090cfe27c2dbe37d4c4e114ecf4e4fd9dd/src/backend/agent/browser-profile-tool.ts#L35-L58)
are one per agent and named profiles, and only the owner can change them (a bot asks, and the
change waits for an approval card). Its embedded Chromium views use persistent
Electron sessions. ProjectBot runs headless Chrome or Edge in separate folders, and a bot's
choice here is set by the owner in its rules, not by the bot itself.
[OpenMausBot](https://github.com/milind-soni/OpenMausBot) gives each bot a whole cloud or local
virtual machine instead of a browser profile, and Grok Bot puts its roster on one shared cloud
computer. ProjectBot's per-bot and named profiles cover the isolation those give a website
sign-in, without running a machine per bot.

### When Google refuses the browser

[Google may refuse embedded or automated browsers](https://support.google.com/accounts/answer/7675428?hl=en).
Taking over pauses the bot and keeps the same browser. A profile decides which
cookies the browser can use. Neither guarantees a site will accept a new login.
If Google refuses this browser, stop the attempt. Use the site's supported
sign-in flow in a normal browser for work you do there. That session stays in
that browser. A website login is separate from adding an Antigravity login in Settings.

## Taking a sign-in to another computer

For a ProjectBot on a server. The owner signs in at home, in a bot's browser, and takes that one website along.
It is under **Another computer** in the vault (`server/browser/lend.ts`, `signIn.ts`, `lendRoutes.ts`).

1. On the server, **Bring one here** shows a code. It works once, for 10 minutes, and its private half stays in
   the memory of that app.
2. At home, **Send one**: paste the code, choose a website that is open in a bot's browser and for how long (a day, a
   week or a month). The result is encrypted for exactly that code (X25519, HKDF, AES-256-GCM).
3. Paste the result on the server.

The two computers never talk to each other, and there is no new way into either of them.

- **What goes along:** the cookies that Chrome would send to that address, and up to 200,000 characters of its local
  storage, smallest parts first. A cookie for a whole domain counts for its other addresses too, and the screen
  names the domain. Nothing is asked of the website for it.
- **What cannot:** passkeys, sessions bound to a device, IndexedDB.
- **What it does not change:** the server's address. A website that refuses that address still does, and some end a
  session when the address changes. Using the browser of the owner's own computer from the server would solve that.
  It is not built.
- **Taking it back:** remove it from the list on the server, or wait for its end. The app then deletes the cookies
  and storage of that website and leaves the others. The sending computer cannot do this from afar. Signing out on
  the website ends it everywhere.
- What arrives is checked as something from outside: its shape and size, and that every cookie belongs to the one
  website. Something that is there already is replaced only after a question.
- Bots have no tool for any of this. Sending works only on the computer that has the sign-in; bringing and removing
  also from a browser that came through the site. The database holds the website, the other computer and the
  dates, and no cookie.
