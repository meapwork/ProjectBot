# Telegram bridge

ProjectBot can connect to one private Telegram chat through a bot you create with `@BotFather`. It uses outbound
HTTPS long-polling (`getUpdates`), so nothing on your computer has to open to the internet.

## Privacy and limits

- What you and your bots write passes through Telegram's servers. Telegram bot chats are not end-to-end encrypted.
- The bot token is sealed with the vault key (`server/vault/key.ts`), never returned to the browser, redacted from
  error messages, and excluded from backups (`ACCESS_SETTINGS` in `server/backup/copy.ts`).
- Settings, pairing, unpairing and disconnecting work on this computer only (other devices get 403).
- What the chat waits for is kept over a restart of the app, and follows a message that goes on by itself (PM-1935). A
  bot that was stopped on the computer is told in the chat once.
- Approvals stay in ProjectBot. When a bot asks a question, Telegram tells you to approve it in ProjectBot.
- A bot with Screen Use on uses your computer's screen for what you ask over Telegram too (`docs/DESKTOP.md`). Choose
  which bots Telegram may reach with that in mind.

## Setup

1. Create a bot with `@BotFather` in Telegram and copy its token.
2. Open **Settings → Access → Telegram**, paste the token and press **Save token**.
3. Choose which bots you may write to from Telegram.
4. Press **Turn on**, then send `/pair <CODE>` from your private chat with the bot within 10 minutes.
   Group chats and channels are ignored. Five wrong codes retire the code.

## Commands

| Command             | What it does                             |
| ------------------- | ---------------------------------------- |
| `/bots`             | List the bots you allowed for Telegram   |
| `/use <name>`       | Choose which bot receives plain messages |
| `@<name> <message>` | Send one message to an allowed bot       |
| `/stop`             | Stop the active bot                      |
| `/help`             | Show the command list                    |

Replies longer than 4,000 characters are split across messages.
