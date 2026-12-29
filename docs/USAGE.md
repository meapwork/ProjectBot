# Usage

Settings, Usage shows two things: how much of its plan every login has used, and what the bots and subagents used.

## Limits

Each login has its own card, read the way `docs/TEAM.md` describes (`server/accounts/usage.ts`).
"Next" marks the login that new work without a chosen login starts on. It is asked of the same code that picks it
(`AccountService.pick`), but does not know of a login that is resting after a failure.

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
- There is no price. Most logins are subscriptions, and what a tool calls cost is its list price.
- Work in terminals is not in it, and nothing from before this was added.
