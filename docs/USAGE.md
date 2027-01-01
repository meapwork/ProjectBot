# Usage

Open **Settings, AI providers & usage** to see each provider's current limits beside the report for
your bots. On a phone, the report follows the tool list. Changing the report period leaves
the current limits alone.

Choose **Today**, **Last 7 days** or **Last 30 days**. The totals count turns and separate
new input, cached input and written tokens. The daily chart stacks new input and written
tokens by tool. **View breakdown** groups the totals by bot, project or model. The period
and grouping stay in the link. **View usage report** in the drawer takes you back to the
report even if you scrolled away. Both `/settings#usage` and the old `/settings?tab=usage`
open the report with its breakdown.

## Limits

**Next login** shows up to two of the login's limits on each tool row. The percentages are
how much of the plan has been used. **All logins** replaces those meters with every signed-in
login's readings, reset times and any error from the last check. The switch stays at the top
as you scroll. This browser tab remembers your choice when you return from a tool.
Choose **Next login** to return to the compact list. When the whole pool is at its limit,
the row names one member and shows its own readings, preferring the nearest upcoming reset.
Only a login the server selected for new work has a **Next** badge under **All logins**.
**Reset** means the old window has ended and a fresh reading is due. **Refresh limits**
asks the providers again. Billed API keys have no plan meter. Settings and the drawer
show the percentage used, including on narrow screens. The rings in
the phone's Bots list show the percentage left.

In the model picker, **Account** lists the percentage left in each current window for
each login. A [green dot](screenshots/account-plan.png) means every reported window has
allowance left. A gray dot means at least one is empty or the allowance could not be confirmed.
A weekly balance alone cannot override a spent five-hour limit. **Awaiting update** means
a reset has passed. The available count includes only green logins in the pool. A login
outside the pool can still be chosen by hand. Extra credits appear separately.
**Usage unknown** means there is no reading yet. The warning beside the tool appears
only when the selected login or every eligible member of its pool is low.

Open a provider to check a sign-in. **Signed in · Checking usage…** means the login is saved
and the first reading is on its way. **Signed in · Usage unavailable** means the provider
could not return a reading. Leave the page open to see the result of a retry. A missing
reading on its own is no reason to sign in again.

**Google verification required** keeps an Antigravity login out of the pool. Verify the
account with Google, then choose **Check it now**. Allow a minute between checks. A
successful reading restores the same login, including the bots pinned to it.

Choosing a model saves its name even when the tool would pick it automatically. If an
older choice has no name, the picker shows the tool's current model when known. A pool
whose logins disagree shows the tool name until you choose a model.

**Next** marks the login that new work without a chosen login starts on. It comes from
`AccountService.pick`. An empty pool has no Next marker. A login waiting for removal stays
visible and takes no new work. A chat may have its own pin or
a temporary hold after a provider refusal. See [Pool accounts](TEAM.md#pool-accounts).

The provider's own answer is the only source, for every screen and for the choice of the next model. It is asked through
the tool, without a message, in the login's own folder (`server/accounts/probe.ts`):

| Tool        | What is asked                                                        |
| ----------- | -------------------------------------------------------------------- |
| Claude Code | `initialize` and `get_usage` on its own connection                   |
| Codex       | `account/rateLimits/read` on `codex app-server`                      |
| Antigravity | `agy usage --json`, the Gemini models only                           |
| Grok        | `_x.ai/billing` on `grok agent stdio`, never `authenticate`          |
| OpenCode    | `opencode.ai/zen/go/v1/usage` with a key added here. Not for its own |

- One login at a time, at most once in 4 minutes, and only for a login that a screen or a bot wants to know about.
- Again 30 seconds after a window has reset, even if the 4 minutes are not over.
- After a failure it waits 5 minutes, then twice as long each time, up to an hour. The last answer stays.
- `agy usage` now and then gives nothing, or hangs. It is stopped after 25 seconds and asked again after 1, 2 and then
  every 4 minutes.
- Refresh asks at once, at most once a minute per login. It ends the wait after a failure if that worked.
- What Claude Code and Codex report during a turn counts as an answer.
- Files that CLIs leave behind (Claude's status line, Codex's session logs) are not read for this.
- The tool may renew its own login while it answers, as it does whenever it runs. ProjectBot does not touch the login.

A bot can look it up with the tool `read_usage`, for a question of the owner or before long work. It gets what is left in
percent and when each limit resets, from the same readings. Logins are numbered in it: names, email addresses and error
texts do not go to a model.

Claude Code gives no reason when it has no numbers, only in its debug log. So the log of that one run goes to a file of ours,
the kind of error is taken from it, and the file is deleted (`server/accounts/whyNot.ts`, PM-1784): no connection, asked
too often, refused, or trouble at Claude. After "too often" ProjectBot waits as long as Claude Code says, up to an hour.
Without a connection Claude Code gives the last numbers it had while they still hold.

## What the bots used

`used_turns` has one row per turn of a bot and per attempt of a subagent (`server/usage/book.ts`). It keeps the names,
so the sums stay right after a bot or a project is deleted. It never has a message or an answer in it.

The tools count differently. `tokensOf` (`server/usage/tokens.ts`) turns all of them into three numbers that do not
overlap:

| Tool        | Where the count is                        | From the cache    | Thinking          |
| ----------- | ----------------------------------------- | ----------------- | ----------------- |
| Claude Code | `result.model_usage_since_last_result`    | beside the input  | in the output     |
| Codex       | `thread/tokenUsage/updated`, `last`       | part of the input | in the output     |
| Antigravity | `usage` in the answer to `session/prompt` | beside the input  | in the output     |
| Grok        | `_meta.usage` in that answer              | part of the input | in the output     |
| OpenCode    | `usage` in that answer                    | beside the input  | beside the output |

The total tells which of the ways it is. Codex repeats its last count when a conversation is resumed, so a count
without a turn, or with the same total as before, is not added.

- A turn whose tool gave no count is counted as a turn and shown as unknown, never as zero.
- Subagents run in another mode than bots, and are read in `server/specialists/runner.ts` and `events.ts` (PM-1786).
  OpenCode's five numbers all stand beside each other there. Antigravity's cache stands beside the input and is missing from
  its total. An Antigravity without `--output-format` still works, with its tokens unknown.
- OpenCode's events leave out the helpers it starts itself, so each is asked for with `opencode export` after the run.
  They count under the model of the subagent. For a bot on OpenCode helpers are off.
- A turn is listed under the model that was chosen. When Claude Code says that only others ran, it is listed under the
  busiest of those (`listedModel`, PM-1931). Codex says when it gives a turn to another model (`model/rerouted`), and that
  one is listed. Antigravity, Grok and OpenCode do not say which model answered.
- There is no price. Most logins are subscriptions, and what a tool calls cost is its list price.
- Work in terminals is not in it, and nothing from before this was added.
