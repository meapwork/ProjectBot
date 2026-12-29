# DESIGN.md: ProjectBot

The design source of truth for the client. **ProjectBot's own needs come first.** It should be
dead simple and friendly for someone who has never seen it. The shape follows OpenBot: a slim menu,
the bots on the left, the conversation beside them, threads as tabs in its header. The calm layout, spacing
and states come from YouTube's web app. Both are references, not specifications: where they and our
needs differ, our needs win. No logo, name, character, picture or wording of either is used.

Tokens live in `client/src/styles.css`. Component notes carried over from ProjectManager are in
`docs/DESIGN-INHERITED.md`. Where the two differ, this file wins.

## 1. Principles

1. **Simple first:** one obvious next step, the rest one click away. The first answer from a bot takes
   three clicks from an empty app.
2. **Content first.** White or near-black page, no decorative borders, shadows only under things
   that float.
3. **Fills, not colours.** Hover and selection are black at 5% and 10% (white at 10% and 20% in
   dark). A selected chip or primary button is inverted: black on light, white on dark.
4. **One red, used sparingly.** Live and unread. Blue is for links, focus, "working" and usage
   meters (which turn amber, then red, near a limit).
5. **One primary action per view.** Everything else is a filled grey pill or an icon.
6. **Every state is visible and worded.** Colour is never the only signal.
7. **Keyboard equals pointer.** Every drag has arrow keys; every menu closes with Esc. A view takes the keyboard along and gives it
   back to what opened it.
8. **Tested by using it.** A changed flow is done with a real mouse and keyboard, at 1280 and 390, in
   light and dark, before it counts as finished.

## 2. Tokens

Components use `var(--…)`, never raw colours. The exceptions are the project avatar fills and
vendor marks, which identify something and must not change with the theme.

### 2.1 Surfaces and text

| Token                     | Light          | Dark            | Use                                             |
| ------------------------- | -------------- | --------------- | ----------------------------------------------- |
| `--bg`, `--surface`       | `#ffffff`      | `#0f0f0f`       | Page, masthead, guide, panels                   |
| `--surface-raised`        | `#ffffff`      | `#282828`       | Menus, dialogs, popovers                        |
| `--surface-2`             | `#f2f2f2`      | `#272727`       | Wells: board columns, stat tiles, card hover    |
| `--surface-hover`         | `#e5e5e5`      | `#3f3f3f`       | Opaque 10% step                                 |
| `--fill` / `--fill-hover` | black 5% / 10% | white 10% / 20% | Buttons, chips, hovers; works on any surface    |
| `--border`                | `#e5e5e5`      | `#303030`       | Section rules, panel outlines                   |
| `--border-strong`         | `#cccccc`      | `#3f3f3f`       | Compact triggers, scrollbars                    |
| `--border-control`        | `#8c8c8c`      | `#717171`       | Field boundaries (at least 3:1)                 |
| `--text`                  | `#0f0f0f`      | `#f1f1f1`       | Titles, labels, body                            |
| `--text-2`, `--text-3`    | `#606060`      | `#aaaaaa`       | Metadata. YouTube's lighter third grey fails AA |

### 2.2 Action and state

| Token                        | Light                 | Dark                  | Use                                       |
| ---------------------------- | --------------------- | --------------------- | ----------------------------------------- |
| `--inverse` / `--on-inverse` | `#0f0f0f` / white     | `#f1f1f1` / `#0f0f0f` | Primary button, selected chip             |
| `--accent` / `--accent-text` | `#065fd4` / white     | `#3ea6ff` / `#0f0f0f` | Links, focus, working                     |
| `--accent-soft`              | `#e5e5e5`             | `#333333`             | Selected rows (neutral, despite the name) |
| `--red`                      | `#ff0033`             | `#ff0033`             | Live and unread dots, never text          |
| `--red-strong` / `--on-red`  | `#c30027` / white     | `#ff5c7a` / `#0f0f0f` | Unread and live counts, red text          |
| `--danger` / `--danger-soft` | `#c30027` / `#fde8ec` | `#ff6685` / `#3d1620` | Errors, destructive actions               |
| `--good` / `--good-soft`     | `#0d6e2d` / `#e4f3e8` | `#57c878` / `#13301d` | Done, installed, start                    |
| `--warn` / `--warn-soft`     | `#8a5300` / `#fdf0d5` | `#f2b84b` / `#3a2a0c` | Needs you                                 |
| `--focus`                    | `#065fd4`             | `#3ea6ff`             | Focus ring                                |

