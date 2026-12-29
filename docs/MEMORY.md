# What a bot remembers

A bot keeps short notes that hold for all its threads and channels: how the owner likes things, a decision, a name. They
are there in a new thread, after **Start over** and on another model, because ProjectBot tells them and no CLI keeps them.

- A bot saves one with the projectbot tool `remember` while it works on a message of the owner, without being asked to.
  The answer then says **Will remember**, with **Forget** beside it (`server/team/memory.ts`).
- **What it remembers** in the bot's menu lists them. There the owner adds, changes and forgets.
- It works only while the bot is on the owner's own message. A website, a routine, another program or another bot cannot
  start a turn that leaves something behind. What the bot read during the owner's turn can still find its way into a note,
  which is why every note is shown and why the bots are told that notes give no permission.
- The notes are told in the first message of a session, and again when they changed since the thread last heard them
  (`memory_told`). A thread that is up to date is told nothing, so they cost nothing there.
- A note goes with the message it came from: deleting that message deletes it. One that the owner wrote or changed stays.
  Deleting the bot deletes all of them. A copy of a bot in another project starts without any.
- At most 50 for each bot, of 300 characters. In a terminal Grok does not get ProjectBot's tools: it is told the notes there
  and cannot add one.
- **Notes for all bots of a project** (PM-1760): **Tell all bots** under the answer or in the list moves a bot's note to the
  project, and "All bots" beside the field writes one there. Every bot of the project gets them with its own notes, and is
  told again when they change. Only the owner can write, change or delete them: a bot sees them without a number, so
  that no bot steers the others this way. They stay when the bot or the message they came from is deleted, up to 50 for each
  project (`team_project_memories`). How one kind of work is done belongs in a skill (`docs/SKILLS.md`), and what people
  outside ProjectBot need too belongs in the project's own files.

## Look for what it missed

A bot sometimes forgets to note something. **What it remembers** has a choice for that: off (as it starts), or after every
10, 20 or 40 messages of the owner (`server/team/lookBack.ts`). Then one extra call reads those messages and adds up to 3
notes. They appear under the newest answer with **Forget**, like the others.

- It reads only what the owner wrote to this bot. Answers are left out, because they can hold words of a website, and so
  are routines, other bots, other programs and channels. A decision that was only a "yes" is therefore not found.
- Every note names the message it came from, and goes when that is deleted. One that looks like a password or a key is
  dropped, whatever the model says.
- A message is read once, also after a restart, so what the owner made it forget does not come back. What was written before
  it was turned on is not read.
- It runs on the bot's first tool and login, with Haiku for Claude Code and the bot's own model elsewhere, in an empty
  folder. Claude Code gets no tools for it. It waits at a usage limit, and after a failure until the next full round.
- Usage lists it as "(name), looking back". With Haiku it took about 5,000 to 6,500 tokens each time.
