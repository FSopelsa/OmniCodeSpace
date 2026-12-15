# Hand-off: deepening the architecture (review of 2026-12-15)

An architecture review on 2026-12-15 found five **deepening** candidates: places where **shallow** modules should become one **deep** module. This file is the hand-off for implementing them. Read it top to bottom once, then work one candidate at a time.

- Base: `main` at `98fde86`. File:line references are at that commit; re-locate them with `codegraph_explore` before editing.
- Visual version (before/after diagrams): `C:\Users\F\AppData\Local\Temp\architecture-review-20261215-152205.html`. It lives in temp and may be gone; this file is the source of truth.
- Not part of this work: the uncommitted `## Agent skills` block in `AGENTS.md` and `docs/agents/` from the review session, and `.projectmem/issues/0022-*.md`, which was already untracked before it.
- Issue numbers here such as "projectmem issue 0022" refer to `.projectmem/issues/`, not GitHub.

## Vocabulary

Use the `codebase-design` skill's terms exactly: **module**, **interface**, **implementation**, **depth** (deep/shallow), **seam**, **adapter**, **leverage**, **locality**, **deletion test**. Load that skill before designing. Domain words come from the code: to-do list, run, chat, agent, roster, order, profile draft. The repo has no `GLOSSARY.md` or `docs/adr/` yet; the `domain-modeling` skill creates them when a term or decision settles.

## Steps, per candidate

1. **Pick** the next candidate in the order below. One candidate per branch.
2. **Grill** the design with the user: load the `grilling` and `domain-modeling` skills and walk the candidate's open questions. Settle the deepened module's interface in plain words, what sits behind its seam, and which existing tests survive. A new domain name goes into `GLOSSARY.md`. If the user rejects the candidate for a reason a future reviewer would need, offer an ADR in `docs/adr/`. To compare radically different interfaces, use `codebase-design`'s design-it-twice pattern.
   Done when: the user has agreed to the interface.