`--series-*` and `--heat-*` are for charts only. `--status-*` are the board's card statuses.

### 2.3 Measured contrast (WCAG 2.2 AA, 4.5:1 for text)

Lowest ratio of each pair on the grounds where it is used.

| Pair                                          | Light | Dark |
| --------------------------------------------- | ----- | ---- |
| `--text` on any surface or fill               | 15.2  | 6.8  |
| `--text-2` on page, wells, 10%                | 5.0   | 4.5  |
| `--accent` on page and wells                  | 5.2   | 5.7  |
| `--accent` on `--accent-soft`                 | 4.6   | 4.9  |
| `--warn` on page and `--warn-soft`            | 5.6   | 7.7  |
| `--danger` on page and `--danger-soft`        | 5.4   | 5.3  |
| `--on-red` on `--red-strong`                  | 6.3   | 6.5  |
| `--on-inverse` on `--inverse`                 | 19.2  | 17.0 |
| White initial on an avatar fill (lowest of 8) | 5.1   | 5.1  |

In dark, do not put secondary, blue or red text on `--fill-hover` or `--surface-hover` over a
raised surface: it drops to about 3:1. Use `--text` there.

## 3. Type

`--font-sans`: Roboto, "Segoe UI", system-ui. No network fonts. `--font-mono` for paths, keys and
commands.

| Role                                           | Size / line | Weight                               |
| ---------------------------------------------- | ----------- | ------------------------------------ |
| Page title (`h1`)                              | 20 / 28     | 700                                  |
| Card and section title (`h2`)                  | 16 / 22     | `--weight-medium`                    |
| Sub-heading (`h3`), body, buttons, chips, rows | 14 / 20     | 400, or `--weight-medium` for labels |
| Metadata, badges                               | 12 / 18     | 400 or `--weight-medium`             |
| Rail and phone tab labels                      | 10 / 16     | 400                                  |
| Stat value                                     | 20 / 28     | 700                                  |

`--weight-medium` is 600 because Segoe UI has no 500 and would fall back to regular. Numbers in
tables and counts use `font-variant-numeric: tabular-nums`. Sentence case everywhere.

## 4. Spacing and shape

- A 4px base, used mostly as 8, 12, 16 and 24. Page gutter `--gutter` 24, 12 on phones.
- Radius grows with size: 4 badges (`--radius-sm`), 8 chips and fields (`--radius`), 10 guide
  rows (`--radius-nav`), 12 cards, menus and dialogs (`--radius-lg`), pills for buttons.
- Controls: `--control-h` 36, `--control-h-sm` 32. Icon buttons in the masthead are 40 round.
- Shadows: `--shadow-lg` under menus, dialogs and the drawer. Nothing else casts one.

## 5. Shell and breakpoints

```
masthead 56: [menu][mark ProjectBot]      [ search pill, max 600 ]      [inbox][theme][settings]
rail 72    | page, as wide as the window
```

- **Masthead:** 56 high, no bottom border. The search pill is 40 high with a joined search button. It
  finds bots and projects.
- **Rail:** Bots, Projects, Board, Preview, Marketplace, 72 wide, 64px high, icon over a 10px label. It is the same on
  every page, never changes order and never grows. Terminals are a tab of each project, not a place of
  their own (`docs/DECISIONS.md`, 9).
- **Drawer:** the menu button opens it over any page, with the same entries, the project list (filter,
  sort, Add) and compact plan usage.
