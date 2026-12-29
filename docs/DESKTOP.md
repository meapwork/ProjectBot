# Screen Use: apps on this computer

A bot can use the programs on the owner's Windows computer, beside its own browser (`docs/BROWSER.md`). The owner speaks or
writes to it from any app, sees what it does, and stops it. It never talks: its answers and questions come on the
screen. It is off until the owner turns it on for a project or a bot. Opt-in fast control (`desktop_drive`) is in
`docs/REALTIME.md`.

## Using it

1. In **Settings, AI tools, Screen Use**, choose the bot and press **Turn on**. That shows the icon, fetches voice (111 MB,
   once) and lets that bot use the screen. It shows only on the computer that runs ProjectBot, and only on Windows.
   The quick way: press the **robot** at the top of a bot's chat, or **Screen Use** in the left menu for the bot chosen last
   (`ScreenUseButton.tsx`). One press chooses the bot, lets it use the screen, shows the robot and starts listening. A bot that
   may only read has no such button.
2. For a whole project, or for a bot without the icon, set **Screen Use** to **On** in what the bots may do. The
   project's rules hold for every bot without rules of its own.
3. Press the shortcut or the robot and say what you want. A short pause sends it, and the robot goes on listening: say
   the next thing at any time, also while the bot works. That stops what it does and has it go on from there. **Esc**
   takes back the sentence you are in. Press again to end the listening. It also ends after a minute in which nobody
   speaks and no bot works. To type instead, right-click the robot.
4. The robot stays quiet about its work. When what you wanted can be seen on the screen, it only says **Done** under itself
   for a moment. An answer to a question, a problem or a question of its own comes as a black bubble, and goes by
   itself. Questions can be answered by voice, by a press or by typing. The chat keeps everything, but nobody has to open it.
5. The round button beside the word, the word "stop", **Stop** in the chat, or **Esc twice** in any program ends the work.
   With no work to stop, the button and the word end the listening.