3. **Red**: write tests at the new interface first, using the candidate's test stand-in. The interface is the test surface.
4. **Move** every caller listed under the candidate to the new interface. Delete the shallow pieces and the tests that only covered them (replace, don't layer).
5. **Verify**: `npm run check` and `npm test` pass. For a change the page shows, check it in the browser too.
   Done when: both commands pass, and a grep for each deleted symbol and each duplicated rule listed under the candidate finds only the new module.
6. **Deliver** per `AGENTS.md`: a local branch, never pushed. Commit messages end with the `Agent:` and `Why:` trailers. Tick or add lines in `TODO.md`. Log decisions and fixes with projectmem (`add_decision`, `record_fix`).

## Order

1. To-do list (start here: two shipped bugs, test setup already exists)
2. Agent identity (pure, cheapest)
3. Chat attribution
4. Run store
5. Profile draft (after 1 and 4: it moves draft-branch hiding into the to-do list module and relies on the run store's end hook)

Evidence marked **verified** was checked against the code on 2026-12-15. The rest came from the review's sub-agent: confirm it before relying on it.

---

## 1. Deepen the to-do list module

**Strength:** Strong. **Dependencies:** local-substitutable (a temp git repo with worktrees, as `test/project.test.ts` already builds).

**Files**
- `server/todo.ts`: `addToSection` 31, `applyChange` 63, `todo` 136, `editTodo` 143, `shareTodo` 167
- `test/todo.test.ts`: 76-110 (share and catch-up tests built on `editTodo`)
- `server/project.ts`: `projectList` 36, `todoHome` 98, `writableTodo` 106, `branchHeading` 113, `todoLists` 116, `draftSuggestions` 254, `importSuggestions` 282, `editProjectTodo` 306
- `server/api.ts`: GET `/todo` 223-239, POST `/todo` 330-333, `/todo/share` 334-335
- `server/snapshot.ts`: 23
- `src/Todo.tsx`: types 6-7, `TaskSection` 9, `taskSection` 24, share 116
- `src/Projects.tsx`: 137, 207

**Problem**
- Two write paths with different conflict rules. `api.ts:332` picks one by whether the body has `branch` or `revision` (**verified**). Every client sends `revision`, so `editTodo` is reachable only by a hand-made POST. `editTodo` checks only line + expected text, and its `add` checks nothing. `test/todo.test.ts:76-106` tests this path (**verified**).
- The to-do view is built in three places: `api.ts:236-238`, `snapshot.ts:23` (**verified**) and `todo()` in `todo.ts:136`. `src/Todo.tsx:6-7` takes its type from `todo()` and then adds `lists` (**verified**).
- Sections cross the HTTP seam as line numbers, so the client has to reset its section picker whenever the revision changes. Projectmem issue 0022 (`.projectmem/issues/0022-*.md`) and commit `a3aaad1` were the same bug twice. Both were fixed only in `src/Todo.tsx`, checked by hand in Chromium, and have no test.
- The `Branch: ` heading rule lives in `project.ts:113` and again at `src/Todo.tsx:12, 18, 28, 137` (**verified**).
- The home rule disagrees with itself. `todoHome` falls back from main to master to the first worktree, but `draftSuggestions` and `importSuggestions` hard-code `main` (`project.ts:258, 290`, **verified**).

**Deletion test:** `editTodo` is dead weight; delete it and no client breaks. `shareTodo` is live: `/todo/share` is called from `src/Todo.tsx:116` (**verified**; the review's claim that it was test-only was wrong). `applyChange` earns its keep.

**Deepening:** one to-do list module with a small interface: read the lists for a repo, change a list against its revision, share it. Inside: the home rule, one revision check, branch headings, hiding draft branches, and the one view that GET `/todo`, `snapshot.ts` and the share result all return. It gives the client stable section ids in place of line numbers.

**Tests:** today there are `applyChange` tests, 6 in `test/project.test.ts`, 1 in `test/api.test.ts`, and none for the client picker. Target: one test file through the new interface covering add, move, remove, toggle and share, plus the projectmem issue 0022 case (a heading moves between reading the list and adding to it). `test/todo.test.ts:76` (sharing) and `:103` (a returning agent hears what changed) use `editTodo` only to set up data, and they are the only tests of `shareTodo` and the share state: move both onto the new interface, then delete `editTodo`.

**Open questions to grill**
- What makes a section id stable across edits: heading text, heading plus position, or something the module issues per revision?
- Do Shared tasks and branch lists stay one module, or are they two adapters behind one seam?
- Should the draft flows honour `todoHome` (main, then master, then first worktree), or does "Check out main" stay a deliberate rule?
- Can `Todo.tsx` and `Projects.tsx` share one client-side picker once ids replace line numbers?

## 2. One agent identity module

**Strength:** Strong. **Dependencies:** in-process (pure).

**Files**
- `src/agents.ts`: `keyOf` 9, `weightsKeyOf` 12, `agentKey` 25, `winner` 33
- `server/api.ts`: `agentWhere` 107-117
- `server/runs.ts`: 404, 616
- `server/ratings.ts`: 5, 46
- `server/used.ts`: 4, 36
- `server/suggest.ts`: 10, 89
- `server/cards.ts`: 125
- `src/Reports.tsx`: 61

**Problem:** one agent has five forms.
- A `Where` object `{scope, name, repo, plugin}`.
- `scope|repo|plugin|name`, built by `keyOf`.
- `scope/repo-or-plugin/name`, built by `weightsKeyOf` and used for ratings and weights. `agentWhere` parses it back by the first and last `/` (**verified**). Unchecked: a project path that contains `/` may break it.
- The run record stores `scope/name` or `plugin/p:name` (`runs.ts:404`). That drops a project agent's repo, so `agentKey` adds `run.repo` back.
- The display name comes from ad-hoc string handling: `replace(/^[^/]+\//, '')` at `runs.ts:616`, `used.ts:36` and `Reports.tsx:61` (**verified**), `lastIndexOf('/')` at `suggest.ts:89`, and `endsWith('/reviewer')` at `cards.ts:125`.
- Server code imports client code to share these rules: `ratings.ts:5` imports `src/agents.ts`, `used.ts:4` imports `src/lamp.ts`, and `suggest.ts:10` re-exports `src/apply-pick.ts` (**verified**).
- Only `agentKey` is tested (`test/ratings.test.ts:75`). Nothing tests a round trip from `weightsKeyOf` to `agentWhere`.

**Deletion test:** each helper is a one-line shallow module whose interface is the string format itself. Every reader re-derives the format, and that is how the copies arose.

**Deepening:** one pure module that both server and client import. It owns encoding, parsing, the display name, "does this run, rating or chat belong to this agent", and `winner`'s precedence. Run records store the full key.

**Tests:** one round-trip table per scope: built-in, user, project (including a Windows path) and plugin.

**Open questions to grill**
- Where does a module shared by `server/` and `src/` live, so `server/` stops importing from `src/`?
- Old run records hold `scope/name`: migrate them on load, or have the parser accept both forms?
- Which form is canonical, and do the ratings and weights files on disk need a migration?

## 3. Deepen chat attribution

**Strength:** Strong. **Dependencies:** local-substitutable (a temp home with fixture logs, as `test/sessions.test.ts` and `test/used.test.ts` already use), plus the in-process run list.

**Files**
- `server/used.ts`: `matchingSession` 10, `runSessions` 23, `mapActivity` 32
- `server/sessions.ts`: `withEvents` 256, `projectPathOf` 317, `sessionsIn` 340
- `server/api.ts`: 168-179, 186-201, 205-216, 249-258
- `server/overlaps.ts`: 41
- `src/agents.ts`: `statsOf` 102, `winner` 33
- `src/Agents.tsx`: 203. `src/App.tsx`: 175, 329.

**Problem:** the question "which chats count for this run, agent, project or day" is answered piecemeal.
- The time window appears four times: 2 days at `api.ts:189`, `sessions.ts:257` and `overlaps.ts:41`, and "today" at `Agents.tsx:203` (**verified**). The comment at `sessions.ts:255` ties the window to what the Roster shows.
- The top-level rule (`!parent`) is applied at `api.ts:189`, `App.tsx:175` and `329`, and `Agents.tsx:203`.
- `api.ts` builds the project folder list in three routes.
- The chat shapes have drifted apart: `RosterSession` is `{project, worktree?}` and `AgentChat` is `{project, repo?, spans}`.
- Three fix commits in a row each touched `api.ts`, `src/agents.ts` and `Agents.tsx`: `5e8a0e1`, `e448686` and `b000741`. `e448686` alone fixed three bugs: run chats counted twice, a tool mismatch in `winner`, and opening chats the Roster hides.

**Deletion test:** `sessionsIn` and `projectPathOf` earn their keep. The shallow part is the per-route glue in `api.ts` that combines them.

**Deepening:** one attribution module over `allSessions` and the runs. It answers three questions: chats of a project, chats of an agent (excluding run chats), and chats for the Roster. The window rule and the top-level rule live inside it, and agent stats reach the page already joined.

**Tests:** today `used.test.ts` has 15 tests, `sessions.test.ts` has 17, and `statsOf` has its own. The route glue and `canOpen` are untested; the new interface makes both testable.

**Open questions to grill**
- Is the window one rule ("what the Roster shows") or two (2 days for events, today for opening chats)?
- Does `canOpen` belong to attribution, or to the Roster page?
- Should `RosterSession` and `AgentChat` merge into one chat shape?

## 4. Run store owns its load order and status rules

**Strength:** Worth exploring (the rules leak, but no shipped bug is traced to it yet). **Dependencies:** local-substitutable (a temp repo with `.git/omni/runs`) plus a mock for the Claude Code and Codex CLIs. The existing `cmd` parameter is already a real seam with two adapters: the real command and `fake()`.

**Files**
- `server/runs.ts`: `loadRuns` 231, `active` 486, `listRuns` 505, `getRun` 506, `getTerm` 522
- `server/api.ts`: 172, 226-275, 349-358
- `server/orders.ts`: 100, 219
- `server/cards.ts`: 95, 97, 148, 162
- `server/used.ts`: 33, 38
- `src/Runs.tsx`: 20-21, 181, 358
- `src/agents.ts`: 100

**Problem**
- Callers must call `loadRuns` before `listRuns` or `getRun`. `api.ts` does so at five sites (226, 242, 252, 271, 275, **verified**) but skips it at 172 and in the write routes, and `orders.ts` never does. Possible result: a `getRun` 404 right after a restart.
- The "active" rule (`running` or `waiting`) is written about 9 times across both sides (**verified** count). The status-to-lamp mapping appears at `Runs.tsx:21`, `agents.ts:100` and `used.ts:38`.
- Typing into a run checks the status and caps input at 10,000 characters inside `api.ts:349-355`, because `getTerm` hands out the terminal object (**verified**).
- `runs.ts` and `Runs.tsx` changed together in 13 commits.

**Deepening:** the store loads itself when queried. The run-status rules exist once and both sides import them. Typing into a run and resizing its terminal become run operations, so `api.ts` never holds the terminal object.

**Tests:** the type and resize tests move from `test/api.test.ts` into `test/runs.test.ts` (56 tests today).

**Open questions to grill**
- Should the store load lazily per repo, or once at server start?
- Where do the shared status rules live, given candidate 2's question about modules shared by server and client?

## 5. Profile draft as its own module

**Strength:** Worth exploring (one feature, lower churn). **Dependencies:** local-substitutable, plus the agent CLI mock through `cmd`.

**Files**
- `server/runs.ts`: 27-28, 250, 405, 422-423, `discardDraft` 688, `removeRun` 711-722
- `server/project.ts`: `draftProfile` 223, `draftRevision` 247, `draftSuggestions` 254, `importSuggestions` 282
- `server/api.ts`: 227-231, 306, 329, 347
- `src/Projects.tsx`: `DRAFT_TASK` 18
- `src/Runs.tsx`: 376-386

**Problem**
- One feature is spread through generic run code. The `Run` type carries draft fields, and `removeRun` has a draft branch.
- `runs.ts` and `project.ts` import each other.
- `runs.ts:250` recognises old drafts by matching the literal start of the client's text in `Projects.tsx:18`.
- `discardDraft` works out the run's branch and folder name again.
- `test/api.test.ts:116` hand-writes run JSON into `.git/omni/runs`, so the test reaches past the run store's interface.

**Deepening:** a profile draft module that owns the task text, starting the run, recognising draft runs, hiding draft branches (through candidate 1's module), importing suggestions, and the reviewed discard. `runs.ts` keeps only a generic end hook (`onEnd`) and a cleanup step.

**Open questions to grill**
- Can old draft runs be recognised by a stored flag in place of text matching, and what happens to runs recorded before the flag existed?
- Should the reviewed discard stay a run operation, or belong to the draft module?

---

## Considered and left out

- `server/api.ts`: by the deletion test it is mostly a pass-through router (one trust check, then one domain call). The domain logic inside it is evidence for candidates 1, 3 and 4 and leaves as those land.
- `startRun` is already deep. Its 15-field `StartOptions` (baseRef, after, branch, order, readOnly, interactive, draftProfile) may deserve a look later.
- Not explored in depth: `server/everywhere.ts`, `server/agents.ts`, `src/Map.tsx`, `src/Data.tsx`.
