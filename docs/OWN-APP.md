# ProjectBot's own app

Some services let in only apps that were registered with them by hand. Until now the owner of every ProjectBot had to
register one: a project at Google, a client ID, a secret. ProjectBot now brings its own registration, so connecting
such a service is a sign-in and nothing else.

Google is the first: Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Contacts and Analytics. Asana and HubSpot
followed on 28 December 2026. Notion, Linear and the other `page` services never needed this. They accept any app
that makes itself known at the sign-in.

## How a sign-in goes

1. The form says "ProjectBot signs you in with its own Google app, so there is nothing to set up".
2. The app asks `https://projectbot.me/oauth/google/token` whether it is ready. If not, nobody is sent to Google, and
   the form says to try later or to use a client of one's own.
3. The owner signs in on Google's page. Google sends the code back to the app on this computer, as before.
4. Google gives a sign-in only for a code and the app's secret. A secret in a program on everybody's computer is no
   secret, and Google asks that it is never put in a repository. So the app sends the code, with the proof that it
   began this sign-in (PKCE), to projectbot.me. That adds the secret, asks Google and passes the answer back.
5. The sign-in is locked into the data folder as every other. Renewing it goes the same way, about once an hour.

What a bot does with the tools goes from this computer straight to Google. Only the two exchanges pass projectbot.me.

## What is where

| Thing                                                            | Where                                                          |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| The registrations, with their rights                             | `shared/ownApp.ts`                                             |
| Choosing between the owner's client, ours and a new registration | `start` in `server/toolServers/signIns.ts`                     |
| The site and the exchange                                        | `deploy/site/` (a Cloudflare Worker with pages)                |
| Tests                                                            | `server/toolServers/signIns.test.ts`, `server/ownSite.test.ts` |

A client ID is public. It only names the app on the vendor's page. The secret is a secret of the Worker and is in no
file, no card and no chat.

## Rules of the exchange

Keep these. Its tests are in `server/ownSite.test.ts`.

- It keeps nothing and writes nothing down.
- Only this app's client ID, and only the two kinds of request a sign-in has.
- A code needs its PKCE proof and a return address on the asking computer (`localhost`, `127.0.0.1`, `[::1]`). A code
  that somebody else got hold of is of no use here. For a vendor of the return page (below), the return address has
  to be that page and nothing else.
- A request from a web page (one with an `Origin`) is refused.
- Each vendor has its own address (`/oauth/<vendor>/token`), its own client ID and secret, and one token address
  that is written in the Worker. It asks that address only and follows it nowhere else.
- A vendor whose client ID or secret is not set answers 503, and the app sends nobody there.
- 30 requests a minute for one address.
- Google's own answer goes back unchanged, so the app tells an ended sign-in from a bad moment as it does without it.

## The return page

Asana and HubSpot return to one fixed https address only, so they cannot return to a port on somebody's computer.
For them the sign-in names `https://projectbot.me/oauth/back` (`back` in `shared/ownApp.ts`). The app puts its own
port at the start of the state (`5480.<secret word>`), and the page sends the browser on to
`http://localhost:<port>/api/tool-sign-in/back` with the same answer.

- It sends on to `localhost` only, and only for a state of that shape. Anything else gets a plain 400.
- It keeps nothing. The code in the answer is of no use without the PKCE proof, which never leaves the computer.
- The app there knows the rest of the state, and refuses an answer it did not ask for.
- The owner's own client never uses it. That one returns to the computer as before.

## The page about ProjectBot

Some vendors register nobody and read about an app at an address instead. ProjectBot's is
`https://projectbot.me/oauth/client.json` (`CLIENT_PAGE` in `shared/ownApp.ts`, the file
`deploy/site/public/oauth/client.json`). It says the name, the links, the return page as the only return address, and
that the app has no secret. The app uses it as its client ID where a vendor says it reads such a page and has no
registration, or refuses the registration. No exchange is involved: the code becomes a sign-in between this computer
and the vendor, with PKCE.

- The file and `CLIENT_PAGE` have to say the same address, and the file the same return page as `BACK_PAGE`. A test
  reads the file.
- Never add a secret or a second return address to it. Whatever is in it, every vendor trusts.
- ElevenLabs and Tableau showed their sign-in page for it on 28 December 2026. No sign-in with it was finished yet.
  Affinity, Allo and SonarQube Cloud say they read such a page and refused this one.

## Rights

`scopes` in `shared/ownApp.ts` is all that Google's consent screen has for this app. A sign-in asks for what its
service needs (`scopes` in `shared/toolCatalog.ts`) and never more than this list. A tool that needs a right outside
it gets "Fill in a client ID of your own". A test fails when a listed service wants a right the app does not have.

## A client of your own

"Use a client of my own" in the form is the way of before. Then nothing passes projectbot.me, the secret stays on
this computer and the tools may ask for more. The owner's client always comes first where there is one.

For a test or another copy of the site: `PROJECTBOT_GOOGLE_CLIENT_ID` and `PROJECTBOT_GOOGLE_EXCHANGE` (an address, or
`none` for a vendor that wants no secret) replace what is in the file.

## The Google side

- A project named ProjectBot, with the seven Workspace MCP services, the People API and the product APIs switched on.
- One client of the kind "Desktop app" with "Use this client for an AI-powered agent".
- A consent screen with thirteen rights. Three are what Google calls restricted (reading mail, preparing mail,
  reading Drive) and seven sensitive. Analytics (to read only) uses the same client under the setup key
  `google-analytics`.
- Google Contacts: looking people up works. Its tool for the owner's own profile is refused, because it wants the
  profile right, which the app does not ask for.
