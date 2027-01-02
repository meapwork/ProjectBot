# DESIGN.md: ProjectBot

The design source of truth for the client. **ProjectBot's own needs come first.** It should be
dead simple and friendly for someone who has never seen it. The shape follows OpenBot: a slim menu,
the bots on the left, the conversation beside them, threads as tabs in its header. The calm layout, spacing
and states come from YouTube's web app. Both are references, not specifications: where they and our
needs differ, our needs win. No logo, name, character, picture or wording of either is used.

Tokens live in `client/src/styles.css`. Component notes carried over from ProjectManager are in
`docs/DESIGN-INHERITED.md`. Where the two differ, this file wins.

## 1. Principles

Mobile context menus size each row to its wrapped description and stay within the dynamic viewport.
Fields on phones and touch screens use at least 16px text before focus, even with a trackpad connected.
Tapping a field keeps the page at its current scale. Pinch zoom remains available.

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

| Token                     | Light         | Dark         | Use                                |
| ------------------------- | ------------- | ------------ | ---------------------------------- |
| `--bg`                    | `#f7f8fa`     | `#101012`    | Page canvas behind panels and chat |
| `--surface`               | `#ffffff`     | `#161619`    | Masthead, rail, panels, sidebar    |
| `--surface-raised`        | `#ffffff`     | `#1e1e22`    | Menus, dialogs, popovers           |
| `--surface-2`             | `#f1f2f5`     | `#222227`    | Wells, search pill, subtle badges  |
| `--surface-hover`         | `#e6e8ed`     | `#2e2e35`    | Opaque hover step                  |
| `--fill` / `--fill-hover` | slate 4.5%/9% | white 6%/12% | Buttons, chips, hovers             |
| `--border`                | `#e4e6ec`     | `#26262c`    | Section rules, hairline chrome     |
| `--border-strong`         | `#cfd3dc`     | `#36363f`    | Inputs, triggers, popovers         |
| `--border-control`        | `#8b919e`     | `#6e6e7a`    | High-contrast field boundaries     |
| `--text`                  | `#111318`     | `#f3f3f5`    | Titles, labels, body               |
| `--text-2`, `--text-3`    | `#596070`     | `#9d9da8`    | Metadata and secondary text        |

### 2.2 Action and state

| Token                        | Light                 | Dark                  | Use                                       |
| ---------------------------- | --------------------- | --------------------- | ----------------------------------------- |
| `--inverse` / `--on-inverse` | `#14161c` / white     | `#f3f3f5` / `#101012` | Primary button, selected chip             |
| `--accent` / `--accent-text` | `#1a62e0` / white     | `#4ea8ff` / `#101012` | Links, focus, working                     |
| `--accent-soft`              | `#e6e8ee`             | `#2c2c34`             | Selected rows (neutral, despite the name) |
| `--red`                      | `#ff0033`             | `#ff0033`             | Live and unread dots, never text          |
| `--red-strong` / `--on-red`  | `#c61e3c` / white     | `#ff6b86` / `#101012` | Unread and live counts, red text          |
| `--danger` / `--danger-soft` | `#c61e3c` / `#fdebee` | `#ff6b86` / `#3a1822` | Errors, destructive actions               |
| `--good` / `--good-soft`     | `#0f6f31` / `#e6f5ec` | `#4fd17c` / `#143020` | Done, installed, start                    |
| `--warn` / `--warn-soft`     | `#8a5100` / `#fef2d6` | `#f0b649` / `#35280f` | Needs you                                 |
| `--focus`                    | `#1a62e0`             | `#4ea8ff`             | Focus ring                                |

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

Optical system font stack with no network fonts:

- `--font-sans`: `-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI Variable Text', 'Segoe UI', Roboto, system-ui, sans-serif`
- `--font-display`: `-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI Variable Display', 'Segoe UI', Roboto, system-ui, sans-serif`
- `--font-mono`: `'Cascadia Code', 'SF Mono', ui-monospace, Menlo, Consolas, monospace`

