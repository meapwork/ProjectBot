# The vault: sign-ins and keys for bots

It opens from a bot's menu, from the key beside a bot's browser, and from the menu of a project under Bots.
It holds two kinds of things, and only the first stays hidden from the bot:

- **Website sign-ins.** The app fills them in for the bot, as described below.
- **Keys** for online services, which the bot's commands use. The bot can read them (last section).

## Website sign-ins

The owner saves a sign-in for a website. A bot asks for it by name, and the app fills it in, in the bot's
browser (`docs/BROWSER.md`). The bot never gets the password: not in an answer, not in a page it reads, not in
a picture.

A bot that meets a sign-in page without a saved sign-in asks with `browser_ask_owner` and `signIn: true`. The question in
the chat, and the browser, then offer **Save the sign-in**: the form opens with the website filled in and only that bot
ticked, and after saving the bot is told and goes on (`POST /team/threads/:id/browser/saved`). From another device it is not
offered, because the vault is changed on this computer only.

### Why a saved sign-in can ask again

Saving a login chooses which bots may request it. **Ask me each time** starts on.
With it on, **Allow** covers the fields on the current page. If a site asks for a
username first and the password on a second page, expect a second question.
The first answer cannot approve that second request. The authenticator exception
below applies only to the code.

To let a chosen bot fill the login without another question, edit that entry in the
vault on this computer. Check the website and the list of bots before turning off
**Ask me each time**. Other bots with the same browser profile can use a session
once the website is signed in. Choose a separate [browser profile](BROWSER.md#choosing-a-browser-for-a-website-account)
if you want to keep the session separate too.

[OpenBot's saved login flow](https://github.com/openbot-hub/openbot/blob/52536e090cfe27c2dbe37d4c4e114ecf4e4fd9dd/src/backend/agent/attention-registry.ts#L4799-L4950)
checks the page and field before filling a matching login by ID. It can ask for
secure input if those checks fail. [Grok Bot's guide](https://docs.grok.com/grok-bot/vault)
describes trying the vault, a connected password manager and then a secure form.
It distinguishes personal and team vaults and leaves some confirmation details unspecified.

## What it protects against, and what not

| Danger                                                                 | Answer                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A bot, or a page that talks a bot into it, asks for the password       | No tool, route or answer returns one. The API only takes passwords in                                                                                                                                                                           |
| A page that looks like the real one                                    | The address has to match exactly: https, host and port. The check and the filling are one step inside the page, so the page cannot change in between                                                                                            |
| A frame of another website inside the page                             | Only the page itself is filled, never a frame                                                                                                                                                                                                   |
| The page moves the focus so that the password lands in a visible field | The value is put on the field itself. Nothing is typed                                                                                                                                                                                          |
| The page replaces the browser's own functions to catch the value       | It is filled from a world of its own, which the page's scripts cannot change                                                                                                                                                                    |
| "Show password", or a form that puts the password in the address       | A password that was filled in is taken out of every text the bot gets from that website, also in its coded forms, before anything is shortened. No picture while it can be seen in any frame. Keys that would change a filled field are refused |
| A bot uses a sign-in the owner did not mean for it                     | Each sign-in says which bots may use it, and asks the owner each time unless that is turned off. The answer counts only for the question the owner saw                                                                                          |
| Somebody copies the data folder                                        | Passwords are encrypted (AES-256-GCM). On Windows the key is locked to the owner's Windows account                                                                                                                                              |

After a restart the app no longer knows which passwords were filled in, so a website that still shows an old
one could show it to a bot. Websites that do that are rare.

It does not protect against these, and the screen says so where it matters:

- **A bot whose AI tool may run any command.** It runs as the owner's own user and could do what the owner
  can, including reading the key. Keep such a bot away from websites that matter.
- **The website itself.** Once signed in, a bot can do there what the account can. "Ask before you buy, send or
  delete" is an instruction, not a lock.
- **macOS and Linux:** the key is a file that only the owner's user can read. It is not in the system's keychain.
- A website that shows the password in pieces, or as a picture.
- **Another website.** The password is taken out on pages of its own website only. Doing it everywhere would tell a
  bot which word of a list is the password. So a website that hands the password on to a different one is not covered,
  except that a form pointing to another website is not filled in.
- **Other bots of the project.** They share one browser, unless a bot has its own (`docs/BROWSER.md`). Once a bot has signed in, every bot of the project is
  signed in there, also those that may not use the sign-in themselves.
- **A form that puts the password in the address.** Chrome may keep that address in the history of the bots'
  browser, in the data folder, unencrypted.

## Design

- Table `vault_entries` (`server/vault/schema.ts`): project, name, address, user name, encrypted password,
  who may use it, ask or not, last use. Belongs to one project and goes with it.
- `server/vault/key.ts`: a random key per data folder, in `data/vault.key`. On Windows it is wrapped with DPAPI
  through PowerShell, with the key on standard input, never as an argument.
- `server/vault/service.ts`: takes passwords in and hands one to the browser. Lists have no password.
- Tools: `signins_list` (names, addresses, user names) and `browser_sign_in` (by name). The bot opens the page
  first and presses the sign-in button itself.
- **One-time codes.** A sign-in can also keep the key of an authenticator app (`code_secret`, encrypted like the
  password). When the website asks for a code, the bot calls `browser_sign_in` again and the app fills in the code of
  that moment, in one field or one box per digit, under the same rules as the password. The owner's yes to a sign-in
  also covers its code for 5 minutes, and nothing else. Codes that change every 30 seconds are supported (SHA-1, 6 to
  8 digits). With the password and the codes in one place, whoever opens the vault has both: for an account that
  matters, keep the codes on your phone.
- Codes sent to a phone or by email are not kept here. The bot asks the owner with `browser_ask_owner`.
- **When to use it** is an optional line on a sign-in or key (`hint`). Bots read it in `signins_list` and beside the name
  of a key, so saving refuses one that holds the password, the authenticator key or the key.
- Saving, changing and deleting work on this computer only. A paired device on the local network gets nothing.

## Keys

A key is a name, an environment variable and a value, for chosen bots of one project (`server/vault/keys.ts`, table
`vault_keys`, encrypted with the same key as the passwords).

- The bot's AI tool gets it in its environment when it starts, so every command it runs has it. The value is given
  to the process only: it is not in the database unencrypted, in the session's saved settings or in a settings file
  of the tool.
- A new, changed or deleted key holds from the bot's next message. The tool starts again with the same conversation.
- The bot is told the names. It is asked never to write a value down, and that is an instruction, not a lock: it can
  read the value, and a command that prints it puts it in the conversation. Prefer keys with few rights.
- Codex keeps variables that look like keys from its commands, so a Codex bot with keys starts with that turned off.
- Names that steer the computer, this app or a bot's own AI tool are refused, such as `PATH` or `ANTHROPIC_API_KEY`:
  the second would also change who pays for the bot.
- **A bot can ask for one** (`ask_for_key` in `server/vault/asks.ts`, PM-1928), and never needs it pasted into the chat,
  where it would stay readable. Above the message box stands what it asks for and why, in its words. Add key opens the
  form filled in, for that bot. When a key with that variable exists, the form opens that one with the bot ticked. After
  saving, the bot gets a message with the variable's name only, and goes on. A bot asks for one key at a time, not in a
  channel, and not in work that began outside this app. Saving works on this computer only, as above.
- Subagents get no keys.
- Tried with a real Claude Code bot and a real Codex bot and a made-up key.
