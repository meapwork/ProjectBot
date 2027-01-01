# The web app: an account for all your computers

ProjectBot runs on your own computer, and on a server if you have one. With an account at projectbot.me, one sign-in
shows all of them in a list. The account is optional. The app works without it as before.

**Where this stands (29 December 2026).** It is on projectbot.me, without the authenticator code
(`docs/DECISIONS.md` 21) and with linking by signing in. A scratch ProjectBot was linked to a test account there,
opened in a browser through the site with no code, used and signed out again, at 1280 and at 390 wide. Both ways to
sign in show on the page. The
first time, it took between 3 and 27 seconds until the app showed, with the computer running it the usual way, in
development mode, where its scripts are 6.5 MB before packing. After that the browser has them, and a reload took
2 to 9 seconds, and 35 seconds once while the computer was short of memory: in that mode each of some 70 files still costs a short question through the site. A built app
(`npm start`) names its files so that none is asked for again. That was not measured. The first page of the site
has an app to try that answers presses (three parts, made of styles alone), a part on Screen Use, and says how a
computer is reached from a phone (`deploy/site/public/index.html`, `home.css`).
The top line of every page stays in view, and signing in is one card in the middle of the window (`site.css`).
All of that is styles only: the site's policy allows no script on these pages, so nothing there may need one.
**Not tried by the builders:** a sign-in from start to end (no mail with a code was sent to a real address, and
Google's page was reached but no account chosen). The site's database holds one real account with one linked computer
since 28 December, so a real sign-in and link went through. Opening that computer was not seen.

## What it is for

| You do                                                | What happens                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Settings, Access, **Your account**, Sign in           | A tab opens at `projectbot.me/app` with a one-time connect link after the `#`        |
| Sign in there                                         | With Google, or with an eight-digit code sent to your address. There is no password. |
| Click **Add computer** on the account page            | The computer finishes signing in automatically and turns on remote opening           |
| Look at the list                                      | Each computer with its name, system, version, and whether it is on                   |
| Settings, Access, **Open from projectbot.me** switch  | On or off, on the computer only. Turns on automatically when you add a computer      |
| Press **Open** in the list                            | The computer opens at `projectbot.me/app` (framed from its own isolated address)     |
| Reload the tab while a computer is open               | Stays at `projectbot.me/app` and returns to the page of the app you were on          |
| Settings, Access, Your account, in an opened computer | **Your computers** goes back to the list. **Sign this browser out** forgets it       |

A computer leaves the account from either side: **Sign out** in its Settings, or **Remove** on the site. The other side
learns of it within two minutes.

## When opening takes too long

The [opening page](screenshots/site-retry-phone.png) shows which step it is waiting for. Each step gets
15 seconds, including the account lookup, opening link, connection, identity check, access check and
browser setup. If a link fails, choose the computer again to get a new link. **Try again** starts a new
connection to the same computer. It checks the identity again. A changed key still blocks opening.
If the opening script never starts, the account page itself offers a way back after 15 seconds.

If the browser asks the public site for an app page, the site marks the missed page GET. The
opening screen stays in place while the browser tries that page once more, including the selected
chat. If it still cannot load, [choose Try again or Go to your account](screenshots/site-page-retry-phone.png).
The site never serves the computer's app or data in that reply.

An unexpected close before the app opens gets one automatic retry after three seconds. Refusals have their
own instructions. An open chat stays in place while the connection comes back. A missed reply to a
keepalive also triggers reconnection. Requests already sent are never replayed by the opening page.
The opening time limits stop once the app frame opens. Downloading the app can take longer.
The opening screen stays until the app has drawn its first usable page, so the connection dot
never shows before the rest of the page (owner #698). The dot sits right at the end of the app's
wordmark, centred on its height and six pixels past its right edge, measured again on resize and
navigation, and hidden while the app's search replaces the wordmark (owner #697).

The computer also checks its connection to the site every 20 seconds, whatever last tried to bring it
up. A dial that has not opened within 15 seconds is taken down and made again, and a dial that throws
is retried instead of left behind, so a stalled start heals itself in well under a minute. Turning
"Open from projectbot.me" off and on is never needed for this (PB-113).

PM-1967 passed on the local site at 320, 375 and 390 pixels in Edge with a test computer and a sample text
box. Withholding the first reply showed the recovery page. Retrying, typing and dropping the connection
kept the same document, text and address. At 390 pixels a second run used the production chat with
simulated bot events. The activity sheet opened and the composer kept text typed before and during
the outage. A reload returned to the requested chat.
WebKit at 375 pixels used simulated site responses to check a missing script, a silent socket, retry
and return to the account. See `server/site/openPage.test.ts` for the other failure cases.
The live site and a physical phone still need a check after deployment.

## What the site keeps

An email address, the browsers that are signed in (which browser on which system, last used), and for each computer its
name, system, version, the public half of a key, when it last said that it is there, whether it lets itself be opened,
and the 16 letters of its address. A computer says "I am here" every two minutes and sends its version.

While a computer is open in a browser, what they say to each other passes the site sealed with a key the site does not
have. The site sees how much and when, and nothing of the projects, chats or files in it. It stores none of it.

Codes, what a cookie holds, what a computer proves itself with, and the tickets and cookies for opening are kept as
hashes only. "Delete my account" removes every row at once. The site's privacy page says the same in the owner's
words: keep the two in step.

## What is where

| Thing                                                               | Where                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The account: sign-in, sessions, computers, linking                  | `deploy/site/account.mjs`                                                            |
| Its tables                                                          | `deploy/site/migrations/`                                                            |
| The page and its script                                             | `deploy/site/public/app.html`, `app.js`                                              |
| The site on this computer, with a stand-in database                 | `deploy/site/local.mjs`, `localD1.mjs`                                               |
| This computer's side: the link, its routes                          | `server/site/link.ts`, `server/site/routes.ts`, `shared/siteLink.ts`                 |
| Settings, Access, Your account                                      | `client/src/components/SiteLinkPanel.tsx`                                            |
| Opening, the site's side: tickets, the computer's address, the room | `deploy/site/relay.mjs`, `migrations/0002_open.sql`                                  |
| The page at a computer's address, its script and service worker     | `deploy/site/public/open.html`, `open.js`, `open-sw.js`                              |
| The sealed connection: the browser's end and the computer's end     | `deploy/site/public/tunnel.js`, `server/site/wire.ts`                                |
| Opening, this computer's side                                       | `server/site/open.ts`                                                                |
| Settings, Access, Open this computer from the site                  | `client/src/components/SiteOpenPanel.tsx`                                            |
| The room and a WebSocket for the site on this computer              | `deploy/site/localRelay.mjs`, `localSocket.mjs`                                      |
| Tests (the site alone, and the app with the site's code)            | `server/siteAccount.test.ts`, `server/site/link.test.ts`, `server/site/open.test.ts` |

Everything runs on Cloudflare: the Worker that was there already, its database (D1), its mail, and one Durable Object
per computer that is open. Firebase was looked
at and left out. Its free plan sends five sign-in mails a day, and it would put a second company and its script
between the owner and the account.

## Rules of the site

Keep these. Each has a test in `server/siteAccount.test.ts`.

- **A write from a page** needs our own `Origin`, the header `X-ProjectBot: 1` and JSON. The cookie is
  `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`, and lasts 30 days from its last use.
- **A computer's addresses** (`/api/link/start`, `poll`, `finish`, `/api/computer`) answer no request that carries an
  `Origin`. A web page has no business there.
- **An email code** has eight digits, works once, for 15 minutes and five tries. One a minute, five an hour and 20 a
  day for an address. A try is counted before the code is compared. It opens computers, so do not shorten it.
  Its hash takes a secret of the host along, or whoever reads the database could work the few digits out.
- **Google** is asked for the address only (`openid email`), with a proof of our own (PKCE), a state and a nonce. The
  code is turned in at Google's token address only, which is followed nowhere else. The address has to be verified, and
  its mailbox has to be one Google runs (Gmail, or a company at Google). For any other, Google checked once and the
  mailbox may belong to somebody else by now: those sign in with a code.
- **`ALLOWED`** (a secret: addresses with commas between) limits who may sign in. An address outside it gets the same
  answer as any other and no mail. Unset, everybody may.
- **A connect token** is 24 random bytes (192 bits) carried behind `#connect=` so no server logs see it, and saved in
  `sessionStorage` so it survives Google or email sign-in redirects. It works for 10 minutes, and ten wrong lookups an
  hour stop an account from guessing. A token one account confirmed is not valid for another.
- **One confirmation on the account page.** Opening a connect link attaches nothing by itself. The signed-in account
  page shows the computer's name and platform and asks to **Add computer**, blocking drive-by link requests. Once
  confirmed, the computer finishes connecting automatically with no pairing codes to copy or type.
- **One name.** The account answers at `projectbot.me` only, never at `www`, because its cookie belongs to that name.
- **The page** runs its own script file and asks its own site, and nothing else (its own content policy). It puts
  every name on the page as text.
- The secrets (`GOOGLE_WEB_CLIENT_SECRET`, `ALLOWED`) are set on the host and are in no file.

For opening a computer (tests in `server/site/open.test.ts`):

- **A ticket** is asked for by the account's page, for a computer of that account that lets itself be opened. It
  works once, for 60 seconds, at that computer's address only, and travels behind the `#` of the address, which no
  server sees.
- **A computer's address** (`<16 letters>.projectbot.me`) serves the opening page, its three scripts, the entry, the
  way out and the socket, and nothing else. It never answers the account's addresses, and the account never answers
  there. Its cookie (`__Host-pbo`, `HttpOnly`, `SameSite=Strict`) belongs to that one name and ends with the sign-in
  it came from, or when the browser signs itself out there (`/__pb/leave`).
- **An address of the app** that a browser loads directly on a computer's address (`/board`, a project) is sent to
  `/__pb/open` with that address behind the `#`, and a top-level visit to `/__pb/open` goes back to
  `projectbot.me/app`, which opens that computer in a frame and keeps the address bar at `projectbot.me/app`. Nothing
  of the app is served for it, and `/api/` is never sent on. The page takes only an address of the same place that is
  neither `/api/` nor its own files, so a link can name a page to look at and nothing else.
- **The socket** of a browser needs that cookie and the address's own `Origin`. The socket of a computer needs what
  the computer proves itself with and no `Origin`. A second connection of the same computer replaces the first.
- **Who it is.** The room tells the computer which sign-in a browser belongs to (its ID, no address), when it joins.
- **A computer may end a sign-in** (`POST /api/computer/sign-out`), of its own account only. The owner does that by
  signing a browser out there.
- **The room** passes bytes on and reads none. Eight browsers for a computer, 256 KiB for a frame.
- **Signing out, removing a computer and deleting the account** end the open connections at once and delete the
  tickets and cookies that belonged to them.

## Rules of the app

Tests in `server/site/link.test.ts`.

- Linking starts on this computer and ends on this computer. The routes answer here only: requests from other
  devices get 403, so nobody who comes in from outside can put this computer into an account.
- Everything goes out from here. Being linked opens nothing: no port, no listener.
- The app asks as a program, never follows the site to another address, and sends what it proves itself with to
  `/api/computer` and nowhere else.
- That proof and the private half of the computer's key are sealed with the key of the data folder (`server/vault`),
  are never shown, and stay out of backups (`site_link` in `ACCESS_SETTINGS`).
- `PROJECTBOT_ACCOUNT_URL` names another site for a test: https, or http on this computer only.

For opening (tests in `server/site/open.test.ts`, and the review at the end of this page):

- **Off until the owner turns it on, on this computer.** Its routes (`/api/site-open`) answer here only. Turning it off
  ends the connection and forgets every browser. A computer that had it on with a code from an authenticator app
  (before 29 December 2026) counts as off and asks to be turned on again, because it now means something else.
- **Signing in at the site is enough** (the owner's decision, `docs/DECISIONS.md` entry 21). The site names the sign-in
  a browser belongs to. A connection without one is refused.
- **The owner hears of each new browser.** It stands in the inbox of this computer, and in Settings as "new", until
  somebody here says "That was me". Another device never sees that notice, so a stranger cannot answer it.
- **Signing out shuts out.** The computer ends the connections of that browser, refuses its sign-in from then on
  whatever the site says, and asks the site to end it. Coming back takes a new sign-in, and shows as new again.
  Turning opening off and on does not let it back in; only unlinking the computer clears that list.
  A site that could not be reached is told with the next connection.
- **The key.** The computer signs each connection with the key the site got at linking. The browser remembers it from
  the first time and refuses a change. Settings shows its letters.
- **What comes through counts as the owner signed in from afar.** Each request is made to the app's own loopback
  address with the LAN marker, the remote marker and `x-pb-site` (the owner's decision of 28 December 2026,
  `docs/DECISIONS.md` entry 20). A browser cannot set or drop them. So it may use "Run in
  terminal" and a bot's browser, and everything that answers "on this computer only" answers 403: the
  vault, the access settings, linking, this section itself, the logins of the AI tools, renaming and opening files,
  stopping a process, the folder window.
- **A browser signs itself out** with one word inside the sealed connection. The computer forgets that browser and
  ends every connection it has; other browsers stay. Its sign-in at the site stays too. One that nobody here has
  answered for stays in the inbox, or a stranger could take the notice away by leaving.
- **Little passes.** The methods the app uses, a short list of request headers, no cookie in either direction, no
  redirect followed, 32 MiB for a body, 64 requests at a time for a browser.
- `site_open` stays out of backups, like `site_link`.

## Trying it without the real site

```
node deploy/site/local.mjs 8788
PROJECTBOT_ACCOUNT_URL=http://localhost:8788 PORT=5499 DATA_DIR=<a scratch folder> node --import tsx server/index.ts
```

The local site shows each code on the page instead of sending it, and keeps its database in memory (or in a file given
as the second argument). Open `http://localhost:8788/app` and the scratch app's Settings, Access. A computer's address
is `<16 letters>.localhost:8788` there, which a browser finds by itself.

On 27 December 2026 the headless Chrome on the owner's computer (159) passed no WebSocket frame after the handshake,
to this site or to a plain TCP server, while Edge and Node did. If the opening page stays at "Reaching ...", try
another browser before looking for the fault here.

A headless Edge with a fresh profile signs itself in to the Microsoft account of Windows and brings that account's
extensions along, which once stopped a run in the middle. Start it with `--guest --disable-sync
--disable-extensions`.

## Putting it on projectbot.me

Done on 28 December 2026, on the owner's word. What was set up, for whoever has to do it again or elsewhere:

1. **The database.** `npx wrangler d1 create projectbot-account`, its binding in `wrangler.toml` as `DB` with
   `migrations_dir = "migrations"`, then `npx wrangler d1 migrations apply projectbot-account --remote`. A new file
   in `deploy/site/migrations` is applied the same way, before the deploy that needs it.
2. **Mail.** `npx wrangler email sending enable projectbot.me`, `[[send_email]]` with the name `EMAIL`, and
   `MAIL_FROM` in `[vars]`. On the free plan mail goes only to addresses that were verified in the dashboard, which
   is enough for the owner alone. For everybody it needs the Workers Paid plan (5 dollars a month at the time of
   writing, 3,000 mails included). Which of the two the account is on was not looked up.
3. **Google.** In ProjectBot's own Google project, a second client of the kind "Web application" with the return
   address `https://projectbot.me/auth/google/back`. Its ID is `GOOGLE_WEB_CLIENT_ID` in `[vars]`, its secret was
   set with `npx wrangler secret put GOOGLE_WEB_CLIENT_SECRET` from the clipboard. It asks for the address only. The
   first secret Google made for it was shown on screen, so it was switched off and a second one is in use. While the
   Google app is in testing, only the people listed there as test users get through.
4. **Opening computers.** A Durable Object binding `RELAY` for the class `Relay`, a migration that names it under
   `new_sqlite_classes` (the free plan takes no other kind), and a route for `*.projectbot.me/*` beside the one for
   the name itself. In the dashboard: a proxied DNS record for `*`. Without the binding the site runs as before and
   shows no Open button.
5. **Who may sign in** is everybody, as long as the secret `ALLOWED` is not set. `npx wrangler secret put ALLOWED`
   with addresses separated by commas closes the site to all others.

**Deploying.** Other sessions work on the same Worker (`docs/OWN-APP.md`), so never deploy the folder as it lies
there. Unpack `git archive HEAD deploy/site` into an empty folder, run `npx wrangler deploy --dry-run` there and
read the list it prints: `RELAY`, `EMAIL` and `DB` must be in it, or that deploy would close every account. Then
`npx wrangler deploy`, and look at `/api/ways`, `/app` and `/oauth/google/token`.

Each way to sign in shows on the page only when its part is there. With neither, the page says that accounts are not
open yet.

## Opening a computer from the site

This is the part OpenBot's web app has. What was read in other apps is in `Research/web-app.md` (local) and on the
Owner Pages under "Learned from others".

### How it works

1. **The computer connects out** to the site (`wss://projectbot.me/api/computer/relay`) and keeps that connection,
   with a short "ping" every 30 seconds. Nothing on the computer is opened. WebRTC, which OpenBot uses first, needs a
   native module in Node, which this project does not allow.
2. **A room per computer** at the site (a Durable Object that sleeps between messages) joins that connection with the
   browsers'. Each frame to the computer carries one byte for its kind and four for the browser it belongs to.
3. **End to end.** The browser sends a fresh public key (ECDH P-256). The computer answers with its own and signs
   both with the key it was linked with (ECDSA P-256). Both derive two keys (HKDF-SHA-256), one for each direction,
   and seal every frame with AES-256-GCM and a counter. All of it is built into browsers and Node.
4. **Inside**, the browser first says what it is called ("Edge on Windows"), then
   sends requests and gets answers in pieces of 48 KB, so that a stream arrives as it is written. The computer
   packs pages, scripts and data (gzip) for a browser that says it can unpack them, and flushes with every piece
   the app writes. The way through the site is the slow part: the app's scripts shrink to about a quarter.
5. **A place of its own per computer** (`<16 letters>.projectbot.me`). The page there holds the connection, shows the
   app in a frame, and a service worker hands every request of the app to that page. The app's client uses no
   WebSocket of its own, so it runs unchanged.
   The opening page waits for a controller even when a worker is already active. On a reload it can
   ask the worker to claim the page. Only a GET for an app frame that reaches the site receives
   the script-free `data-pb-missed` page. That mark lets the browser replace the frame once on the
   same connection. API requests, sign-in steps and writes never get this treatment (PM-1972).
6. **The address follows the app.** The page looks a few times a second where the app in the frame is, and keeps
   that behind the `#` of its own address and in its title. A reload, a bookmark or a link from the Home Screen of
   a phone goes there again. When the sign-in has ended meanwhile, the place is kept in that tab over the way round
   by the account.
7. **Long answers** (a terminal, the Preview's picture). While one is coming, the page writes to the service worker
   every 20 seconds, so that a browser does not end the worker as idle. When a worker starts again all the same, the
   page tells the computer to stop what the one before had asked for.
8. **The app's files stay in the browser.** The service worker keeps what the app serves outside `/api/` and marks
   as its own to keep: a file that never changes under its address is not asked for again, and for one with a mark
   of its content (an ETag) the computer is asked whether the mark still holds, which costs a few bytes. Nothing
   under `/api/` is kept, so no project, chat or file of the owner's. Signing the browser out empties it.

9. **Webhooks** use the same connection (`docs/WEBHOOKS.md`, "From the internet"). `POST /hooks/<computer>/<address>`
   becomes one frame of its own kind, and the computer's answer another. It reaches what takes webhooks and nothing
   else of the app. This is the one thing the site can read, because the sender speaks to the site. So the
   connection is there while opening is on or a routine may be called from the internet, and it no longer means that
   opening is allowed: the site asks its own table for that, and the computer refuses every browser while it is off.

### The review

Done on 27 December 2026 by the session that built it, read again by another one on the 28th, and rewritten when the
code from the authenticator app went. The owner has not read it yet, and nobody outside has.

| Somebody who                                       | gets                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| takes over the owner's mailbox or Google account   | **every computer that allows opening**, until the owner signs that browser out        |
| steals a signed-in browser's cookie for the site   | the same. It counts as that browser, so no new one shows                              |
| copies the site's database                         | addresses and hashes. No key that opens a connection                                  |
| listens at the site without changing it            | sealed bytes, their size and time                                                     |
| stands between as the site with a key of their own | a browser that refuses, unless it is its first time with that computer                |
| makes another website send requests to the address | nothing: a write needs the address's own Origin, and the cookie is SameSite=Strict    |
| gets code to run in one computer's pages           | that computer's session. Not the account, not another computer: each has its own name |
| knows or guesses the address of a webhook          | nothing without its secret. The site sees the body of a call, never the secret        |
| guesses email codes for an address                 | 100 tries a day: about 1 in 2,700 for a whole year, with 20 mails a day to notice     |
| has a browser that is signed in, then loses it     | until the owner signs it out, or 30 days without use                                  |

The account's own side (`deploy/site/account.mjs`) was read again on 28 December 2026, because it now guards every
computer: the secret in the hash, the rule for Google addresses and forgetting the counters come from that. Known and
left: somebody who asks for 20 codes for the owner's address keeps the owner from getting one that day. Browsers that
are signed in stay so, and Google works.

The first two rows are the price of having no code. A second step on the mailbox and the Google account is the
protection, and the Settings section says so before opening is turned on.

**The limit.** The site serves the script of the opening page. A site that turns hostile, or is taken over, while the
owner uses it can hand out a script that does what it likes with that session, or name a sign-in that does not exist. The
sealing protects against a site that only listens, not against one that lies. The same is true of every web app that
is opened in a browser, OpenBot's included. Who needs more than that uses `ssh -L` (`docs/SERVER.md`).

**What a signed-in browser can do** is much of what the owner can do at the computer: read the tracked folders, drive the bots, run
a project's launcher, watch and steer a bot's browser. Until 28 December 2026 it had a LAN device's rights only. The
owner then decided that the site is the one way in from other devices, with everything. A bot's folder
is where it starts and no wall (`docs/TEAM.md`), so this reaches further than the projects. Opening stays
off until the owner turns it on, and the Settings section says what it opens.

**Not covered.** On 28 December 2026 a computer was linked, opened and signed out again on the live site,
through the Durable Object, still with the code. Without it, that was done on the local copy of the site only. The opening page was tried in Edge, at two widths.
The Preview's picture came through the service worker for 80 seconds without a break. A stream that runs for an
hour was not tried, nor a browser that ends its worker in the middle of one.