| Role                                         | Size / line | Weight                             |
| -------------------------------------------- | ----------- | ---------------------------------- |
| Page title (`h1`)                            | 21 / 28     | `--weight-medium` (600), `-0.02em` |
| Card and section title (`h2`)                | 15.5 / 22   | `--weight-medium` (600), `-0.01em` |
| Sub-heading (`h3`)                           | 13.5 / 20   | `--weight-medium` (600)            |
| Body, buttons, tabs, bot names, tool labels  | 13.5 / 20   | 400, or `--weight-ui` (500)        |
| Chat prose (`.team-text`, `.team-bubble`)    | 14.5 / 22   | 400                                |
| Small buttons, dropdowns, metadata, previews | 12.5 / 18   | 400 or `--weight-ui` (500)         |
| Badges, timestamps                           | 11.5 / 16   | `--weight-ui` (500) or 400         |
| Rail and phone tab labels                    | 10 / 16     | 400                                |
| Stat value                                   | 20 / 28     | 700                                |

Numbers in tables, counts, and timestamps use `font-variant-numeric: tabular-nums`. Inputs stay 16px on phones so iOS never zooms. Sentence case everywhere.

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
that, at `--stuck-top` (`useStuckTop`). The panels inside Bots do the same: single-list panels (Skills, Routines, Subagents) stick
their `.panel-header` (name, button and, on a phone, the way back), and multi-section panels (Vault, Tools) stick one
`.team-sticky-head` covering the title through its filter chips and search box while nested section cards scroll underneath with
normal non-sticky headers. A new tab, chip or search starts its list at the beginning. On a phone the title
scrolls away and only the choosing part stays. What the keyboard goes to needs a `scroll-margin-top` or `scroll-padding-top`, or it ends under the head.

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
- **Where the time goes** in Screen Use settings is local to development builds. Compare finish
  and first action across routes first, then show the stages of each route. Keep the run count,
  median and P90 columns aligned, even on phones. Model calls are counts.
- **Chips** (`.filter-chip`, `.work-chip`): 32 high, radius 8, grey fill; selected is inverted.
- **Page tabs** (`.tabs .tab`): 48 high, medium label, 2px underline in the text colour. View
  tabs (`.view-tab`) are the same at 40.
- **Fields** (`.input`, `.textarea`): 36 high, 1px `--border-control`, blue border and ring on
  focus. Labels sit above; a placeholder is never the only label except in search boxes.
- **Adding projects** updates open project lists as soon as the folders are saved, before the scan finishes.
- **Choosing a folder** is `FolderBrowser` everywhere: the computer's own window first, then the steps to where
  you are, home and drives, and the folders to open. A long list can be searched. Pasting a path comes last.
- **Menus** use inset rounded rows and `--shadow-lg`. Dropdowns and context menus have 4px of
  padding. Rows start at 32px for a pointer and 44px for touch. Allow space for wrapped descriptions.
  Keep a check beside the selection. Size the model list to the rows in view, including when
  Older models is closed. A picker that opens upwards keeps its height while filtering so
  the search field stays put.