| Screen Use | What it means                                                                           |
| ---------- | --------------------------------------------------------------------------------------- |
| Off        | No apps                                                                                 |
| On         | Whatever is on the screen, with no question and nothing left out (the owner's decision) |

A bot that was set to **On, but ask me for each app** keeps that, and only there the choice is still shown: one yes for one
app and one task, a question before what sends, pays or deletes, and never a browser, a folder window, a terminal, a password
manager or a password field. A yes ends with Stop, with your next message once the bot has finished, and after 15
minutes without use.

## How it works

| File                                                | What it does                                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `scripts/desktop-helper.cs`                         | The Windows side: lists windows, reads one, presses, types, takes its picture, watches for Esc |
| `server/desktop/helper.ts`                          | Builds that program, starts it and talks to it, one line of JSON each way                      |
| `server/desktop/apps.ts`                            | What an app is, and which ones are left out where each app is asked for                        |
| `server/desktop/service.ts`                         | What is allowed, the questions, Stop, one bot at a time, and what the bot is told              |
| `server/desktop/tools.ts`                           | The `desktop_*` tools                                                                          |
| `server/desktop/routes.ts`                          | The owner's answer, on this computer only                                                      |
| `scripts/desktop-icon.cs`                           | The robot, the word under it, the bubble, and the card for questions and typing                |
| `server/desktop/icon.ts`                            | Starts the icon, says what it shows, and does what is pressed there                            |
| `scripts/desktop-voice.cs`                          | Listens sentence by sentence and writes each down                                              |
| `server/desktop/plain.ts`                           | Knows the requests that need no bot                                                            |
| `server/desktop/voice.ts`                           | Fetches the speech model, and starts that program for as long as it listens                    |
| `DesktopCard` in `client/src/team/Conversation.tsx` | The question in the chat                                                                       |

- **No download and no binary in the repo.** Windows has a C# compiler of its own (`csc.exe` of .NET Framework 4). The
  helper is built with it at first use, into `data/desktop-helper`, in under a second. Its name carries the hash of its
  source, so a new version is built when the source changes. That compiler knows C# 5 only: no `$""`, no `?.`.
- **Words before pictures.** The helper reads the window through UI Automation, the interface screen readers use. The
  bot gets lines such as `- [31] button "Equals"`, and after an action only the lines that changed. A picture is for what
  has no words, such as a drawing.
- **The number stands before the name.** With it behind the name a small model took it for that of the next line, and
  typed 266 × 7 for 48 × 7. The bot is also told to prefer the words.
- **Pressing without the mouse.** Most controls can be asked to press themselves (Invoke, Toggle, Select, Expand). That
  needs neither the mouse nor the front, so the owner can go on in another app. Only what cannot be asked is clicked, and
  then the pointer goes back to where it was.
- **The next press waits for the last.** In `desktop_steps` the app looks for the first sign of what a press did, for at
  most 0.2 seconds, before it goes on. Calculator once lost a key without that. When the window changes, the next
  step can use that reading. It still checks the window, process and control before acting. A window switch discards
  the reading. If the app did not show a change, a named step reads again.
- **Esc twice** comes from Windows' raw input, which hands over each key with its time. Looking at the key every 15
  milliseconds missed short taps on a busy computer. It is on only while a bot works, looks at nothing but Esc, and holds no
  key back. A helper that had to be started again is told to look for it at once.
- **The whole screen**, with On only. `desktop_look` can take the whole screen, or a part of it larger, and
  `desktop_click_at` then clicks, double-clicks, right-clicks, hovers or drags anywhere on it. `desktop_key` takes every
  key and combination, and `desktop_type` without a field types where the cursor is. When a key leads to another window, the
  bot goes on in that one. With several screens it gets the one with the window in front, or the one it asks for.
- **What an app is.** Its package, or else the full path of its program. Windows shows store apps inside a window of
  `ApplicationFrameHost`, so the program inside counts.
- **Not twice.** An app that was started and shows no window yet is not started again for two minutes; a further
  `desktop_open` only waits.
- **Ready early.** The helper and the bot's AI tool start when the owner begins to write or speak to such a bot.
- **Gone when idle.** The helper ends a minute after a bot last needed it.

### The icon

- **Three programs, and only the smallest one stays.** The icon is plain Windows calls without a toolkit, and does nothing
  by the clock. The helper is there only while it works. The voice program stays loaded, with the microphone closed, until
  half an hour after it was last used: its model takes seconds to load.
- **No port and no token.** The icon and the app talk over the icon's own input and output. When the app ends, that
  closes, and the icon goes too.
- **It comes back** when it ends by itself, and stays away after three times in a minute. Settings then says so.
- **It decides nothing.** It sends back the id of the question it shows, and the app checks that it is still open.
- **The bubble lets clicks through** to what lies below it, so it is never in the way of the owner or of a bot. It stays
  as long as it takes to read, and longer while the pointer is on it.
- **Letters are drawn four times as large and made small again**, in Segoe UI Variable. Windows' own drawing for small
  programs bends them to whole pixels, which looked coarse.
- **What is said during work is done instead of it** (`now` in `server/team/service.ts`), but only when that work was asked
  for at the robot too. Work from the chat goes on, and the sentence waits for it.
- **Only what is worth reading.** The bubble never shows what a bot writes while it works. With each message from the robot
  the bot hears that its answer pops up over the owner's work, so it gives one only when the owner needs it, and in one
  short sentence. "Done" shows no bubble, and "…" means that it was not meant and shows nothing (`AT_ROBOT` in `icon.ts`).
- **A question never takes the keyboard**, and clicks on it count only after 0.7 seconds, so a click that was meant for
  something else does not answer it. An app or a press is allowed by hand, never by voice.
- **A shortcut that another program has** is said in Settings. Until the owner chooses one, the first free one is taken.

- **Something to say first.** Once the icon, voice and a bot with On are ready, a card shows the shortcut and one harmless
  sentence for Calculator. It comes by itself once, and again with **Try it** in Settings. No bot starts before it is said.
- **"This" is known.** When the owner begins a sentence, the app looks which window is in front. A bot with On gets the name
  of the app and the title of the window beside the message.

### Speed

Most of the time between a sentence and what it does was waiting: for the pause, for a CLI to start, and for one trip to the
model for each step. So:

- **Plain requests need no bot** (`plain.ts`). "Open Calculator", "scroll down", "copy that", "go back", "press Enter", "click
  Save" are done by ProjectBot at once, when the whole sentence is nothing else, no bot is at work, and exactly one app or
  control has that name. Everything else goes to the bot, which is told what was done without it.
- **An app opens while the sentence goes on.** "Open Calculator and" is enough. Its first reading goes straight into
  the bot's message. For "Open Calculator" alone, the window can come to the front without reading its controls.
- **A plain scroll uses the centre of the window.** Windows checks what covers the spot after the owner has stopped
  typing or moving the mouse. It can scroll without reading the controls (PM-1902). A scroll meant for one list still
  uses that list. A switch skips looking up keyboard focus. Keys that need a check still get it.
- **Opening, switching and scrolling happen in the pause** (`atPause` in `icon.ts`), before it is sure that the sentence is over, when
  what was said so far sounds complete and is nothing else. In 10 recorded requests that was 274 ms after the last word, and
  the end of the sentence 544 ms. Whoever goes on talking has lost nothing: the bot gets the whole sentence and is told
  what was done. A press, a key or typing never comes early.
  If the owner continues, the bot gets the window after the scroll or switch. An app already opened stays open
  without a second request (PM-1904). Stop, turning the icon off, changing bots or a newer request cancels any
  message still waiting for the window.
- **The window goes along with the request.** What is in the window in front (up to 4,000 characters) and the titles of up to
  12 others are read while the owner speaks. The bot can begin with the first step and need not look first.
  Waking the desktop helper starts it without listing windows (PM-1909).
  Opening the microphone collects app names. When speech starts, one window list and one control reading supply
  both the bot and the voice recogniser (PM-1906). They refer to the window at the start of the sentence even if
  focus changes. An older reading cannot replace the names for a newer sentence.
  If the controls are still missing 1.5 seconds after the words arrive, the message includes the app and title
  when available (PM-1912). The bot is told to look first. A switch discards the previous title. A late reading
  sends no second message. An app opened while the owner speaks keeps its own three-second limit.
- **A quick model in a thread of its own.** With a bot on Claude, what is said at the robot goes to Haiku with low effort, in a
  thread called Screen Use. The bot's chat and model stay as they are. Settings, Speed, changes that. Other tools use the
  bot's own model.
- **Several clicks and drags in one call** (`click` in `desktop_steps`), all by the picture from before the first. A click by an
  old picture is refused with the new one, which saves a trip.
- **Open and act in one call.** When the bot knows the app and control names, it can start `desktop_steps` with
  `{"do":"open","app":"Calculator"}` and go straight on to `{"do":"press","name":"Four"}` and the other
  presses. This saves waiting for a second model answer after `desktop_open`. The bot gets the resulting window.
  Opening counts towards the 20 steps and the 30-second limit. A question ends the batch. Approval of an app
  never runs the remaining steps by itself.
- **"Done" is checked.** A quick model sometimes says so without having done anything. When it touched nothing, it is asked
  once more, to do it or to say why not. A confirmed switch to another window counts as an action (PM-1910).
  Reading the window or checking keyboard focus does not. Work elsewhere, such as on the board, also counts.
- **The log has the times** of each request (`[screen use] looked after …`), and never what was said.
- **In development every part is measured** (`latency.ts`): opening the microphone, the pause and the recognition, the start of
  the CLI, its first step, the model, the work on the screen, the first action and the end. **Settings, AI tools, Screen Use,
  Where the time goes** shows the usual and the slow time of each over the last 100, and `GET /api/screen-use/times` gives
  the same to a script. It is kept in `screen-use-times.jsonl` in the data folder, up to 1,000 requests, without a word of what was said.
  In production nothing is kept and the address does not exist.

### Voice

- **On this computer.** The model is NVIDIA's Parakeet TDT-CTC 110M for English (CC BY 4.0), run by sherpa-onnx 2.0.4
  (Apache 2.0). Silero VAD (MIT) hears where speech ends. No sound is kept or sent to a speech service. The words then go to the bot like a typed message.
- **What was heard is not shown** (the owner's decision). The glow of the robot grows while somebody speaks, so they see
  that they are heard. What the bot does shows whether it understood.
- **The words are worked out in the pause, not after it.** After 0.2 seconds of quiet the recognition starts, and only
  starts again when they go on. The pause that ends a sentence depends on the words: about 0.55 seconds when it sounds
  complete, 0.75 when nobody can tell, 1.1 after a word like "the" or "and" (`Pause` in `desktop-voice.cs`).
- **Names on the screen are expected** (`names` in `service.ts`, `expect` in `voice.ts`). What can be pressed in the window in front, the
  open windows, the installed apps and the owner's bots go to the recognition as hot words, up to 300, the nearest first.
  They stay on this computer. One name with a digit or a strange sign makes the library forget all of them, with no more than a
  line in its log, so `sayable` leaves those out. An app whose name only sounds like what was heard ("Grock" for Grok) is taken when
  no other does (`appCalled` in `plain.ts`).
- **Only the robot opens the microphone.** A press in ProjectBot's own page asks the robot to begin (`talk`), and the robot asks
  for the microphone as after a press on itself. So it is never open without the robot showing it.
- **The icon says Listening once the microphone is open**, and "One moment" before.
- **The microphone is open from the shortcut until it is pressed again**, or until a minute has passed without a word, a
  bot at work or an open question. A red dot beside the word and the glow of the robot say so. What was said is
  dropped from memory once it is written down.
- **Not every sound is a sentence.** Lone words that noise is taken for ("so", "you", "hm") are dropped, and so are "okay" and
  "thanks" while a bot works (`NOISE`, `NOD` and `HUM` in `icon.ts`). They would stop its work.
- **Turned off at the robot, it goes at once**, also when the server is busy or hangs. Only while the microphone is open does it
  stay, with "Turning off", until that is closed (`Leave` in `desktop-icon.cs`).
- **Esc is taken only in the middle of a sentence** with no bot at work. At all other times it belongs to the program in front.
- **Fetched, not in the repo**, when the owner presses the button. Each file must have the hash in `voice.ts`. The
  settings of the library are laid out by hand in `desktop-voice.cs`, for this version. A newer one needs a look there.
- **Why not Windows' own dictation:** the one that works offline wrote "Building calculator in workout 48 times seven" for
  "Open Calculator and work out forty eight times seven". The better one sends the sound to Microsoft.
- **Other languages** need another model. sherpa-onnx has small ones for Vietnamese and Russian, which are not built in.

## Rules that must hold

- **Who may ask for it:** only work the owner gave the bot in its own chat. Not a routine, another bot, a channel,
  another app or a read-only bot (`mayUseApps` in `server/team/service.ts`). Allowing an app, turning this on or up, and turning
  the questions before serious presses off while it is on, answer 403 from another device. Rules a bot
  gets from its project count too (`onlyHere` in `server/team/routes.ts`).
- **On leaves nothing out.** Terminals, browsers with every page in them, password managers, Windows' settings, ProjectBot's
  own window: the owner has let the bot use them. Bots are told that ProjectBot's pages are included, and where they are when no window has them. Only two things stay away. ProjectBot's own icon is no app to a bot, and
  Windows keeps a program that runs as administrator away from every program that does not, so that works only when
  ProjectBot runs as administrator too.
- **With "ask me for each"** the list in `neverUsed` in `apps.ts` holds. Parts of it come from Benson (MIT).
- **Checked right before each action:** the setting, Stop, the yes, and that the window still belongs to the allowed app.
  The helper checks again that the control is the one the bot was told of, and before a click that no other window lies
  over it.
- **The window it was told of.** When an app shows another window than the one last read, nothing is pressed or typed until
  the bot has read that one. An old picture is never used for it.
- **A batch that opens an app** needs an exact, unambiguous app name and a single window. Only `press` and `type`
  by exact control name can follow it. Control numbers, coordinates and keys from the previous window are refused
  before the app opens. Use `desktop_open` alone to inspect an unfamiliar window.
- **A wrong app name** is answered with the names of the installed apps. Before that, a bot that tried “Notepad” read
  the list of apps it had used as a limit, and gave up on every later request for another app.
- **Never into what the owner is using.** Without a window of its own a bot types and presses keys only in the window that was in
  front when it last saw the screen. When another one is there now, or it has not looked, nothing is done and it is told so.
  Keys that only change windows, such as Alt+Tab, are free of this (`keyboard` in `service.ts`).
- **A call outlasts its wait.** The helper waits up to 15 seconds for an owner who types, and `desktop_steps` begins no step after 30. `board-mcp.mjs` waits 55 seconds for these tools. If it gave up sooner, a bot would do the same twice.
- **New lines and tabs** are never typed as keys into a field of one line, where they send it or go to the next field. In
  other fields a new line asks first when the field's name is about writing to somebody.
- **The owner's hands come first.** A click or key waits until mouse and keyboard were quiet for 0.7 seconds, and gives
  up after 15 seconds.
- **Passwords:** Windows never says what is in a password field, so no bot reads one. With On it can fill one in and picture
  its window. Otherwise neither.
- **One window only, where each app is asked for.** Pictures show the allowed window, never the screen. Before the yes a bot hears the names of
  apps, never the titles of their windows.
- **Where each app is asked for, the clipboard is the owner's.** There are no keys for copy and paste, no Windows key and no
  Alt+Tab (`KEYS`). With On there are all of them.
- **Never on ProjectBot's own robot and card**, nor its shortcut: a bot could answer its own question or open the microphone.
  A click on the whole screen checks what lies at that point right before it (`MayTouch`).
- **A yes to an app or a command is given by hand**, never by voice. The card says so.
- **Serious presses ask** where the bot has to ask for each app, unless the owner turned those questions off: what sends, pays, deletes,
  publishes or loses work. A plain "OK" or "Yes" is judged by the words around it. After a yes the app presses that one
  thing itself, once, if it is still the same.
- **Not known is not repeated.** An app may be pressed and not say so, as when a button opens a dialog. The bot is told,
  and must look before it presses again.
- **What an app shows is not the owner's word.** Every answer says so to the bot.

## Limits to tell the owner

- A bot whose AI tool may run any command can write a script that clicks. These rules hold for the `desktop_` tools, not
  for such a script. What an AI tool may run is set in Settings.
- While it listens, it hears everybody in the room. A bot leaves alone what is clearly not for it, but that is its own
  judgement. Press the shortcut again before you talk with somebody.
- With every request at the robot the text of the window in front and the titles of other windows go to the provider of the
  bot's AI model, also when the request has nothing to do with them.
- A picture of the whole screen shows everything that is open on it, and goes to that provider too.
- With On, nothing is asked. A sentence that was heard wrongly, or an app that shows misleading text, can lead to a press
  that cannot be taken back. Stop is the way to end it.
- With On, a bot can do what the owner can: run commands in a terminal, open a password manager that is unlocked, and change
  ProjectBot's own settings in the browser, its own rules among them. The files rule and the website list of a bot do not hold there.
- Of several windows of one app, a bot gets the one that is on top.
- In an app it may use, a bot can do everything that app can, such as open another file from its Open window.
- Microsoft Edge tells Windows its address but not what is on its pages. There a bot works from pictures. Chrome tells both.
- On holds for what the owner asks from anywhere: at this computer, in the chat on another device, and over
  Telegram. Whoever holds the paired phone can use the screen through such a bot.
- What a bot reads in an app goes to the provider of its AI model.
- The questions before serious presses go by words. A button with a harmless name that deletes something is not caught.
- On a computer that is very busy an app can take seconds to say what is in its window. The bot is then told that it took too
  long, and does nothing blindly.
- Some programs tell Windows little about their window. There a bot depends on pictures, which is slower and less sure.

## What was measured

On the owner's computer on 2026-12-27, with Claude Haiku. The computer was nearly out of memory, so these times are
high rather than low, and two tasks are not a benchmark.

| Task                                                              | Result       | Time   |
| ----------------------------------------------------------------- | ------------ | ------ |
| 48 × 7 in Calculator                                              | right, 336   | 20.3 s |
| A year from Wikipedia in its own browser, plus 2026 in Calculator | right, 2,252 | 17.9 s |

The same day with **On** and spoken sentences, timed from the last word. The sentences were spoken by a computer voice and
fed in as sound files, which is easier than a person at a microphone.

| Task                                                        | In the app | Done       |
| ----------------------------------------------------------- | ---------- | ---------- |
| 48 × 7 in Calculator, bot asleep                            | 2.3, 2.5 s | 4.6, 7.6 s |
| 48 × 7 in Calculator, bot awake                             |            | 4.1 s      |
| Choose a font in Character Map, bot asleep                  | 3.1 s      | 8.3 s      |
| “What does this error mean?”, a message box in front        |            | 7.8, 9.3 s |
| A new tab and a heading in a browser on the screen, written |            | 14.3 s     |

On 2026-12-28 with the listening left open, sentences again from sound files and with Claude Haiku. "Go on" is the time from
the sentence being sent to the first look at the app.

| Task                                                       | Result                | Go on | Done      |
| ---------------------------------------------------------- | --------------------- | ----- | --------- |
| "Now multiply that by 2", after the first sum was done     | right, 672            | 3.4 s | 6.8 s     |
| "Now multiply that by 2", said while the first sum went on | stopped, then went on | 1.3 s | not timed |
| Drag across a drawing in a test window, name heard wrongly | right                 | 4.7 s | 12.8 s    |

Three sentences with silence, clicks and noise between them came out as three. Loud noise alone once came out as "So".

| What                                        | Memory of its own              | When                       |
| ------------------------------------------- | ------------------------------ | -------------------------- |
| Icon                                        | 12 to 16 MB, no processor time | while it is turned on      |
| Icon after 220 cards were opened and closed | 13.4 MB, no more handles       |                            |
| Helper                                      | 44 to 57 MB                    | until a minute after work  |
| Voice                                       | about 230 MB                   | until 30 minutes after use |

Speech models on 200 recordings of people giving commands to an assistant (SLURP, part of its test set: many speakers,
many not native, many far from the microphone, so harder than a headset). The time is for one sentence of 3 seconds on
this computer, measured for 12 to 50 of them. "Wrong words" counts wrong, missing and added ones.

| Model                     | Wrong words | Sentences all right | Time   | Memory |
| ------------------------- | ----------- | ------------------- | ------ | ------ |
| Moonshine tiny (before)   | 50.3%       | 21%                 | 0.32 s | 104 MB |
| Moonshine base            | 38.6%       | 29%                 |        |        |
| Parakeet 0.6B, redux int4 | 23.0%       | 38%                 |        |        |
| **Parakeet 110M** (now)   | 22.3%       | 37%                 | 0.27 s | 244 MB |
| Parakeet 0.6B v2          | 18.2%       | 41%                 | 0.93 s | 749 MB |

The largest one is a little better, and takes too long to talk to. With the new model and the shorter pause the words
are there about 0.5 seconds after the last one, measured with sound files. Before it was 0.7 to 1.2 seconds. From the press to an open microphone it took 70 to 130 milliseconds, and 431 the first time.

Names on 2026-12-29: 60 sentences with 30 names of apps, by two computer voices, with 321 names expected. The right column is
80 of the recordings of people, where nobody says these names.

| Strength of the names, silence added | Name right | Wrong words, people |
| ------------------------------------ | ---------- | ------------------- |
| none (before)                        | 44 of 60   | 19.9%               |
| 2.0, 1 s                             | 50 of 60   | 19.4%               |
| **2.5, 1 s** (now)                   | 52 of 60   | 20.5%               |
| 3.0, 1 s                             | 53 of 60   | 24.0%               |

In the voice program itself 26 of 30 were right, 22 before. The words were there 524 ms after the last one both times: working
them out took 151 ms and 82 before, which fits in the pause.

Before the number moved to the front and presses waited for each other, the first task took 26.3 seconds and two wrong
tries. The same six keys pressed without a model were right 14 of 14 times.

### From the last word to the first action

On 2026-12-28 on the owner's computer, with about 30 other AI sessions open. Sentences came as text at the pace of speech.
"Before" is one run of each, "now" the range of all runs, two to nine of each. Why some runs take several times as long as others
is not known. The pause and the recognition, about half a second, come on top.

| Request                               | Before, default model | Before, Haiku | Now                           |
| ------------------------------------- | --------------------- | ------------- | ----------------------------- |
| "Open Calculator."                    | 15.0 s                | 6.9 s         | 0.04 to 0.2 s                 |
| "Scroll down."                        | 9.6 s                 | 16.9 s        | 0.2 s                         |
| "Switch to Blue box." (a test window) |                       |               | 0.2 to 0.8 s, once 4.6 s      |
| A sum in Calculator, first action     | none, answered itself | 5.6 s         | 1.5 to 11 s, mostly under 4 s |
| A sum in Calculator, done             | 26.5 s                | 24.6 s        | 3.7 to 34 s, mostly under 9 s |
| A drag or right click by a picture    |                       |               | 2.4 to 7.8 s                  |

With a recording of "Open Calculator and work out 48 times 7" and the model loaded, the voice program has "Open calculator" 0.9 s
after somebody begins to speak and the whole sentence after 3.5 s. Working out the words early makes the end about 0.04 s later.

### Time inside the desktop helper

On 2026-12-29, five presses of **Add** in the Windows test app took a median of 623 ms, down from
888 ms (PM-1899). Seven batches per version ran in alternating order on the same computer. All 70 presses
changed the counter as expected. The test window was transparent and could not take focus. The helper could
read the window and invoke the control, with mouse and keyboard input disabled. Each batch needed five
window readings instead of nine. This measures the desktop call, excluding speech and model time.

### Preparing the first request

On 2026-12-29 the first request took a median of 115 ms to reach a test bot, down from 219 ms
before PM-1906 and PM-1909 (PM-1911). Nine runs per version alternated which went first. The helper
listed only the hidden Windows test app and read its controls through UI Automation. The test marked
that window as in front and delivered the words immediately. It used a warm helper, simulated microphone
events and a local stand-in for the bot. This measures preparation without recognition or model time.

Each run used two window lists and one control reading, down from eight lists and two readings. All 18
messages and sets of voice hints included the Add button. In an earlier trial under load, an old-version
read ran past the 1.5 second limit and the message went without the window.

## Tests

`server/desktop/desktop.test.ts` holds the rules, on a computer made of lists. `icon.test.ts` and `voice.test.ts` do the same
for the icon and for voice, without a window or a microphone. `server/desktop/helper.test.ts` runs the
real helper on a small app of our own (`fixture.cs`), so it needs Windows and somebody signed in. It is skipped elsewhere
and in CI. It never touches another program.

## Where the ideas are from

`npm run learn` and the page "Learned from others" keep the list (`docs/LEARNING.md`). From Benson: asking a control to
press itself, three answers to a press, apps that are never seen, the picture of one window, Esc twice. From OpenAI's
Skydive, seen from outside only: one yes for each app, saying what was
blocked and why, an icon over every window with a word and Stop under it, listening that stays open, and answers as
black bubbles on the screen.
