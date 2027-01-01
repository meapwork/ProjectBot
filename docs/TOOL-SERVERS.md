# Connected tools (MCP servers)

An MCP server gives a bot the tools of another program or an online service. The owner connects one per project
under **Tools and other apps** (the ⋮ menu of a project or a bot) and chooses which bots get it.

Open the menu on the computer running ProjectBot to set up tools or manage the vault. On another
device the chat skips the five-second check for tool suggestions. A bot can still ask for a key.
You can dismiss the request there or add the key on the computer (PM-1968).

## Connecting one

- **On this computer:** a command, such as `npx -y @example/mcp-server`. It is split into a program and its arguments
  and never goes through a shell. It runs in the project's folder with the owner's rights on this computer. On Windows
  the user and machine path are read again when the process starts, so a program installed after this app opened can
  still be found. A PATH set for that process is left as given (`server/agents/windowsPath.ts`).
- **On the web:** an `https://` address (streamable HTTP). `http://` works for this computer's own servers only.
- **Keys** come from the vault (`docs/VAULT.md`). A program finds them under their variable; an address gets one, as
  a bearer token.
- **A sign-in** on the service's web page, for an address that wants one. See below.

Connect starts or calls the server once, asks for its tools and saves it only when it answers. An edit that changes
only who uses it is not tried again. When a program prints a key as it fails, the message hides the value.

## Signing in on a web page

Most online services have no key to paste. Connect then shows whose page it is, the owner opens it, signs in and allows
ProjectBot, and the server is saved once it answers with the new sign-in (`server/toolServers/oauth.ts`, `signIns.ts`).
It follows the authorization part of the MCP specification of 2026-07-28.

- **No bot gets the sign-in.** A bot's CLI calls `/api/tool-proxy/<id>` of this app with the token of its own session.
  The app looks on every call whether that bot may use the server, puts the sign-in in place of the token and passes the
  answer on (`proxy.ts`). A 401 of the service never reaches the CLI, which would start a sign-in of its own.
- **It is kept** in `tool_sign_ins`, encrypted with the key of the vault, and renewed by the app, once for all calls that
  wait for it. When the service no longer renews it, or a tool needs more rights, the bot is told and the list offers
  **Sign in again**. A service that only did not answer ends nothing.
  The sign-in is locked to the server's address, so it opens for no other one. After a new sign-in a bot's CLI starts
  again, because one that started without it had given the server up.
- **When the renewal gets no answer**, the old sign-in is used while it is valid, and the next try is half a minute later, so
  that not every call waits for it (PM-1787).
- **Addresses in it come from strangers.** They must be https and public, unless it is the server's own host. No redirect
  is followed, and the app connects to the address it checked. PKCE is a must. The answer counts once, for 10 minutes, and
  only from the service it was asked of (`state`, `iss`).
- **One rule is looser than RFC 9728:** a server's description may name its origin or a folder above it instead of its
  exact address, because many do.
- The app makes itself known to the service anew for each sign-in, because its port can change. Services that accept only
  apps registered by hand (GitHub is one) ask for a client ID, and the form says which address to register.
- **It says who asks.** Every request of a sign-in carries `User-Agent: ProjectBot`. Coda answers 403 to one without.
- **Two return addresses.** A vendor answers to `http://localhost:<port>/api/tool-sign-in/back`. Many register an app
  only with a return address of a shape they know (Gamma, Dropbox, IFTTT, Lark, Feishu, Clarify, Monarch, Picsart take
  `/callback` and `/oauth/callback`), and each says no in its own words. So a refused registration is tried once more
  with `/oauth/callback`, which `server/index.ts` hands to the same route (`backPath` in `signIns.ts`). Tried for real
  with Gamma on 2026-12-28.
- **A vendor that registers nobody** may read about an app at an address instead (`client_id_metadata_document_supported`
  in what it publishes). Then ProjectBot names itself `https://projectbot.me/oauth/client.json` and the answer comes back
  over the site's return page (`docs/OWN-APP.md`). A vendor that registers apps is still asked to, since that needs
  nothing from the site.
- A bot that may run commands could call that address itself with its session's token. So its CLI's question before each
  tool is no lock, as with keys.

`node server/toolServers/webFixture.mjs 5498 75` is a small server with a sign-in whose tokens last 75 seconds.

## Services by name

