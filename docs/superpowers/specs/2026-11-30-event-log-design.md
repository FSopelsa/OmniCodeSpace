# Event log for lamps

## Why

Lamps for chats you started yourself are guessed from the Claude Code log. The log only shows whether the turn has ended, so a chat stuck on a permission prompt shows green "Working" while it actually waits for you. This is data step 4 in `docs/PLAN.md`.

## Goals

- A chat waiting on a permission prompt, or on an MCP question, shows amber "Waiting for you" within a second, and stays amber until you answer, even past 10 minutes.
- Once you answer, it goes back to green.
- Works for every repo on this PC, and for chats outside any repo.
- One on/off switch per PC in the app, next to the existing "Set up on this PC".
- Chats never wait on the hook.

## Non-goals

- `PostToolUse` and the files each chat changes. It waits until the view of worktrees touching the same files exists (in `TODO.md`). Later: the view was built without it, from the files each chat's log says it edited.
- Codex events through `notify` in `~/.codex/config.toml` (in `TODO.md`). Later: Codex 0.177 has hooks in this same format, in `~/.codex/hooks.json`, so the switch writes those and leaves `notify` alone. Codex's hooks get no `async`, since Codex's own hook files don't use it, so a Codex chat does wait for each one, about as long as Node takes to start. Not yet checked: whether Codex runs hooks inside its sandbox, which would deny the write to `.git/omni`.
- Saving runs as `.jsonl` instead of rewriting `<id>.json` (in `TODO.md`).
- Lamps for runs started from the app. Those already have their own status.

## Anti-goals

- A chat that waits for you but shows green, or works but shows amber, because of an old event.
- Prompt text or other chat content in the event file. It only needs times and event names.
- Breaking or reordering anything else in `~/.claude/settings.json`.

## Approach (picked: one file per repo, plus a fallback)

Considered:
1. **Per repo, with a fallback (picked).** A hook appends to `<git-common-dir>/omni/events.jsonl`. A chat outside any git repo appends to `~/.omni/events.jsonl`. This matches tier 1 in `PLAN.md`, and keeps the later file-collision view per repo. In the last 14 days, 19 of 44 chats on this PC ran outside a repo, which is why the fallback is needed.
2. One shared `~/.omni/events.jsonl`. This is simpler, but it goes against tier 1, and the file grows across all repos.
3. Per repo through `omni enable`. Only repos that are turned on would get lamps, and the hook would load the heavier `cli.ts`.

## Design

### Events (my call: `PermissionRequest` added)

The hooks are installed user-wide in `~/.claude/settings.json`. Each one runs with `"async": true`, so Claude Code never waits on it.

| Event | Matcher | Means |
|---|---|---|
| `UserPromptSubmit` | none | working |
| `PermissionRequest` | none | waiting for you |
| `Notification` | `permission_prompt\|elicitation_dialog\|elicitation_url_dialog` | waiting for you |
| `Stop` | none | turn over |
| `StopFailure` | none | turn over, when an API error ends the turn (added after review) |

I added `PermissionRequest` because Claude Code's docs say a `permission_prompt` notification fires only after the prompt has waited about 6 seconds. In a terminal it also fires only when you seem to be away. `PermissionRequest` fires at once. The `Notification` entry stays, because it is the only event for a sandboxed network prompt, and for MCP questions (elicitation).

### Hook script (`server/event.ts`)

The script imports only `node:fs`, `node:os` and `node:path`, so it starts fast. It reads the hook's JSON from stdin, and appends one line:

```json
{"time":"2026-11-30T14:02:11.120Z","session":"<session_id>","event":"PermissionRequest"}
```

`Notification` lines also carry `"type": "<notification_type>"`. A hook fired inside a subagent adds `"agent": "<agent_id>"`, because that subagent's own log (`subagents/agent-<agent_id>.jsonl`) is where an answered prompt shows up. The hook writes nothing else from the input.

To find the file, the script walks up from `cwd` to the first `.git`, without starting git:
- When `.git` is a folder, that folder is the common dir.
- When `.git` is a file, the script follows its `gitdir:` path. If that folder holds a `commondir` file, as a linked worktree's does, the script follows that too. A submodule has no `commondir`, so its gitdir is used as it is.
- When there is no `.git`, the script uses `~/.omni/events.jsonl`.

It exports that lookup as `eventsFile(cwd)` for the reader. Any error is swallowed, and the script exits 0.

### Reader (`server/sessions.ts`)

- For each Claude Code session, `eventsFile(s.cwd)` gives the event file. Each file is read once per scan and cached by its mtime and size, like the logs.
- shortcut: only the last 64 KB of each file is read, since live chats' events are near the end. Trim or rotate the file if lamps ever need older events.
- **The rule:** compare the session's newest event with its newest user or assistant entry (`s.said`, taken from entry timestamps, not file time). Changed after the real check: Claude Code also logs hook output and system notes, after `Stop` and around a prompt, and those don't mean the chat moved on.
  - When the event is the same age or newer, the event decides. `UserPromptSubmit` means working. `PermissionRequest`, `Notification` and `Stop` mean waiting.
  - When the log is newer, today's log guess decides. This is how answering a prompt turns the lamp green again: the tool's result gets logged after the event. It also covers Esc, which fires no `Stop`.
- When the event says the chat is waiting on a prompt (`PermissionRequest` or `Notification`), `Session` gets `asking: true`. In `src/ui.tsx`, `sessionLamp` keeps an asking chat amber past the 10-minute limit. All other lamps still go dark after 10 quiet minutes.

### Switch (`server/everywhere.ts`, `server/api.ts`, `src/App.tsx`)

- `installEvents()` adds the four hook entries. `removeEvents()` deletes only those entries. Both are found by a command that contains `server/event.ts`. Both keep everything else in `settings.json`, refuse invalid JSON the same way `install()` does, and do nothing when there is nothing to change.
- `GET /api/everywhere` also returns `events: boolean`. New routes `POST /api/everywhere/events/on` and `/off` need the page token like every other write.
- The `Everywhere` panel gets one line saying whether lamps from hooks are on, and an On or Off button.

### Tests

- `eventsFile`: a main checkout, a linked worktree, a submodule-style `.git` file, and a folder outside any repo.
- The script, run as Claude Code runs it: it appends one line with only the fields above.
- The rule: a permission wait with no later log entry is asking; a later log entry means working; `Stop` means waiting; an older event is ignored; asking survives past 10 minutes.
- `installEvents` and `removeEvents`: they keep other hooks and settings, a second run changes nothing, and invalid JSON is left alone.

### Done when

On this PC, in a real Claude Code chat with the hooks on:
- A command that needs permission turns the lamp amber within a few seconds.
- Allowing it turns the lamp green.
- The end of the turn turns it amber.
- A chat outside a repo writes to `~/.omni/events.jsonl`.
- Turning the switch off removes the entries and nothing else.

`PLAN.md` step 4 and its lamp limit get updated to match.

## Left to the builder

- The exact text and placement of the switch in the `Everywhere` panel.
- How the four hook entries are grouped in `settings.json`.

## Risks

- A subagent's permission request carries the parent chat's session id, and its `agent_id`. The parent's log stays quiet both while the subagent waits and after you answer, so the reader also checks the subagent's own log. Found in review, then checked in a real run, where the event's `agent` matched the subagent's log name.
- After you allow a command, the lamp stays amber until the command finishes. No hook fires at the moment you allow it, and the tool's result is only logged at the end.
- A chat closed while a prompt is open stays amber until it drops out of the Roster's two-day window. `SessionEnd` could clear it later, if that turns out to bother you.