- Home page, privacy and terms are the pages of `deploy/site/public/`. They have to name every product the app asks
  for, so add a product there before its right.
- The name, the logo and the links are verified and shown on Google's page. For that Google wanted proof that the
  domain is ours: a TXT record `google-site-verification=...` at the root of projectbot.me (Search Console, domain
  property). It has to stay, or the branding loses its verification.

**It is published, not verified for its rights.** Anybody with a Google account can sign in, up to 100 people in all
(Google never resets that count). Each sees "Google hasn't verified this app" first and goes on from there. When the
100 are used up, or should Google block the app, people get Google's page "Access blocked" and can still use a client
of their own.

**Verification** lifts both. The request was sent on 27 December 2026 and the Verification Center says "under
review". It went with all thirteen rights, the reasons for them (Data Access in the Google Auth Platform) and a film
on YouTube, unlisted, that shows the sign-in for each product with the client ID in the address bar and a bot using
each right. Google answers by mail to the app's contact address, often with questions first. For the three restricted
rights it wants a security assessment by a lab (CASA) before it approves them, and again every year, which costs
money and weeks. Dropping those three rights is the other way out: then Gmail and reading Drive need a client of
one's own again. What Google asks next is for the owner to answer. Do not switch the app between testing and
production meanwhile: Google says that delays the review.

Google's first mail, a checklist, came on 28 December 2026 and was answered on 29 December. The answer covers each
right, the AI tools and what they do with data, and how to test the app. For that test there is a public copy of the
code at https://github.com/meapwork/ProjectBot, without the owner's planning data. It is made by hand from this
repository and does not follow it. A second film, also unlisted, shows the AI training tick at work and each result
inside the Google product. Two things were told to Google openly: its consent page still shows the earlier blue logo,
and the films show Contacts and Analytics without any data, because the test account has none.

**Google data and AI training.** Google wants no data from its APIs to reach an AI that trains general models on it.
People use their own AI plans here and the app cannot see that setting, so the owner ticks each AI login for which
training is off (Tools and other apps, `server/toolServers/training.ts`). Until every login a bot may run on is ticked,
the proxy refuses its calls to `*.googleapis.com`. A subagent needs all of them. A tick is lost when another account
signs in there. Fast control has a tick of its own while it is on, because a bot may write what it read into a goal
(docs/REALTIME.md). The check is made at the call to Google. What a bot read before can go on from there unchecked: to
other bots it writes to, into its memory, to another app that asked it, or to a login it gets later. The privacy page
says so.

The film was made from a scratch copy of the app. Google's page for choosing an account lists every Google account
of the computer, so that list is covered in the film. A new film needs the same care.

Google counts every call against this project. Should Google bill for calls one day, the project has no billing account
and the calls would stop instead.

## The site

`deploy/site/` is a Worker named `projectbot-site` on projectbot.me (and `www`, which is sent to the one name).

```
cd deploy/site
npx wrangler deploy
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put CONTACT
```

Another session's unfinished work may be in this folder. Then publish what is committed and nothing else:
`git archive HEAD deploy/site | tar -x -C <an empty folder>`, and `npx wrangler deploy` from there. The account pages
and the relay live in the same Worker (`docs/WEB-APP.md`), so run `npx wrangler deploy --dry-run` first and look for
its bindings (RELAY, EMAIL, DB), and afterwards see that `/api/ways`, `/app` and `/oauth/google/token` answer as
before. In Git Bash wrangler does not find Node on this computer. PowerShell does.

`CONTACT` is where "Contact" leads (a `mailto:` or `https:` address), so no address is in a tracked file. For a
new secret: "Add secret" on the client's page at Google, put it into the Worker, then disable the old one there.
A Worker knows `redirect: 'manual'` and `'follow'` only. `'error'` makes every request fail.

## Other vendors

| Vendor           | Can ProjectBot bring an app?                                                       |
| ---------------- | ---------------------------------------------------------------------------------- |
| Google Analytics | Done, with Google's project. Tried live: Google's server lists its four tools.     |
| Asana, HubSpot   | Done on 28 December 2026. Tried live: Asana's server lists 52 tools, HubSpot's 44. |
| Slack            | Only apps in its Marketplace, or made inside the workspace, may use its server.    |
| Box              | The admin of each company registers the app.                                       |
| X, X Ads         | The one who registers pays for everybody's use.                                    |

So Slack, Box and X still show their steps in the form.

**The Asana side.** An app named ProjectBot of the kind "Asana MCP" in the developer console of an Asana account that
belongs to the same Google account as the Google project. Its redirect URL is the return page, and it is distributed
to any workspace. That account is on Asana's free plan.

**The HubSpot side.** An MCP connector named ProjectBot in a free HubSpot account of the same Google account, with
the return page as its redirect URL. HubSpot has not verified it, so everybody who connects sees "You're connecting
an unverified app" and has to type "I accept the risk". Getting it verified (or listed) at HubSpot is the way to take
that away.

To bring an app to another vendor of this kind:

1. Register it there with the return page as its redirect address.
2. Add the vendor to `VENDORS` in `deploy/site/worker.mjs` and to `OWN_APPS` in `shared/ownApp.ts`, and put its
   client ID into `[vars]` of `deploy/site/wrangler.toml`.
3. `npx wrangler secret put <VENDOR>_CLIENT_SECRET`, and deploy. Move the secret by the clipboard. A tool that reads
   a page shows what is in its fields, so do not read the vendor's page with one while the secret is on it.
4. Try one sign-in. A service whose address has no path (`https://mcp.hubspot.com`) is kept with a slash at the end,
   and `serviceAt` in `shared/toolCatalog.ts` finds it either way.
