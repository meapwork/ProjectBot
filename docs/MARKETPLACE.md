# Marketplace

A page in the main menu with things that are ready to add to a project: bots, skills, subagents and apps.

- **Bots** and **Subagents** are in `shared/marketplace.ts` (two subagents in `client/src/components/starterSubagents.ts`).
  Adding one opens the ordinary form with its words in it, so the owner reads and can change everything before it exists.
  Nothing in a listing has rights of its own.
- **Skills** (`docs/SKILLS.md`) are in the same file, and open in the same way before they are saved.
- A bot marked "Does not change files" begins with the rules of its project, with "Only read" as its work. The form
  waits for those rules, so a listing never gives more than the project does. The owner can still change them there.
- **Apps** are the 450 services of `shared/toolCatalog.ts` (`docs/TOOL-SERVERS.md`). The popular ones come first, then the
  groups. Each says what it takes to connect it, and what can go wrong where that matters ("Can spend your ad money", "Can move your money").
  A service that ProjectBot has an app of its own for says "You sign in there", like the ones that need no setup
  (`docs/OWN-APP.md`).
  Apps people ask for that cannot be connected yet are at the end with the reason, and the search finds them too.
  Each service shows its vendor's own icon in its own colours (`ServiceIcon.tsx`), from a file in
  `client/public/service-icons` that comes with the app, so nothing is loaded from a vendor. `scripts/service-icons.json`
  says where each was taken from. A new service needs its real icon too, 96 px as WebP with the service's name: a test
  fails without it. Never draw one. Skills and subagents each
  have their own drawn icon and colour. Connect opens the form for connected tools with the service chosen. "Add
  custom", beside the search, opens that form for any other MCP server, by its address or its command.
- What is there already says Open. Bots and subagents are known by their name, apps by their address. A bot the owner
  renamed is offered again.

## Adding a listing

Write it for this app. Nothing is copied from another marketplace. Say what it does for the owner in one sentence, and
tell the bot how to work, what to say when it cannot, and what never to do. `MarketplacePage.test.tsx` checks lengths
and double names.

Nothing is loaded from the internet, and nobody can publish here.

## What to ask first

Each ready-made bot has three first tasks (`first` in `shared/marketplace.ts`), shown in its empty chat. A press puts one in
the message box, to be sent or changed. One that ends with a space is unfinished, shown with "…", and waits for the rest. A
bot is known by its role, so it keeps them under another name; a role of your own gets three general ones. The empty chat
and the list say what the bot does in a sentence, or show your own instructions, cut after four lines.
