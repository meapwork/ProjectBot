# Routines started by another program

A routine can start when something calls its address, in place of the clock. Under **Routines**, choose "When
another program calls it". After saving, a window shows the address and the secret. The secret is shown once.

## Calling it

```bash
curl -X POST "http://127.0.0.1:5480/api/hooks/<address>" \
  -H "Authorization: Bearer <secret>" \
  -H "Content-Type: application/json" \
  -H "X-Event: order" \
  -d '{"number": 1042}'
```

| Header                                                    | What it does                                                           |
| --------------------------------------------------------- | ---------------------------------------------------------------------- |
| `Authorization: Bearer …`                                 | The secret itself. On this computer only                               |
| `X-Signature-256: sha256=…`                               | In place of the secret: see "From the internet"                        |
| `X-Hub-Signature-256: sha256=…`                           | In place of the secret: the HMAC of the exact body, as GitHub signs it |
| `X-Event` or `X-GitHub-Event`                             | A short name for what happened. `ping` is answered and starts nothing  |
| `X-Delivery-Id`, `X-GitHub-Delivery` or `Idempotency-Key` | The same one again starts nothing                                      |

The answer is `{"outcome": "started"}`, `"waiting"`, `"repeat"`, `"ignored"` or `"hello"`. Errors: 400 the body is not JSON, 401
unknown address or wrong secret, 409 the routine is paused, 413 more than 256 KB, 415 another content type than
`application/json`, 429 too many.

- **On this computer only, unless you allow more.** Setting up, showing and changing the address answer on this computer
  only. Calls from the internet are off for each routine until you allow them there.
- **Event filters.** List comma-separated event names under **Only for these events** to ignore other events without
  starting a run or using up the hourly or waiting limits. `ping` is always answered with `hello`.
- The port is part of the address. If the usual one was taken and the app started on another, callers need that one.
- One run at a time. Up to 5 calls wait, at most 30 an hour are taken. Waiting calls survive a restart.
- Pausing the routine, moving it to the clock or making a new secret drops what waits. A new secret ends the old one
  at once.
- The bot sees the task and up to 12,000 characters together. A longer body is cut, and the bot is told so.

## From the internet

Link this computer to your account at projectbot.me (Settings, Access), then tick **Allow from the internet** for the
routine. It gets a second address, `https://projectbot.me/hooks/<computer>/<address>`. The site hands each call to this
computer over the connection that this computer opened itself, and answers with what this computer says. Opening the
computer from the site can stay off.

**GitHub:** paste the address and the secret, and choose `application/json`. Nothing else is needed.

**Anything else** signs what it sends. The secret itself is refused there, because the site could read it:

```bash
BODY='{"number": 1042}'; ID="order-1042"; TIME=$(date +%s)
SIGN=$(printf '%s' "$TIME.$ID.$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/.* //')
curl -X POST "https://projectbot.me/hooks/<computer>/<address>" -H "Content-Type: application/json" \
  -H "X-Timestamp: $TIME" -H "X-Delivery-Id: $ID" -H "X-Signature-256: sha256=$SIGN" -d "$BODY"
```

- The time may be five minutes off, and a delivery id works once. GitHub signs the body alone, so from outside the
  same body starts a routine once, whatever id it carries.
- **The site can read what is sent**, because the sender speaks to the site. It passes it on and keeps and logs nothing.
  Whoever runs the site could read along. It cannot start a routine: the signature is checked on this computer.
- Nothing is kept for later. While this computer is off or offline, the caller gets 503. GitHub does not try again by
  itself.
- Errors of the site: 400 the secret itself was sent, 401 not signed, 404 no such computer, 413, 415, 429 more than 30 a
  minute from one sender, 503 this computer did not answer within 10 seconds.
- Linking this computer anew gives it a new address, and the old one never belongs to another computer.

## What a caller can do to the bot

Whoever knows the secret decides when the bot works and what it reads. If the content comes from strangers (a
comment, a form, an email), it can contain instructions. The bot is told that others wrote it, that it is only
information and that it gives no permission. A model can still fall for a good trick, so the bot's rules are what counts. For
content from strangers use a bot that:

- may only read,
- may talk to nobody, because the bot it asks has rules of its own,
- may not browse, or a page address could carry out what it read. This rule is about the browser of ProjectBot.
  Claude Code can also fetch a page with a tool of its own, and should ask the owner first, unless your own settings allow it. That was not tried: the bot refused the page.

The form says so when the chosen bot may do more, and always for a channel, whose bots pass on what they read. A run started this way cannot make or change routines, except pause
its own, cannot make, move or note cards, also not by way of another bot (a card is later read as the owner's task), and cannot allow anything: that takes the owner.

## Where it is kept

`server/routines/hooks.ts`. The secret is encrypted with the vault's key (`docs/VAULT.md`). A body is kept only until its
run starts, then it is part of the message in the routine's thread. Of a delivery id only a hash is kept.
