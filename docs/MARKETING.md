# Marketing notes

Draft. Ideas the owner asked to keep, not a schedule. Nothing here is committed scope until it stands in `ROADMAP.md`.
Posting anything is the owner's: it goes out from the owner's own accounts.

## What we have to show

- The first page of projectbot.me, with an app to try that answers presses (`docs/WEB-APP.md`).
- Screen Use: a bot works the programs on the screen while a small robot shows where it is (`docs/DESKTOP.md`).
- The board, where cards move by themselves as bots commit, branch and open pull requests.
- A computer opened from a phone through the account.

## Video ideas

### Bots carry the cards (seen on 28 December 2026)

A post by the maker of Zoes, another board for coding agents, had 63,000 views in a day with a 16 second clip and one
line of text ("software factory"). What the clip does:

- It shows the real board, four columns from to do to merged, filling the whole frame. No voice, no captions.
- Every agent is a small round character in its own colour with one thing that tells it apart: sunglasses, a crown, a
  cap. The one that reviews holds a magnifying glass, the one that builds a hammer.
- The characters fly over the board, pick a card up and carry it to the next column. A card that reaches the last
  column gets confetti.
- Cards show work going on: a bar that fills, lines added and removed, the file being edited.
- Half way through, the same scene switches from dark to light. One cut shows both looks.
- The side list names each agent with what it is doing, so the eye can match a character to a line.

What ProjectBot can take from it, without copying its characters:

1. **The robot is already ours.** The app's mark is a robot and Screen Use has one on the screen. Give each bot of a
   team that robot in the bot's own colour, with one sign for its role, and let them carry cards on our board.
2. **Make it true first.** Cards on our board really move when a bot commits or opens a pull request. A watch mode of
   the board that draws the bot at the card it is working on would be a feature and the video at once. Record the real
   app, never a mock-up of it.
3. **One idea per clip, 15 to 20 seconds, no sound needed.** Clips to make:
   - Bots carry cards from to do to done, with a cut from dark to light.
   - "Say it. Watch it happen.": one sentence spoken, the robot fills a spreadsheet (Screen Use).
   - A routine runs at its hour: the clock turns, three steps tick, the result lands in a thread.
   - The phone: sign in, press Open, the same board in the hand.
   - Handing over: one bot runs out of its login's allowance, the next one picks the card up.
4. **One line of text with it.** A claim somebody can repeat, such as "a team for your computer", not a feature list.
5. **Where it goes.** The first page of the site above the app to try, the README, and short posts.

## How a clip would be made

- Record the app in a browser of a fixed size with made-up projects and bots, driven by a script, so that a clip can be
  made again after the look changes. The scripts that walk the app for checks already drive a browser this way.
- Keep real names, real addresses and real project folders out of every frame.
- The characters for bots need a drawing of their own. Nothing is taken from the clip above.
- **Bob for the characters and for rendered clips** (the owner's pointer, 29 December 2026:
  [bndrwe/bob](https://github.com/bndrwe/bob), MIT). A 3D modelling and rendering program made to be driven by a coding
  agent: the agent writes a short script, Bob answers with checks it can read, and gives back pictures, a looping GIF or
  video, and models as GLB and other formats. It has moving characters (skeletons, walk cycles), a camera orbit, a
  photo-like renderer and a fast one, and it is one small program for Windows, macOS and Linux with an MCP server.
  What it could make for us: the robot in each bot's colour as a 3D model, turning or walking for a clip's opening
  seconds, stills for the site, and a model the watch mode of the board could show. It is not installed here yet:
  downloading it waits for the owner's yes.

## The site: what other pages do well

Looked at for the first page of projectbot.me. Nothing is copied: these are ways of arranging a page.

### Device MCP (devicemcp.ai, the owner's pointer, 29 December 2026)

- **The first screen is a scene that plays by itself.** On a coloured panel, a terminal with a coding agent stands
  beside the product's window. A sentence is typed in the terminal and the product answers at once. The visitor sees
  cause and effect without pressing anything. Ours waits for a press: let it play one round by itself and stop at the
  first touch.
- **A switch above the scene** (iPhone, iPad, Android, watch) swaps the scene. Ours could switch between bots, board,
  routine and Screen Use in the same place.
- **The button names the visitor's system** ("Download for Mac") with "Other platforms" beside it, and the one line
  that installs it underneath, with a button to copy it. For us once the native app can be downloaded. The site's
  pages run no script, so the Worker would choose the name from the browser's own header.
- **A strip of the tools it works with**, each with its mark: "Works with the agents you already use". Ours, in the
  owner's order: Claude Code, Codex, Antigravity, Grok, OpenCode.
- **A headline in two sizes.** One short claim in a large serif face, a second line in grey with two words in black.
  Body text stays plain sans-serif. Our headline is one weight throughout.
- **A dark band with tabs of things to ask for** ("Draw a picture", "Fix a crash", "Test sign-up"). Each tab replays
  its own short session. Then three cards that say what it sees, how much it can do and that you stay in charge.
- **Proof of care near the end**: an audit badge with one sentence. Ours would be what is true of us: runs on your
  computer, the site passes sealed bytes, opening is off until turned on.
- A small pill above the headline for one piece of news, and "What's new" as a quiet link under the button.

### Zoes (zoes.dev, read in its repository)

- Headline, one sentence that names the tools, a download button that knows the system, then "Watch video".
- A page for each better-known app it can replace, how-to posts, and a file that tells AI search what the app is.
- One sentence per change, written for people, reused for the release, the update and a "What is new" card in the
  app.

## Not decided

- Whether the watch mode of the board is built as a feature. It is recorded as planned in the owner pages
  ("Learned from others"), without a card.
- Which clip comes first, and where the owner wants to post.
