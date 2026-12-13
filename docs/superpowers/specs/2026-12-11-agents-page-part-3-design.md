# Agents page, part 3: stats and history, live status, try it and checks

Status: stats, history and live status built 2026-12-13 (chats counted over all time, from a new `/api/agents/chats` route). Try it and Checks are not built.

Part 1's spec named eight extras for part 3: stats, live status, where available, what it can touch, try it, copy across, history and checks. On 2026-12-11 Felix picked three groups to design first: **stats and history**, **live status**, and **try it and checks**. This spec covers those three groups.

Lines marked **(call)** were decided by the designer, not by Felix.

## Why

The Agents tab lets you make and edit an agent, but it doesn't show how the agent does. Today you can't tell:

- how often an agent ran, how those runs ended, and what they cost,
- whether it is working right now, and where,
- whether a change you just made still works, without starting a full run on a branch,
- whether something is wrong with the agent, such as another agent of the same name hiding it.

Part 1 also left one promise open: "The same name in two scopes gives two rows. Part 3 marks which one wins."

## Goals

- **Stats:** for each agent, the number of app runs and chats, how the runs ended, tokens used, the usual run length, the star average, and when it last worked.
- **History:** a list of the agent's recent runs and chats, newest first. A run opens in the Runs panel.
- **Live status:** each agent's lamp counts its app runs as well as its chats. A same-named agent in another scope no longer lights it. The detail panel says where the agent is working now.
- **Try it:** ask the agent one question in a project you pick. It runs read-only, so it can't change files, and the answer shows on the page.
- **Checks:** a short list of problems found in the agent, each with a plain fix. One of them marks which agent wins when two share a name.

## Non-goals

- Where an agent is available, beyond the "which one wins" check. What it can touch, and copying across tools or scopes. Those are the other part 3 extras, for a later design.
- New stores. Every number comes from records Omni already keeps **(call)**.
- Charts. The Data tab's chart builder can take an agent dataset later.
- Stats across PCs. Run records live in each repo's `.git`, and chat logs live on this PC.

## Anti-goals

- A trial changing a file, a branch or a commit.
- A trial, or a run of another agent with the same name, counting towards this agent's stats or lamp.
- A check that changes an agent file by itself. A check only says what is wrong, and you fix it in the form.
- Faster or heavier polls than the app has today. The Agents tab adds one `/api/runs` poll every 15 seconds, as the Reports view does, next to its `/api/roster` poll every 10 seconds **(call)**.

## What already exists

| Need | Already kept | Where |
|---|---|---|
| App runs per agent | Each run record has `agent` (`<scope>/<name>` or `plugin/<plugin>:<name>`), `status`, `started`, `ended`, `model`, `effort` and `used` tokens | `<git-common-dir>/omni/runs/*.json`, `GET /api/runs` |
| Stars | One rating per run, keyed by run id, with `agentKey(run)` | `~/.omni/ratings.json`, `GET /api/ratings` |
| Chats per agent | Each session has `agent`: Claude's `--agent` setting or a subagent's `agentType`, or Codex's `agent_role` | `allSessions()`, `GET /api/roster` (the last 2 days) |
| A lamp per agent | `busiest()` over roster sessions whose `agent` equals `fullName(a)`. A Claude Code app run already shows there, as a headless session with `--agent` set | `src/Agents.tsx` |
| Live runs | The Runs panel polls `/api/runs` every 3 seconds, and the Reports view every 15 | `src/Runs.tsx`, `src/Reports.tsx` |
| Read-only runs | `startRun({ readOnly: true })`, used by Check runs: Claude Code in plan mode, Codex with `-s read-only` | `server/runs.ts` |
| Which agent wins | A project agent wins over a user agent of the same name in its own project | `server/agents.ts`, the default-agent code |
| Model seen here | Suggestions mark a model "not used here yet" | `server/suggest.ts` |

## Approaches

1. **Work out stats in the browser from the routes that exist (recommended).** The page already loads `/api/agents` and `/api/roster`. It would add `/api/runs` and `/api/ratings`, and one pure function would give each agent its stats, history and lamp. This adds no server route and no store. The cost is that `/api/runs` returns every run's lines, which is more data than the stats need.
2. **A new `GET /api/agents/stats` route.** The server joins runs, ratings and all sessions, and sends only the numbers. The payload is smaller, but the joining moves to the server and needs its own route test.
3. **Keep running totals in a new file** that each run updates when it ends. Reads are cheapest. But it is a new store that can drift from the run records, and it misses chats.

**Pick: 1 (call).** Switch to 2 if `/api/runs` gets slow with many old runs. TODO #32's card cache shows that this can happen.

## Design

### Matching runs and chats to an agent (`src/agents.ts`)

- An app run belongs to an agent when `agentKey(run)` equals the agent's key. `agentKey` moves from `server/ratings.ts` to a module both sides can import **(call)**.
- A chat names only its agent's name, not its scope. A chat belongs to the agent of that name **that wins in the chat's folder**: a project agent inside its project, otherwise the user agent. A plugin agent's name carries its plugin, as `plugin:name`, so it can't clash.
- Codex app runs get the agent's instructions ahead of the task, because `codex exec` has no `--agent`. So the Codex session doesn't name the agent, and the run record is the only link.
- A trial (see Try it) carries `trial: true` in its record. Stats and the lamp leave it out, and history shows it marked **Trial (call)**.

