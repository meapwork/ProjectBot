# Backups

Settings, Backups. ProjectBot copies its own data once a day while it runs, and on a click.

## What is in one

The database (bots, chats, channels, boards, skills, routines, settings) and the files that belong to cards and
messages. Not in it: the projects' own folders, the AI tools' sign-ins, the bots' browser profiles, logs, and the
owner's edited project checks (`sops.yml`).

These are taken out of the copy before it leaves the data folder, because an old backup must not let anybody in who
was turned away since: the browsers of the account's opening, board tokens, other
apps, and the web addresses of routines. Saved passwords and keys stay in, locked. The key that opens them
(`vault.key`) is never copied, so on another computer they have to be saved again.

Chats in a backup can be read by anyone who can open the folder.

## Where, and how many

In `backups/` in the data folder, or in a folder the owner picks, best on another disk. A folder inside a project is
refused. The newest five are kept, then the last of each of seven days and of four weeks. A new backup is checked
before an old one is deleted. When the disk is nearly full, the folder is gone or the database is damaged, none is made,
nothing is deleted, and Settings says why.

The bell tells the owner when there has been none for two days because it fails, and when a deleted message is still in
one that cannot be cleaned. Days on which the app was off do not count.

`backups.json` beside the database holds the choice of folder, so a damaged database does not take it along.

## Putting one back

Bots and terminals are stopped, what is there now is backed up, and the app starts again. The backup is put in
place before the database is opened (`server/backup/restore.ts`), so a stop halfway is finished at the next start, and
a backup that is no good changes nothing.

Afterwards nothing goes on by itself. Messages and runs that were under way are over, routines count from now, and a
single run whose time has passed stays off. Each bot begins a new session with an extract of its chat. Who may come in,
the list of accounts and the numbers of cards stay as they are now. A terminal that was opened after the backup is ended. If the database of before cannot be read, all
access from elsewhere is off.

An AI tool may keep notes of its own, such as Claude Code's memory. Those are not part of a backup and do not go back.

A backup can also come from your ProjectBot on another computer (`server/backup/bring.ts`, [SERVER.md](SERVER.md)). It comes
in pieces into `coming/` in the data folder, is checked, and joins the list only when it is whole.

## When the database is damaged

The database is checked at every start (0.3 seconds for 200 MB), since one bad page lets it open and would end the app
later. When it is damaged, ProjectBot serves one page instead of the app, on this computer only, with the backups that can be put back
(`server/backup/brokenPage.ts`). The damaged database is kept in a `before-…` folder in the data folder.

## Deleting a message for good

It is taken out of every backup as well, wherever backups were made. A backup that cannot be reached or cleaned now is
tried again every ten minutes, and Settings says so. Putting one back takes such messages out first. Not cleaned: a `before-…` folder, and copies the owner made. Deleting a bot or a project does not change backups.

## For developers

- A new secret or a new way in belongs in `ACCESS_SETTINGS` or `STRIP` in `server/backup/copy.ts`, and in
  `keepAccess` in `restore.ts`.
- New work that goes on by itself after a start belongs in `calm` in `restore.ts`.
- The server prints `[server] START_AGAIN` to be started anew. The launcher reads that line. Without the launcher the
  owner is told to start the app.