"Connect" begins with Craft Anything, a program on this computer, then a list of 450 services (`shared/toolCatalog.ts`),
the popular ones first, so nobody has to look for an address. Before a search the dialog shows the first 60 and says
how many more there are: the whole list is slow to draw. "Something else" is the form for the rest, and "Add
custom" in the Marketplace opens it.

**Craft Anything** connects `craft-anything-cli mcp` when that program is already installed. Otherwise **Install and
connect** downloads the official build for this computer from its GitHub release, checks the checksum published with
that release, and keeps only the command-line program under this app's data folder. Nothing runs until that button. A
redirect off GitHub is refused. A bot that may only read still cannot be given it. The same button is there when a bot
suggested that command and the program is missing (`server/toolServers/craftInstall.ts`). Adding the Marketplace
skill Rebuild from a look opens the same step when the project does not have it yet.

A service is one of four kinds (`how`):

- **`page`:** the owner signs in on its web page.
- **`client`:** the same, but the service lets in only apps registered with it by hand: Google, Slack, Asana, Box, HubSpot
  and X. The form shows the steps, the page to open and, where it is wanted, this app's address. That address has the
  app's port in it, so after a change of port it has to be registered there again. Google does not need it.
  Where ProjectBot has a registration of its own (Google's apps, Asana and HubSpot), the form shows no steps and the
  owner only signs in. "Use a client of my own" brings the steps back (`docs/OWN-APP.md`).
- **`key`:** with a key from the vault: Render, RevenueCat, OpenPanel and Tessie, which sign in only apps on their own
  lists. The key is sent as `Authorization: Bearer`. None of the four was tried with a real key.
- **`open`:** for everybody.

**A header of its own for a key.** A server added by its address takes its key as `Authorization: Bearer` unless the
owner names another header for it in the form ("Header for the key", for example X-API-Key). Such a server reaches every
CLI through this app (`proxy.ts`), which adds the header, so no CLI is told the key or the header's name. Names that
this app or the connection sets itself are refused (`OWN_HEADERS` in `shared/toolServers.ts`). One header, for the one
key a web server gets. It was tried with a made-up server, in the tests and through the form of a running app (2026-12-29: refused
without the header, connected with it, and the key arrived in that header alone), not with a real service.

**One client for a vendor.** What the owner made for Gmail is used for the other Google apps as well, in any project
(`setup` in the list, `clientAmong` in `signIns.ts`), and comes before ProjectBot's own. It goes only to services of the list with the same setup, and only
to the sign-in it was made for. Google Analytics has a setup of its own, because Google does not say that its quick page
covers it.

**No more rights than needed.** Google's servers offer every right they have, for Gmail even full access to the mailbox.
`scopes` in the list says what to ask for instead, looked up by the address on this computer. When a tool needs more, the
list of connected tools offers to sign in again with it. The addresses ending in `/mcp/v1self` leave out Google's tools
that send mail and share files.

`node --import tsx scripts/check-services.ts` asks each service what it says in public, without signing in; run it before
a release. All 425 of that day answered on 2026-12-28 (asked together, a few are slow for a moment and answer when asked
again). It cannot show that a service lets ProjectBot in: only a sign-in proves that.

**What was tried on 2026-12-28.** For each of the 230 `page` services of the first 263 the app's own steps were run up to the vendor's
page: find its sign-in, register ProjectBot, open the page. Every one showed its login or consent page, some only in a real browser because they turn a script away. Two were seen by the script alone, which got no proper page: Railway (its page wants a cookie) and Adspirer (an empty page). Signed in to the end and tools listed: Notion, Google's nine, Asana
(52 tools), HubSpot (44) and Gamma (32). The others stop at the login page, so what comes after it is untested there.
Those registrations left unused clients named ProjectBot at the vendors.

The 162 added from Grok Bot’s list the same day were tried the same way, but most by the script alone: 135 answered
it with a login or consent page, and Binance, Padlet, Rootly and Mux showed theirs in a real browser after turning the
script away. A page that a script gets can still fail once it runs in a browser, so these are less sure than the
first 230. The other 23 list their tools to everybody. No sign-in was finished at any of them.

The 25 added on 2026-12-29 were tried the same way. Thirteen showed their login or consent page to the script.
Midjourney, Ideogram, Dodo Payments, Instant, Plaid and Storyblok showed theirs in a real browser, where Midjourney
and Instant asked at once whether ProjectBot may come in (nobody pressed yes). Six list their tools to everybody.

**Where the list comes from.** The first 66 were chosen by hand. The rest are the apps of OpenBot's catalog (281 on
2026-12-28) that ProjectBot can connect, with names and descriptions of our own. Left out: those that turned ProjectBot away when tried (eToro,
Salesloft, ServiceM8, YNAB and ZoomInfo take only apps they chose, TradingView blocks the page, Affinity, Allo,
Public and SonarQube Cloud refuse the page about ProjectBot, Omnisend wants its key in a header of its own), and Era,
whose rights name billing.