- **Phone tab bar:** Bots, Projects, Board, Settings (the owner's choice). Settings leads to Preview and Marketplace.
- **Project head:** one line with the name and what is live. Path, branch, remote and "stop tracking" are on
  Overview.

| Window           | Rail    | Menu button                          |
| ---------------- | ------- | ------------------------------------ |
| 769 and wider    | Rail 72 | Opens the drawer over the page       |
| 768 and narrower | None    | Hidden; the bottom tab bar navigates |

The drawer closes on Esc, a click on the scrim, any navigation, or a change of breakpoint. The
page behind it is `inert`, and Esc or the scrim return focus to the menu button.

**One frame for every page.** A page is as wide as the window, less `--gutter`, on every menu and tab, so its name and its tabs
stand still when you go from one to another. No page has a width of its own. Only prose is held to a readable length
(`.panel > p`), and the chat to `--chat-w`.

**Room is for the content.** Above it there is one row: name, tabs, search and actions (`.one-row`, `.project-head`), 57px on a
wide window. A second row only for chips or for what does not fit. A search box, a switch or a button never has a row to
itself while there is room beside something else. No line that only repeats the page's name in other words. On a phone what
is lit in the bar or the tabs names the page.

**What stays while a page scrolls.** Everything you choose with stays: title, tabs, search, filters and chips, in one
`.sticky-head` as the first thing on the page. What you chose from goes under it. A list inside a tab holds its own head below
that, at `--stuck-top` (`useStuckTop`). The panels inside Bots do the same with their `.panel-header`: name and button in one row,
with the way back in it on a phone. A new tab, chip or search starts its list at the beginning. On a phone the title
scrolls away and only the choosing part stays. What the keyboard goes to needs a `scroll-margin-top`, or it ends under the head.

## 6. Components and states

**Escape in a form** with something written in it says so the first time and closes the second (`lib/keepWriting.ts`, for every
`<dialog>`). Cancel closes at once.

**When ProjectBot has stopped** one bar under the masthead says so (`ServerDown.tsx`). Client code asks the server with `ask` from
`lib/ask.ts`, never `fetch`, and what a page reads by itself does not repeat it (`isNoAnswer`). Repeat a read with
`serialPoll`, never with a timer that only a successful read sets again; a read done once also goes in `onBack`.

**Low windows** (500 px or less, a phone held sideways) get lower bars on every page. What all pages share goes in `styles.css`:
`team.css` is loaded with the bots only, and bars set there would jump between menus.

**A part that fails** while it is drawn says so in its own place, with Try again (`components/Safe.tsx`). Every page, project tab
and chat sits in one, so the menu and the list of bots stay. A new page or tab needs one too.

Every control has default, hover, focus-visible, active or selected, and disabled states.

- **Buttons** (`.btn`): pills, 36 high, grey fill, no border. `.btn-primary` is inverted.
  `.btn-danger` is red text; `.btn-danger-solid` only on a confirm. `.btn-sm` is 32. Terminal pane
  headers keep 24px buttons. Labels are verbs.
- **Icon buttons** (`.icon-round`): 40 round, transparent until hover. Always an accessible name.
- **The robot** (`RobotIcon`, PM-1849) always means Screen Use: in a bot's chat for that bot, in the left menu for the one chosen last.
  It has a grey fill in the chat of the bot it is on for.
- **Chips** (`.filter-chip`, `.work-chip`): 32 high, radius 8, grey fill; selected is inverted.
- **Page tabs** (`.tabs .tab`): 48 high, medium label, 2px underline in the text colour. View
  tabs (`.view-tab`) are the same at 40.
- **Fields** (`.input`, `.textarea`): 36 high, 1px `--border-control`, blue border and ring on
  focus. Labels sit above; a placeholder is never the only label except in search boxes.
- **Choosing a folder** is `FolderBrowser` everywhere: the computer's own window first, then the steps to where
  you are, home and drives, and the folders to open. A long list can be searched. Pasting a path comes last.
- **Menus** (`.dropdown-list`, `.sorter-menu`, `.ctx-menu`, search results): radius 12, 8px
  vertical padding, 40px rows, the selected row filled and checked.
- **What a bot did** (PM-1795): under an answer, a closed pill with the number of steps and, in red, how many failed. It
  stands after "files changed" and looks the same. Its content is loaded when it is opened.
- **A list in a small dialog** (PM-1792): when the dialog has no room for an open `Dropdown`, the list goes above
  everything (the browser's popover layer) on the side with more room. In a dialog with room it stays inside.
- **Dialogs:** native `<dialog>`, radius 12, 24px padding, actions last. Destructive actions use
  `ConfirmDelete`, never `window.confirm`. It stays open and says why when the action fails.
- **Cards:** project cards have no border and take a well on hover. Board cards (`.kcard`,
  `.gcard`) have a 1px outline inside a grey column, no shadow. Stat tiles are wells.
- **Panels** (`.panel`): 1px outline, radius 12, 16px padding.
- **Badges** (`.badge`): 20 high, radius 4. Live session counts are red; needs-input is amber;
  idle is plain.
- **Project avatar:** 24px circle with the initial, colour picked by project id. A 10px corner dot
  says folder missing or scan failed (red), scanning (blue), or tasks being worked on (green).
- **Loading, empty, error:** skeletons for lists, one sentence and one action for empty states,
  `.error-banner` for errors.
- **Brand mark** (`client/public/favicon.svg`): a white robot head with two eyes and an antenna on
  an indigo tile. It reads at 16px on light and dark tab strips. Indigo belongs to the mark only.

## 7. Words, chat and bot list (Bots, and a project's Bots tab)

Say **bot** (who you talk to), **thread** (one conversation with it), **subagent** (what a bot calls
for one job), **terminal** (a CLI you type into yourself) and **AI tool** (Claude Code, Codex and so on). Code
says agent, session and specialist. Project tabs keep one order: Overview, Board, Bots, Terminals,
Files, GitHub. A project opens on Bots.

- **One screen:** Bots in the menu lists every project's bots, grouped by project. A project's Bots tab is the
  same screen with that project's bots only.
- **Threads** share the conversation's header with the bot. The bot itself (24px picture and name) is the
  first tab and holds its main conversation. A side thread gets a tab once it is opened, and closing the tab
  only takes it off the screen. Right-clicking a side thread tab offers rename, close, close others, and archive. "+" starts a thread. "3 threads" opens the list of all of them with state
  and time, and has "Archive finished threads" and "Archived". Threads are never listed on the left.
  Tabs are 32 high (40 on touch), radius 8; the open one has the 10% fill. A red dot says unread.
- **Model:** at the right end of the header, the tool's mark, the model and its effort. It opens a list of
  the tools, the chosen tool's own models and the effort levels of that model. A choice is saved at once.
  On a phone only the mark shows, everything stays in one row, and the list is as wide as the window.
  A login is a list there too, when a tool has several. Backups are in the bot's form.
- **A bot's picture** is one of twelve workshop robots on `client/src/assets/crew.webp`, by its number, in a circle.
  `workshop.webp` is on the first visit only. Both were drawn by an AI model for this app. Nothing else is decorated.
- **Tool marks:** wherever an AI tool is named or chosen, its mark is beside it. In the list a bot wears it
  on its face.
- **Routine steps** form a numbered vertical list. Up, Down and Remove work with a keyboard and on a phone.
  A completed routine shows Last run above the steps, with Done and Skipped on the matching plan. Each task in the expanded diagram has an Edit task button that focuses its field in the form. The condition editor opens below the first task in the diagram and shows a bot picker when an alternate task is present and another bot is available. When both paths share later steps, the editor previews its task and the diagram names its step number. The optional last-line condition appears above the review checkbox for sequences. A waiting routine shows the selected task above the start and stop buttons. Back and Skip ahead preview tasks. The start button states how many tasks it will skip.
- **Bot folders** use native disclosure controls under each project. Pins and bots needing attention stay outside folders. A compact filter row (`All`, `Unread`, and `Needs you` when needed) and an optional text filter sit at the top of the list. Right-clicking a bot or channel row opens its quick actions. On desktop, the sidebar toggle hides or reopens the list.
- **Channel header** shows compact member faces and the channel purpose beside the name on wide windows. Typing `@` at the start of a channel message opens a member picker that switches who receives it.
- **A bot's browser** is a panel at the right of its chat. Under 1500 the list of bots makes room for it, under
  900 it takes the whole place. A `?` button beside Close opens a short control guide (Take over, Click to pause, Esc twice to stop, Sign-ins), dismissed by Esc without stopping the bot. The line at the bottom says whose turn it is and has the one button: "Take
  over" or "Give it back". In the owner's hands the picture has a 2px focus outline. Closed, an open page is
  one line in the chat.
- **A bot's pointer** in that picture is dark with a white edge in both themes, and blue while it acts. The line below names
  the action ("Clicking “Search”"). It is not read aloud: each click would drown everything else.
- **Lists before typing:** what has a known set of answers is a list, never a text box. Models come from
  the tool itself (`server/agents/models.ts`).
- **Bot menu (⋮):** seven short top-level choices with icons (edit, memory, browser, three submenus for This chat, Place and copy, and Project tools, plus a red Delete item at the bottom). Menus (including Files and Preview context menus), folders, panel headings, approval cards, global search matches, channel pickers, Marketplace tabs, Settings tabs and team dialogs use matching 16px icons from `client/src/components/icons.tsx` (or bot avatars where a row names a bot). Add, close and search actions across Projects, Board, Sidebar, Preview, Threads and Inbox reuse those shared icons instead of raw Unicode glyphs.
- **Context menus:** `ContextMenu` supports an optional leading `icon` and a `danger` state (`--danger` text and `--danger-soft` hover) while keeping `aria-label` intact when a subtitle is shown.
- **Rules:** secondary bot-to-bot guardrails sit inside a collapsed "More teamwork rules" section so the main rules list stays easy to scan.
- **Asking the owner:** an approval or a question is a card in the conversation, naming the tool and what it
  wants to do, with the answers as buttons. The list says "Needs you".
- **Held messages:** a message between bots that needs the owner is shown with "Send to …" and "Don't send".
- **Routines:** a list with what, when and the last result; the run's report is in the routine's own thread. A
  run with nothing to tell is one quiet line.
- **Days** are separated by a centred date; times stand beside the names.
- **Subagent calls** are one line in the conversation: name, model used, state. Open it for the job,
  any model that could not do it, and the answer.

- **List rows:** `--agent-row-h` (72) high, a `--avatar-lg` (48) round avatar, then name (14
  medium) over the last message (12, one line, `--text-2`), time at the right. Hover `--fill`,
  selected `--fill-hover`.
- **Unread:** the count or dot is `--red-strong` with `--on-red`; the name turns medium. A screen
  reader hears "3 unread".
- **Chat column:** centred, max `--chat-w` (760), 16px between turns, 4px within one.
- **Owner messages:** a filled bubble (`--surface-2`, radius 12, 8 by 12 padding) aligned right,
  at most 80% wide. No avatar.
- **Agent messages:** plain text at the left with the avatar and name. No bubble.
- **Composer:** a pill (1px `--border-control`, radius 24, 16px text) pinned to the bottom of the
  column, with a 40px send button inside it. When a bot or channel is working and the box is empty,
  it shows a Stop button instead; typing brings Send back. It grows to about six lines, then scrolls. Enter
  sends, Shift+Enter breaks the line; on touch screens Enter breaks and the button sends.
- **Scrolling:** follow new messages only while the reader is at the bottom. When scrolled up, a floating
  button ("Jump to latest" or "New messages") returns to the end. Code and tables
  scroll inside themselves; the column never scrolls sideways.
- **Code blocks:** fenced blocks show a header bar with their language (or "Code") and an always-visible Copy
  code button, and scroll sideways inside themselves. Inline code wears a subtle `--fill` pill.
- **Markdown tables:** chat tables sit inside a rounded `--radius-lg` card with a tinted header, horizontal row dividers only, hover row fill, and `tabular-nums`, scrolling horizontally inside the card.
- **Marketplace Apps browsing:** when at least one app is connected, an `N connected` pill beside `Add custom` filters to connected apps only. Each category heading in the all-apps view includes a `See all (N)` button to jump straight into that category.
- **Files and links:** `LibraryDialog` keeps its height while the filter changes. Title, `FilterChips` and order stay in place, the rows scroll under them by day: a 40px picture or icon, the name, where it is from and who said it, and Show in chat at the end.
- **Vault and Memory:** Vault shows counted filter pills (`All`, `Sign-ins`, `Keys`, `Browsers`) and live search over names, origins, usernames, and environment variable names. Connected tools shows a live filter once four or more tools are connected. Empty Vault, Skills, Tools, Apps, Subagents, Backups, and Team activity panels share a centered empty card (`.empty-card` / `.team-empty-card`) with an icon, one sentence, and a direct action where one applies. `MemoryDialog` includes a collapsed "Import from another AI" section with a copyable export prompt and a multi-line note importer.
- **A list that leads to pages (Settings, AI tools):** a `.tool-row` is one link with the icon, the name over one muted
  line, at most one badge for what it needs, and a chevron. The page starts with a breadcrumb and a head
  (`.tool-crumbs`, `.tool-head`), then panels of `.tool-setting` rows: words left, one control right. A row shows the
  one action it needs now as a button and keeps the rest in its ⋯ menu. A yes or no that counts at once is an
  `input[role='switch']`.
- **Settings panels and tables:** Settings, Projects, and Project Overview panel headings carry matching 16px icons (`.panel-title-icon`), and Settings status badges use compact `.panel-status-pill` pills (`is-on` when active or linked). Branch and commit badges on Projects, Project Overview, and Board cards use `BranchIcon` instead of Unicode glyphs, and preview close buttons use `CloseIcon`. Shared `Dropdown` triggers use `ChevronDownIcon`, and close, navigation, sort, and reorder controls across chat, lightbox, preview, files, sidebar, rankings, and settings use shared icons from `icons.tsx`. Media viewers, preview toggles, and workspace panes share `ImageIcon`, `MaximizeIcon`, `MinimizeIcon`, `PaneIcon`, `PaperclipIcon`, and `ChevronRightIcon`. GitHub Pull Requests, Issues, Routines, Terminals, and empty Workspace panes share `.empty-card` / `.team-empty-card`. Data tables inside `.table-wrap` use the same rounded card frame, tinted header, horizontal dividers, and hover row fill as chat markdown tables.
- **Changes and steps:** under an answer, file changes and step counts sit side by side as disclosure pills
  with rotating chevrons; opening one expands it across the column. Subagent calls and bot relays use the
  same rotating chevron.
- **Approval cards** carry a 3px `--warn` left edge inside the chat so pending decisions stand out from plain
  messages.

## 8. Delivery status

| State     | Colour token                          | Words                                 |
| --------- | ------------------------------------- | ------------------------------------- |
| Waiting   | `--delivery-waiting` (secondary text) | "Waiting"                             |
| Working   | `--delivery-working` (blue)           | "Working"                             |
| Done      | none                                  | Show nothing                          |
| Needs you | `--delivery-needs` (amber)            | "Needs you"                           |
| Failed    | `--delivery-failed` (red)             | "Failed", with the reason and a retry |

Always with words. A dot or spinner may accompany them, never replace them.

## 9. Motion

`--motion-fast` 120ms for hovers, `--motion` 200ms for panels. Animate colour, opacity and
transform only. `prefers-reduced-motion` turns transitions, spinners and pulses off.

## 10. Accessibility

- Text 4.5:1, field boundaries and focus rings 3:1, on every surface where they appear.
- A 2px `--focus` ring on every keyboard stop. Never remove one without replacing it.
- Navigation landmarks are named "Primary" (Home) and "More". Selected items carry `aria-current` or `aria-pressed`, not only a
  fill.
- The header search is a combobox: arrows move, Enter opens, Esc closes and then clears.
- Targets are at least 32px with a pointer and 40 to 44px on touch.
- No horizontal page scroll at 390px.

## 11. Phone (768px and narrower)

- Masthead: mark, name, inbox and theme. No menu button or search.
- Bots shows the list first; a conversation fills the page with a way back.
- Bottom tab bar, 56 high plus the safe area: Bots, Projects, Board, Settings. The active
  tab is `--text` and medium. Preview and Marketplace are two buttons at the top of Settings, which stays active there.
- No sidebar: the Projects page lists the projects.
- Dialogs become bottom sheets. Their actions stay in view at every width, and a new form begins with its first field. Fields use 16px text so iOS does not zoom.
- `PHONE_QUERY` in `client/src/App.tsx`, the CSS breakpoints and this table change
  together.

## 12. Words on screen

Use words a newcomer understands: "bot" and "terminal", not "CLI", "session" or "process"; say what a
number counts. Plain and short. Say what happens, then what to do. Buttons are verbs ("Add project", "Start"). A button that acts on something names it ("Add “garden”"). A menu whose entries are places gives each one a short line that says what it is. A conversation that opened by itself never changes until the owner picks another.
Errors name the cause and the fix. Counts are exact and pluralised. No em dashes, no emoji, no
marketing words. A session is named with its number (`sessionLabel`).

## 13. Owner Pages

`scripts/owner-pages.mjs` (`npm run owner:pages`) builds four pages for the owner: the hub, the
Owner desk, the QA scorecard and Feature parity. They carry a copy of the app's colours in the
script's `TOKENS`. When a colour token here changes, change `TOKENS` in the same unit of work.
Status is always shown as a word, never colour alone.