- **Command approvals** start at This command only. The scope menu offers this turn and defaults the bot can inherit. Only a persistent choice shows Allow and save. Ask again pauses permission for the turn.
- **Live steps** sit beside Stop in chats and channels (`LiveSteps.tsx`). They stay collapsed by default (the owner's toggle is remembered): while reasoning, the summary row shows a concise plain-text preview of the newest thinking paragraph; while a tool or command runs, it shows a calm fixed action label and step count without dumping command arguments. Opening it reveals up to 40 recent masked thinking and tool steps inside a hairline-bordered capped scrollable viewport, with a `Show error` toggle on failed steps.
- **What a bot did** (PM-1795, PB-2): under an answer, a closed pill with the step count (or "Thought" for thinking-only turns), how many failed in red, and elapsed turn duration. It stands after "files changed" and opens a capped scrollable list of thinking notes and tool steps when opened.
- **Approval cards** (`.team-ask`, PB-5) keep their file paths, long labels, URLs and diff patches inside a `minmax(0, 1fr)` grid track in chat and Inbox so long code lines scroll inside `.patch` without widening the card on 390px screens.
- **A list in a small dialog** (PM-1792): when the dialog has no room for an open `Dropdown`, the list goes above
  everything (the browser's popover layer) on the side with more room. In a dialog with room it stays inside.
  Effort and Account inside the model picker always float above it so the whole list stays visible
  when the picker scrolls. After a selection or Escape, return focus to the field once the list
  has closed. A second Escape closes the model picker and leaves the editor open.
- **Dialogs:** native `<dialog>`, radius 12, 24px padding, actions last. Destructive actions use
  `ConfirmDelete`, never `window.confirm`. It stays open and says why when the action fails.
  **Edit bot** and **New bot** open at the right edge. Their transparent backdrop keeps the chat
  sharp while the form has focus. The header and actions stay in place as the form scrolls.
- **Cards:** project cards have no border and take a well on hover. Board cards (`.kcard`,
  `.gcard`) have a 1px outline inside a grey column, no shadow. Stat tiles are wells.
- **Settings list rows** (`.tool-row`, PB-8, PB-9): hovering or focusing a row shows a `--surface-2`
  fill with a `--border-strong` outline and a chevron that brightens and shifts 2px right, hiding
  adjacent row dividers and keeping link text free of underlines. Link buttons (`.btn`, `.tab`)
  likewise stay free of underlines on hover.
- **Settings tabs and General section:** Settings keeps its sticky top tab bar across all widths in logical order (`General`, `AI tools & usage`, `Access`, `Boards`, `Project checks`, `Backups`, `Shortcuts`), with **General** first. **General** groups **Appearance** (Theme, Chat text size: Small, Medium or Large, per device) and **Input** (Check spelling while typing, Send message with Ctrl+Enter) into calm hairline-divided inset cards (`.settings-card` / `.settings-row`). Direct links to tools, limits, usage (`#usage`, `?tab=usage`), and shortcuts (`#keyboard-shortcuts`) open their matching tab.
- **Settings layout.** On desktop, keep the top inset inside the sticky header so a restored
  scroll position leaves the title and tabs in place. Use the same two columns for General
  and the provider overview. Let the columns stack when the window narrows.
- **AI tools & usage** starts with **Models & backups**. The scope picker starts at **All projects**
  and marks projects with custom choices. Bots and Subagents each show a first choice, effort,
  backup count and early switch point. Show their source as **Inherited**, **Same as bots**
  or **Custom**. Open one ordered list at a time. **Add a backup** waits for a model pick.
  Keep **Use for all bots and subagents** above the list and confirm which choices it replaces.
  Project rules and Subagents use the same editor. The tool list and the usage
  report sit side by side when each has room for 440px. They stack on phones. Tool permissions
  and bot command approvals follow the same rule, as do Screen Use and Fast control.
  Keep inherited tool permissions folded and let each permission description wrap in its menu.
  A tool shows the next login's limits. **All logins** replaces those meters with each
  login's readings and reset times. Keep that switch in reach on long lists.
  Keep the word **used** beside each percentage. In a narrow row stack two bars.
  A single bar sits under its label so longer names like **Monthly** still fit.
  **View breakdown** opens the report table. In a narrow panel each row shows its own
  column labels so names and totals fit without scrolling sideways.
- **Panels** (`.panel`): 1px outline, radius 12, 16px padding.
- **Badges** (`.badge`): 20 high, radius 4. Live session counts are red; needs-input is amber;
  idle is plain.
- **Project drawer:** an 8px dot precedes every project name. Gray means idle, green means tasks in
  progress or review, blue means scanning and red means a missing folder or a failed scan.
- **Loading, empty, error:** skeletons for lists, one sentence and one action for empty states,
  `.error-banner` for errors.
- **Opening a computer on the web.** Keep the loading screen in place while the browser recovers
  a missed page. Show the connection dot with the app. If the page still fails, offer **Try again**
  and **Go to your account** on the same screen.
- **Brand mark** (`client/public/favicon.svg`): a white robot head with two eyes and an antenna on
  an indigo tile. It reads at 16px on light and dark tab strips. Indigo belongs to the mark only.

## 7. Words, chat and bot list (Bots, and a project's Bots tab)

Say **bot** (who you talk to), **thread** (one conversation with it), **subagent** (what a bot calls
for one job), **terminal** (a CLI you type into yourself) and **AI tool** (Claude Code, Codex and so on). Code
says agent, session and specialist. Project tabs keep one order: Overview, Board, Bots, Terminals,
Files, GitHub. A project opens on Bots.

- **One screen:** Bots in the menu lists every project's bots, grouped by project. A project's Bots tab is the
  same screen with that project's bots only.
  Ctrl+↑ and Ctrl+↓ move through visible bot rows in order and wrap at either end.
- **Threads** share the conversation's header with the bot. The bot itself (24px picture and name) is the
  first tab and holds its main conversation. A side thread gets a tab once it is opened, and closing the tab
  only takes it off the screen. Right-clicking a side thread tab offers rename, close, close others, and archive. "+" starts a thread. "3 threads" opens the list of all of them with state
  and time, and has "Archive finished threads" and "Archived". Threads are never listed on the left.
  Tabs are 32 high (40 on touch), radius 8; the open one has the 10% fill. A red dot says unread.
- **Model.** Keep the tool mark, model, effort and login on one line. Reserve space for a thread tab,
  New thread and the thread count. Shorten the label from the end and keep the full choice in the
  button's title and accessible name. A narrow split view or phone shows just the mark and chevron.
  On a phone, leave 8px on either side of the open picker. The thread button can drop its picture
  and chevron to make room for the name when other shortcuts appear.
  Long model names in the list wrap on touch screens. The list fits the search field's width and shrinks with
  the chat when the keyboard opens. Check the list itself for sideways scrolling with Older models open.
  A login is a list there too, when a tool has several. When a backup takes over, open the
  picker on the same tool, checked model, effort and login as the header. Keep the reason in
  the button's title. Show the saved order under **Backups and more**.
- **Runs on (`TargetList`):** one grouped card list where each row opens the two-column `ModelMenu` (provider rail, grouped model list, Effort, and Account) so four separate dropdowns are replaced by one trigger. When backups exist, each row pairs a numbered rank badge (inverted on First choice) with icon-only Move up, Move down, and Remove actions. `Add a backup` sits as the full-width footer row.
- **Collapsible dialog sections and routine step cards:** secondary sections inside bot and rule dialogs (`.team-more`) use bordered surface cards with a rotating `ChevronRightIcon` and an optional right-aligned status caption (`Custom`, `Project rules`, role/backup threshold). Multi-step routine editors (`.routine-step-card`) reuse the numbered rank badge and icon-only Move up, Move down, and Remove actions, and weekday schedules render as toggle pill chips (`.routine-days.is-pills`).
- **A bot's picture** is a circular portrait. The twelve painted anime chibis wear workshop hats.
  Keep their order in the four by three sheet `client/src/assets/crew-chibi.webp` and in `PORTRAITS`.
  The kettle is number zero. Each portrait sits on its own saturated background colour, unlike the
  next, so the twelve tell apart at a glance even at avatar size. An upload takes priority over a
  saved number. Older bots with neither keep the picture assigned by their ID. The first visit
  still uses `workshop.webp`.
- **Appearance** shows the current portrait, its name and any accent in New bot and Edit bot.
  Customize opens four portraits per row with a ring and check on the selection. Each portrait
  and colour has a name. Portrait and accent correspond one to one (`PORTRAITS` and
  `PORTRAIT_ACCENTS`): picking either selects the other. The twelve accent swatches are Grok
  Bot's exact palette, in its order: Black `#000000`, Brown `#a06b39`, Red `#fb2b3e`,
  Orange `#fd690f`, Amber `#f59312`, Yellow `#ffd400`, Green `#14c16f`, Teal `#13b7a2`,
  Blue `#1e86fc`, Purple `#8f59f9`, Pink `#f93498`, Grey `#959595`. Saved bots that used an
  older preset move to the closest swatch of this palette once, by migration. A custom colour
  is still allowed beside them. New bot offers the first unused portrait
  in its project when possible. The Marketplace carries the preview into the form. Save keeps the
  picture shown there.
- **Phone Bots** puts Search at the right end of the filter row, below New bot.
  It opens a 16px field. Clear keeps focus in the field and Close returns focus to Search.
  When the window is 400px tall or less, the field takes the place of the heading.
  The bottom navigation stays visible.
- **Pinned bots** appear once in a horizontal row above the project groups, even with a single pin.
  Each shortcut keeps the tool mark, current state and unread count. Search and filters show
  matching bots as full rows. The keyboard follows the same order as the list.
- **Phone chat** puts the bot name and thread count or current thread title in one button. The activity above the composer stays in reach while the messages scroll. Tap it for a Thinking sheet with recent public updates and tool activity in order. Show error expands a failed tool's masked output. The task list can collapse while its count keeps updating.
- **Remote project menus** label Tools and Vault with “Manage on your computer”. Direct links give
  directions and a Show bots button. A key request stays visible and can still be dismissed.
- **Opening a computer** shows the current step in the sign-in card. Keep a way back to the account visible.
  A timeout gives Try again the full row. During a reconnect, the status gets a line above the app so it keeps the composer clear.
- **Plan limits** opens from the phone list header. The short window is the inner ring. The longer window is outside it. The sheet gives every reading a text label and bars show allowance left. A tick marks the fraction of time left. The close button and Escape do the same thing as swiping the heading down.
- **Tool marks:** wherever an AI tool is named or chosen, its mark is beside it. In the list a bot wears it
  on its face.
- **Routine steps** form a numbered vertical list. Up, Down and Remove work with a keyboard and on a phone.
  A completed routine shows Last run above the steps, with Done and Skipped on the matching plan. Each task in the expanded diagram has an Edit task button that focuses its field in the form. The condition editor opens below the first task in the diagram and shows a bot picker when an alternate task is present and another bot is available. When both paths share later steps, the editor previews its task and the diagram names its step number. The optional last-line condition appears above the review checkbox for sequences. A waiting routine shows the selected task above the start and stop buttons. Back and Skip ahead preview tasks. The start button states how many tasks it will skip.
- **Bot folders** use native disclosure controls under each project. Pins and bots needing attention stay outside folders. A compact filter row (`All`, `Unread`, and `Needs you` when needed) and an optional text filter sit at the top of the list. Right-clicking a bot or channel row opens its quick actions. On desktop, the sidebar toggle hides or reopens the list.
- **Channel header** shows compact member faces and the channel purpose beside the name on wide windows. Typing `@` at the start of a channel message opens a member picker that switches who receives it.
- **A bot's browser** opens to the right of its chat. Below 1500px the bot list makes room for it.
  Below 900px the browser fills the workspace. The help button beside Close explains pausing,
  stopping, tabs and sign-ins. Esc closes the guide. The bottom row says who has control and
  offers **Take over** or **Give it back**. The owner's page gets a 2px focus outline.
- **Browser tabs** use the same strip in Preview and chat. Keep the active tab in view when
  the strip shrinks or the order changes. The arrow beside New tab opens a list with the
  current page ticked and a way to reach its actions on a phone. With one tab it opens the
  actions directly. Show the count in place of the plus at the limit. Bot tabs keep a dot in
  the bot's colour, a tint on the selected tab and a short title beside each pin. Show the
  profile beside the strip. While a bot has control, the arrow keys can read the tab titles
  without switching pages.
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

- **List rows:** `--agent-row-h` (60) high, a `--avatar-lg` (48) round avatar, then name (14
  medium) over the last message (12, one line, `--text-2`), time at the right. Hover `--fill`,
  selected `--accent-soft`. On a phone, rows are 68px high with 56px avatars. Sticky project
  headings are 32px high for a mouse and 40px for touch. Leave 4px between project groups.
  The small tool mark follows the running conversation, including
  a backup. Before a session starts it shows the thread's choice or the bot's first model.
  While a bot works, give the latest public action the second line. Replace the timestamp
  with the step count and elapsed time. Keep tool arguments and thinking text in the chat.
- **Unread:** the count or dot is `--red-strong` with `--on-red`; the name turns medium. A screen
  reader hears "3 unread".
- **Message actions.** Hover or focus shows React, Reply and More. On touch screens More
  includes all three choices in one menu. A pin and a chosen reaction stay beside the message.
  Six labelled icons fit in one row. Reply shows a removable preview above the box and
  a link to the original in the sent bubble.
- **Pinned messages** opens a sheet on phones and a centred dialog on desktop. Each row shows
  the author, thread, time and up to three lines of text. The pin stays visible when selected.
  Opening a row highlights just the selected message or answer.
- **Chat column:** centred, max `--chat-w` (760), 16px between turns, 4px within one.
- **Owner messages:** a filled bubble (`--surface-2`, radius 20, 12 by 16 padding) aligned right,
  at most 80% wide. No avatar. In a chat with a coloured bot, the bubble and the round send
  button take the bot's colour (`--bot-accent`). Choose the more legible of black and white for
  text, links and the send arrow, then shift the accent's lightness the short way until the text
  reaches 7:1 (`readableAccent`), so every preset and custom colour keeps its hue and stays easy
  to read in both themes. Shade a quote away from its text colour. Tables inside keep the theme
  surface and theme text.
- **Agent messages:** a borderless filled bubble (`--surface-2`, radius 20, 12 by 16 padding) at
  the left with the avatar beside it and the bot's name and time inside the top of the bubble,
  as in Grok Bot. No border, no shadow.
  Keep each public reply beside the message it answers. New text starts below the follow-up.
  Only the unfinished message changes while the bot writes.
- **Composer:** a pill (1px `--border-control`, radius 24, 16px text) pinned to the bottom of the
  column, with a 40px send button inside it. When a bot or channel is working and the box is empty,
  the composer shows a single red Stop button. Typing brings Send back. Leave 8px between Voice, Stop and Send.
  The box grows to about six lines, then scrolls. Enter
  sends, Shift+Enter breaks the line (or Ctrl+Enter / Cmd+Enter sends when switched on under Settings, General). On touch screens Enter breaks the line and the button sends.
  A follow-up joins the current turn where possible. Show one waiting count and a Cancel button with a close icon for each message that can still be withdrawn.
- **Scrolling:** follow new messages only while the reader is at the bottom. When scrolled up, a floating
  button ("Jump to latest" or "New messages") returns to the end. Code and tables
  scroll inside themselves; the column never scrolls sideways.
- **Code blocks:** fenced blocks show a header bar with their language (or "Code") and an always-visible Copy
  code button, and scroll sideways inside themselves. Inline code wears a subtle `--fill` pill.
- **Markdown tables:** chat tables sit inside a rounded `--radius-lg` card with a tinted header, horizontal row dividers only, hover row fill, and `tabular-nums`, scrolling horizontally inside the card.
- **Marketplace Apps browsing:** when at least one app is connected, an `N connected` pill beside `Add custom` filters to connected apps only. Each category heading in the all-apps view includes a `See all (N)` button to jump straight into that category.
- **Files and links:** `LibraryDialog` keeps its height while the filter changes. Title, `FilterChips` and order stay in place, the rows scroll under them by day: a 40px picture or icon, the name, where it is from and who said it, and Show in chat at the end.
- **Vault and Memory:** Vault shows counted filter pills (`All`, `Sign-ins`, `Keys`, `Browsers`) and live search over names, origins, usernames, and environment variable names. Connected tools shows a live filter once four or more tools are connected. Empty Vault, Skills, Tools, Apps, Subagents, Backups, and Team activity panels share a centered empty card (`.empty-card` / `.team-empty-card`) with an icon, one sentence, and a direct action where one applies. `MemoryDialog` includes a collapsed "Import from another AI" section with a copyable export prompt and a multi-line note importer.
- **Tool list.** `ToolList` groups connected tools first and missing tools last. Search appears
  at eight tools. A `.tool-row` is one link with the icon, the name over one muted
  line, at most one badge for what it needs, and a chevron. The page starts with a breadcrumb and a head
  (`.tool-crumbs`, `.tool-head`), then panels of `.tool-setting` rows: words left, one control right. A row shows the
  one action it needs now as a button and keeps the rest in its ⋯ menu. A yes or no that counts at once is an
  `input[role='switch']`.
- **Account sign-in.** The local dialog offers a name for a new login or key. For the computer's
  login, say that signing in affects the terminal. While the CLI waits, offer Cancel and Finish later.
  Keep Continue sign-in on the account row. Show Account saved only after verification.
  Keep Signed in visible while the first plan reading is pending or unavailable. A Google
  verification request has its own status and a Check it now button on this computer.
- **Account pools.** Keep the strategy beside its explanation under the pool switch. Next marks
  the automatic choice for new work. First choice marks a manual preference. An excluded login
  keeps its plan tags and a Not in pool badge. Its menu lets the owner put it back.
  Count only signed-in members in Settings and the model menu. Reflect a switch immediately and
  restore its saved value if the write fails. Let long workspace names wrap beside the plan.
  In the Account list, use the project drawer's 8px dots. Green means every current plan
  window has room. Gray covers an empty or unconfirmed window. Give the dot a text label
  and leave the Pool and billed API key rows unmarked.
  Use the login's name, address or number throughout. Keep the selection visible during a refresh.
  Show the terminal login when available or pinned. Only a pool gets a separate automatic choice.
  Two accounts can share an email address. Show each one's workspace without a duplicate warning.
  Show the plan and workspace once. If the saved label ends with the same plan and a number,
  use the short name beside the tags. In a notice, put the workspace in parentheses after the plan.
  Choosing a login narrows the list to that login.
  Show the first models as they arrive and tell the owner when other logins are still being checked.
- **Removing a login.** Explain what happens to saved choices in the confirmation. Leave errors
  in the dialog. While work finishes, show the wait on the row and offer Cancel removal in its
  local menu. Keep it out of the pool count.
- **Settings panels and tables:** Settings, Projects, and Project Overview panel headings carry matching 16px icons (`.panel-title-icon`), and Settings status badges use compact `.panel-status-pill` pills (`is-on` when active or linked). Provider and model marks (`ProviderIcon`) lead every model picker option (`ModelDropdown`), backup and limit notices, subagent run attempts, usage chart legends and tooltips, card dispatch pickers, and tool environment panels. `ModelMenu` uses a two-column OpenBot-style layout with a vertical provider icon rail, provider status header, grouped effort variants (such as Antigravity models), compact radio rows, a collapsible `Older models` disclosure, and inline Effort and Account footer dropdowns. Branch and commit badges on Projects, Project Overview, and Board cards use `BranchIcon` instead of Unicode glyphs, and preview close buttons use `CloseIcon`. Shared `Dropdown` triggers use `ChevronDownIcon`, and close, navigation, sort, and reorder controls across chat, lightbox, preview, files, sidebar, rankings, and settings use shared icons from `icons.tsx`. Media viewers, preview toggles, and workspace panes share `ImageIcon`, `MaximizeIcon`, `MinimizeIcon`, `PaneIcon`, `PaperclipIcon`, and `ChevronRightIcon`. GitHub Pull Requests, Issues, Routines, Terminals, and empty Workspace panes share `.empty-card` / `.team-empty-card`. Data tables inside `.table-wrap` use the same rounded card frame, tinted header, horizontal dividers, and hover row fill as chat markdown tables.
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

In a direct chat, show one status after the last message of a failed or stopped turn.
When several messages went together, put their count on Retry. Keep each message and any
partial reply visible. A deliberate Stop stays neutral.
After an interruption that needs the owner, name what restarted and offer one neutral
**Resume** action for the turn. Keep suggestions on their own line above the composer.
The red square in the composer stops the turn, or all bots in a channel. The activity row
keeps the progress details. A running subagent has its own labelled Stop button.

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