On 2026-12-28 the plugins of Grok Bot’s marketplace were read too (711, most of them skills without a server). For each
name that was not in the list yet, an address was looked for in the official MCP registry, where a name is proven by
its domain, and at the usual places on the vendor’s own domain. 162 of those let ProjectBot in and are in the list,
Binance among them. Left out: Docusign, Gong, Chargebee, Similarweb and Front take only apps they chose; Xero,
Alpaca, Nubank, Expensify and PagerDuty turned ProjectBot away; Keboola’s address depends on the region of the
account; and names whose only address belongs to somebody else. For QuickBooks, Microsoft’s apps, Snowflake,
Databricks and the rest (about 360 names, many of them skills with no server) no address of the vendor’s own was
found.

On 2026-12-29 the same was done for 159 well-known names that other assistants offer as connectors, written down
by hand, because the directory they are in could not be read by a program. 104 were not in the list, 35 answered at
their own domain, and 25 are in the list now: Midjourney, Suno, Vimeo, Plaid (its dashboard for developers, no bank
accounts), Mercado Pago, Honeycomb, Instacart and Squarespace among them. Left out: LSEG, PitchBook and Thumbtack
take only apps they chose; New Relic answered the registered app with an error of its own; Cortex wants an address
per account; Scorecard could not read the page about ProjectBot; Zillow, Medium and Morningstar answer in a way the
app does not follow. Freepik sends on to Magnific, which is in the list.

**What can move money** (payment, bank, card, broker and crypto services, 25 of them, PayPal and Binance among them) is in the list
since 2026-12-28, the owner's decision, with a warning on each: "Can move your money", "Can buy and sell with your
money", or what it sees where it only reads. The warning says what the rights the vendor offers allow, read from its
public metadata. No sign-in was finished at any of them, so what their tools do is not tried. A bot gets such a server
only when the owner ticks it for that bot, like every other. `MarketplacePage.test.tsx` fails when one of them loses
its warning. Not looked at:
programs that run on the computer (Obsidian, Firecrawl, Brave Search), which "Add custom" takes by their command.

Not in the list (`LATER` gives the reason for each, and the search shows it): services that let in only apps they chose
(Figma, Meta, Shopify) and those without an official server (YouTube, LinkedIn, Telegram). Many can still be tried
by address.

## Who gets it

A chosen bot gets a server from its next message. These do not, and the list says why:

- **A bot that may only read.** A server's tools can write files or act online whatever the bot's CLI allows.
- **A bot that may not use one of the server's keys.** The vault decides who has a key. A bot that has one can also
  read it.

Bots on all five CLIs can have them. A subagent gets only the tools the owner ticks for it.

## Subagents

Edit a connected server and open "Subagents that may use it". Nobody is asked while a subagent works, so each tool is
ticked by name and none is ticked at first. What was not ticked does not exist for the subagent.

- It has the tools only while it works for a bot that has the server too. A bot that may only read, a terminal, and work
  that began with another app or a call to a routine's address give it none. The subagent and the bot are told what is missing.
- A subagent that may only read gets none. All five AI tools can be held to the ticks, each in its own way:
  - Claude Code and Codex get the names on their command line.
  - OpenCode (PM-1788) runs as an agent whose name no project knows, where all is refused but its own reading, editing and
    the ticked tools. Its helpers and commands are off then, and so are servers from the owner's own OpenCode settings.
  - Antigravity and Grok (PM-1789) work over the direct connection then (`server/specialists/direct.ts`), ask before every
    tool, and this app says yes to the ticked ones only. Grok is told to ask even when its own settings allow everything.
    Without connected tools they run in their one-shot mode, which takes no server.
    Each was tried with a real CLI that was told to use a tool without a tick.
- Only tools whose names are letters, digits, "-" and "_" can be ticked: a CLI rewrites other names, and two
  could become one.