### Stats and history (the detail panel)

A **How it went** section comes under the buttons:

- One line of stats, such as: "12 app runs: 9 finished, 2 failed, 1 stopped. 31 chats. 1.4M new tokens. Usually 6 min. 4.2 stars from 5 ratings. Last worked 2 hours ago."
- "New tokens" are input plus output, the same measure the session lists use. "Usually" is the median length of the ended runs **(call)**.
- History lists the newest 20, with "Show older" for the rest **(call)**. Each line shows the date, the project, the model and effort, what happened, and the tokens. A run's line also shows its stars and opens the run. A chat's line shows its title.
- An agent with nothing yet says "No runs or chats yet."

### Live status

- **Lamps:** the list's lamp takes `busiest()` over two things: the agent's chats in the roster, matched as above, and its app runs whose status is `running` or `waiting`. A Claude Code app run already reaches the roster. The run records add Codex app runs, which name no agent in their logs, and the waiting state, which a log can't show. A waiting run shows the waiting lamp, as it does in the Runs panel.
- **How fresh:** run states come from the tab's `/api/runs` poll every 15 seconds, and chats from the roster's every 10, so a lamp can lag a run by up to 15 seconds **(call)**.
- **In the detail panel:** while the agent works, a line says where, such as: "Working now: a run in OmniCodeSpace (waiting for you), and a chat in Kundmaskinen." Each part opens that run or chat.

### Try it

- **Try it** sits beside **Start a run**. It shows a project picker, a question box, and the tool when the agent has both versions.
- It calls `POST /api/runs` with `{ agent, project, task, tool, readOnly: true, trial: true }`. Part 1's run command adds the agent, Check runs already have the read-only path, and the server only adds `trial` to the record.
- The answer appears inline as the run's lines arrive, with the tokens when it ends, and a link to the full run.
- A trial uses the agent's saved file. When the form has unsaved changes, the button says "Save first to try your changes" and is disabled **(call)**. Trying unsaved text would need a temporary agent file, which is more risk for little gain.
- No branch and no worktree: like a Check run, it works in the project's checkout, and the record is kept so the answer can be read again.

### Checks

These are worked out in the browser from data the page already has, and shown in the detail panel only when one applies:

- **Hidden by another agent:** "In OmniCodeSpace, the project agent `reviewer` runs instead of this one." It shows on the losing agent, and the winning agent says what it hides. This keeps part 1's promise.
- **File Omni can't read or edit:** the version's `readable` is false, or the file uses a form Omni leaves alone (`UNSAFE`). The fix is to open the file.
- **No description:** Claude picks a subagent by its description, so an empty one means Claude never hands work to it.
- **Model not used on this PC:** the same "not used here yet" test as the suggestions, so a typo in a model name shows before a run fails on it.
- **Recent failures:** 3 or more of the last 5 app runs failed **(call)**. The fix is to open the history.

Checks for Codex follow the same rules, except "No description", which Codex doesn't use to pick agents **(call: to check against Codex's docs at build time)**.

### API

- `GET /api/runs` and `GET /api/ratings` are read as they are.
- `POST /api/runs` accepts `trial: true` only together with `readOnly: true` and an agent. Anything else is refused.
- A read-only Claude Code run must stay read-only even when the agent's own file sets `permissionMode`, such as `acceptEdits` or `bypassPermissions`. Before building, check which wins: the run's plan mode or the agent's setting. If the agent's setting wins, the run passes a copy of the agent without `permissionMode`. Check runs with an agent have the same question today.

## Tests

- `test/agents.test.ts` (client helpers):
  - matching by key and by the winning scope,
  - a same-named agent in another project not matching,
  - trials left out of the stats,
  - the median and the star average,
  - each check: firing when it should, and staying quiet otherwise.
- `test/runs.test.ts`:
  - a trial runs read-only and records `trial`,
  - a trial of a Claude Code agent whose file sets `permissionMode: bypassPermissions` still changes no file,
  - `trial` without `readOnly` or an agent is refused.
- In the browser, on scratch repos:
  - an agent with runs, chats and a trial shows the right counts,
  - its lamp lights during a run and not during a same-named agent's run,
  - Try it answers inline and changes no file (check with `git status`),
  - each check shows on an agent built to trigger it.

## Done when

- The detail panel shows stats and history that match the run records and logs, by hand count, for two real agents.
- The list's lamps follow app runs and ignore same-named agents in other scopes.
- Try it answers a question without changing the project.
- The five checks show, each with its fix, and part 1's "which one wins" is marked on both agents.
- `npm test` and `npm run check` pass.

## Risks

- `/api/runs` sends every run's lines, so a project with hundreds of old runs makes the tab slow. Approach 2 is the way out.
- An agent's `permissionMode` might outrank the read-only mode of a trial. This is unchecked, and the API section says how to close it.
- Matching chats by the winning scope assumes Claude Code's rule that a project agent beats a user agent, which `server/agents.ts` already relies on. Codex's rule is unchecked: Context7 was out of quota while this was written.
- The roster holds only 2 days of chats, so chat counts older than that need `allSessions()`, which is slower. The stats could count only app runs beyond 2 days, and say so **(call, open)**.

## Left to Felix

- Approve or change the three groups above.
- Should Try it be able to try unsaved changes from the form?
- Should chat counts cover all time (slower) or the last 2 days (what the roster has)?