- Another command or address clears the ticks. The same name may be something else there.
- A server on the web with a key or a sign-in is reached through this app with a token made for that one attempt
  (`server/toolServers/subagents.ts`). The app looks at the owner's ticks and the bot's rights on every call, so taking
  one away counts at once. A program on this computer or an open server on the web keeps what it was started with until the attempt ends.
- A program with a key gets it as a bot's does: the subagent's own commands could read it.

## Suggested by a bot

Ask a bot for something its tools cannot do and it may suggest a server (`suggest_tool_server`). The suggestion appears
under Connected tools with the bot's reason and the exact command or address. Nothing is started, called or downloaded
for it. "Look at it" opens the usual form, filled in, with the folder it would run in; only Connect runs it.
A suggestion of Craft Anything says Install and connect when that program is not on this computer yet, and Connect
when it is. That button fetches the official build when it is missing, checks the checksum, and connects it for
the bot that suggested it. Choose bots opens the form first, so the owner can pick who else may use it. The same
suggestion waits in that bot's chat, and the button there does the same thing. Nothing is downloaded until the
owner presses it.

- A bot can suggest one only in work the owner gave it, not in a routine or for another bot, and at most 5 wait per project.
- Characters that are not seen or that change the reading order are refused.
- When the command uses a file of the project, the form says that a bot could change later what it does.
- The bot may have found the command on a page a stranger wrote. Check who publishes the program before connecting.

## How it reaches the CLI

**Claude Code and Codex.**
`server/toolServers/attach.ts` adds the servers to the command that starts the bot's session: `--mcp-config` for Claude
Code, `-c mcp_servers…` for Codex. Nothing is written to the project or to the CLI's settings. The command holds names of
variables, never the keys. A program does not see the bot's other keys, the app's board token or a GitHub token
in its environment.

**Antigravity, Grok and OpenCode** take the servers when their conversation opens (`acpServers`, over the Agent Client
Protocol).

- No key goes along, because Antigravity writes what it gets there into its file of the conversation. It keeps this app's
  own session token there too, which works only on this computer. A program
  finds its key in the environment, and a server on the web with a key is reached through `/api/tool-proxy/<id>`, like one
  with a sign-in.
- The question shows the tool, the server and what it is called with. OpenCode leaves the last out of its question, so the
  app takes it from the notice just before.
- Antigravity gives up on a program that prints anything else than the protocol. Connect is more patient, so such a server
  can be connected and still be missing there.

OpenCode asks for nothing by default. For connected tools ProjectBot tells it to ask, also when the bot works "As its AI
tool is set up". A project's own `opencode.json` could switch that off again, so a bot with connected tools runs there as an
agent of its own whose name no project knows: what `agent.build` says does not count for it, and OpenCode's subagents
are off. Grok follows its own settings there: with `always-approve` it uses connected tools without a question.
Choose "Change files, and ask me for the rest" for such a bot. Both were seen with real bots.

Meta's Muse models (such as `opencode-go/muse-ember-1.1` in OpenCode) refuse a whole request when
one connected tool's input schema refers back to itself (`Recursive JSON schemas are not currently
supported`). When a bot's turn fails with that error, ProjectBot asks the bot's connected servers
for their tools and checks each input schema for a loop by `$ref` or `$dynamicRef` through JSON
pointers, `$anchor` or `$id` (`schemaLoops` in `server/toolServers/check.ts`). It leaves the
servers with a loop out of that session (`AgentSupervisor.restartWithoutTools`), restarts the same
conversation, and lets the bot go on from the message that is already there with a short note
instead of repeating it. It tries this once for a message. A server that does not answer or needs
a sign-in again is not named, and the original model error stays in the chat.

When a server changes, the conversation goes on with the new list. With each of the three a server was added, removed,
changed and taken away by "Only read" in one conversation, and a removed program was not started again.

ProjectBot allows none of these tools ahead. Claude Code asks before each one unless the bot's rules or your Claude Code
settings allow it. Codex asks too, except for tools that the server itself marks as only reading.

A CLI also loads the MCP servers of its own settings, and Claude Code those of a project's `.mcp.json` that you accepted.
ProjectBot neither lists nor removes those.

## Limits

- Settings are answered on this computer only, never from another device.
- What a server answers is outside text. Bots are told to treat it as information, not as instructions, but a server
  you do not trust can still mislead a bot.

`server/toolServers/fixture.mjs` is a small server for tests and for trying this by hand.
