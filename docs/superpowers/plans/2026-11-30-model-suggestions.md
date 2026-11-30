# Model suggestions and star ratings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rank models and efforts for each agent from AA and OpenRouter data with per-agent weights, show them dated beside Felix's star ratings, and let Apply write the pick into the agent file.

**Architecture:**
- `server/used.ts` finds what a run really ran, from the tool's logs.
- `server/ratings.ts` stores stars.
- `server/benchmarks.ts` fetches, caches and maps both sources to candidates.
- `server/suggest.ts` holds the weights and does the ranking.
- `server/api.ts` exposes them and starts the weekly refresh.
- `src/Suggestions.tsx` renders the section in an agent's detail view.
- `src/Runs.tsx` gets the star rating in `RunPanel`.

**Tech Stack:** Node 24 (built-in `fetch`, `node:test`), TypeScript, React 19, Tailwind. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-30-model-suggestions-design.md`. Read it with this plan. It holds every rule and value this plan refers to.

## Global Constraints

- No new dependencies.
- **Keys:**
  - Read only from `process.env.OMNI_AA_KEY` and `process.env.OMNI_OPENROUTER_KEY`.
  - Never written to disk, never sent to the page, never in an error message or log.
  - Each key goes only to its own host.
- **Files in `~/.omni/`:** `benchmarks.json`, `weights.json` and `ratings.json`, overridable by `OMNI_BENCHMARKS`, `OMNI_WEIGHTS` and `OMNI_RATINGS`.
  - Writes go to a temp file, then a rename.
  - An unreadable file is never written over.
- **Efforts:** `EFFORTS` from `server/agents.ts`: `low`, `medium`, `high`, `xhigh`, `max`. Nothing else is ever written or passed.
- **Writes** need the page's token: the existing `x-omni-token` check in `server/api.ts` `write()`.
- **Dates:** every source column, rating group and applied pick shows a date. Data whose `asOf` is over 30 days old is marked "may be stale".
- **Credit line, always visible:** "Data: Artificial Analysis (artificialanalysis.ai) · OpenRouter evals and Design Arena via openrouter.ai".
- **Git:**
  - Execute in a fresh worktree from `main`, on a branch Felix approves (suggested `fel/feature/ModelSuggestions`).
  - The `AgentsPage` worktree has other uncommitted work, so don't execute there.
  - Felix's rules: leave changes uncommitted for review in IntelliJ. Each task ends with the full suite, not a commit.
- **Tests:** `node --test test/*.test.ts`, run as `npm test`. Types: `npm run check`. Tests never touch the real home or the network: pass a temporary `home`, and stub `globalThis.fetch`.

## Review Focus

1. **AA or OpenRouter changes a field name or returns HTML or a 429.** Expected: that source shows an error, its last good data stays, and the page still renders. Test in Task 3: `keeps the last good data when a response has the wrong shape`.
2. **A key leaks into an error.** A failed fetch's message contains the URL or headers. Expected: the error text never contains the key. Test in Task 3: `an error never carries the key`.
3. **The agent file changed in IntelliJ between loading Suggestions and pressing Apply.** Expected: Apply is refused through part 1's stamp, and nothing is recorded as applied. Test in Task 6: `apply with a stale stamp records nothing`.
4. **All sliders set to 0, or every candidate missing Quality data.** Expected: weights refused, or "No ranked models yet, because no source has a quality score for this tool", never NaN scores. Tests in Task 4: `refuses weights that are all zero` and `leaves out a candidate with no quality metric`.
5. **Two runs in the same folder overlap, or a run's log was deleted.** Expected: `used` falls back to what was asked for, never another run's model. Test in Task 1: `several matching sessions fall back to what was asked`.

---

### Task 1: Record effort and what really ran

**Files:**
- Modify: `server/sessions.ts`. In `readClaude` (line 70), read `effort`, and delete the "Claude Code doesn't log it" comment on `Session.effort`.
- Create: `server/used.ts`
- Modify: `server/runs.ts`. Add `effort` and `used` to `Run`, set `effort` in `startRun`, look up `used` after the close handler's `update`.
- Test: `test/sessions.test.ts` (add), `test/used.test.ts` (new)

**Interfaces:**
- Produces: `type Used = { model: string; effort: string; tokens: { input: number; cached: number; output: number } | null; from: 'log' | 'asked' | 'none' }`
- Produces: `findUsed(run: Pick<Run, 'tool' | 'model' | 'effort' | 'started' | 'ended' | 'worktree' | 'repo' | 'check'>, sessions: Session[]): Used`
- Produces: `Run.effort?: string` and `Run.used?: Used`.

- [x] **Step 1: Write the failing tests**
  - `test/sessions.test.ts`, `readClaude reads the effort an assistant entry logs`: write a log line `{"type":"assistant","effort":"high","timestamp":"…","message":{"id":"m1","model":"claude-opus-5-5","usage":{"input_tokens":1,"output_tokens":1}}}`. Assert `s.effort === 'high'`.
  - `test/used.test.ts`, where the folder is `run.check ? run.repo : run.worktree`, compared case-insensitively on Windows:
    - `one matching session gives model, effort and tokens from the log`: `from === 'log'`.
    - `no session falls back to what was asked`: `{ model: run.model, effort: run.effort, tokens: null, from: 'asked' }`.
    - `several matching sessions fall back to what was asked`.
    - `a subagent session never matches`: `parent !== ''`.
    - `a session that started more than 5 seconds before the run doesn't match`.
    - `a run with no end time uses the fallback`.
    - `nothing asked and nothing found is from none`: `model === ''`, `from === 'none'`.

- [x] **Step 2:** Run `npm test`. Expected: the new tests FAIL.

- [x] **Step 3: Implement**
  - In `readClaude`, set `s.effort = e.effort` when an assistant entry has a string `effort`.
  - `findUsed` matches per spec "What a run records". A session's first timestamp is `spans[0]?.[0]`. The match window is `[started − 5 s, ended]`.
  - In `startRun`: `effort: version?.effort ?? ''` on the `Run`.
  - In the close handler, after the existing `update(...)`, do the lookup as below. `allSessions` is in `server/sessions.ts`. A failed lookup is ignored, and the run has already ended.

    ```ts
    void allSessions()
      .then((s) => update(live, { used: findUsed(live.run, s) }))
      .catch(() => {})
    ```

- [x] **Step 4:** Run `npm test` and `npm run check`. Expected: all PASS.

### Task 2: Star ratings

**Files:**
- Create: `server/ratings.ts`
- Modify: `server/api.ts`. Add `GET /ratings` in `route`, and `POST /runs/rate` in `write`.
- Modify: `src/Runs.tsx`. Stars in `RunPanel` for ended runs.
- Test: `test/ratings.test.ts` (new)

**Interfaces:**
- Consumes: `findUsed` and `Used` (Task 1), and `allSessions` for a run saved before Task 1.
- Produces: `type Rating = { stars: number; at: string; project: string; agent: string; tool: string; model: string; effort: string; tokens: Used['tokens']; status: string; started: string; ended: string }`
- Produces: `readRatings(file = ratingsFile()): Promise<Record<string, Rating>>`. A missing file gives `{}`. An unreadable file throws "The ratings file couldn't be read, so it was left alone: <path>".
- Produces: `rateRun(run: Run, stars: number, file?: string, sessions?: () => Promise<Session[]>): Promise<Rating>`
- Produces: `agentKey(run: Run): string`. It gives `run.agent` with the repo spliced in for `project/<name>`: `project/<repo>/<name>`. `plugin/<p>:<n>` becomes `plugin/<p>/<n>`. A run without an agent gives `''`.

- [ ] **Step 1: Write the failing tests** in `test/ratings.test.ts`, with a temp file:
  - `saves a rating with the date and what really ran`.
  - `rating again replaces the stars and the date`.
  - `refuses stars that aren't a whole number from 1 to 5`: `0`, `6`, `2.5`, `'3'`.
  - `refuses a run that is still running or waiting`.
  - `an unreadable file is never written over`: write `{oops`, call `rateRun`, expect a rejection, and the file still reads `{oops`.
  - `agentKey adds the repo to a project agent and slashes a plugin agent`.
  - `a run saved before used existed is looked up when rated`: stub `sessions`.

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement** `server/ratings.ts`.
  - `ratingsFile()` = `process.env.OMNI_RATINGS ?? join(homedir(), '.omni', 'ratings.json')`. Write atomically, as in the global constraints.
  - **API:**
    - `GET /ratings` returns `readRatings()`.
    - `POST /runs/rate { id, stars }` finds the run as other `/runs/*` writes do, then calls `rateRun`.
  - **`RunPanel`:** a `fieldset` with legend "How good was the result?" and five `input type=radio` labelled "1 star" … "5 stars". It shows "Rated N on <date>", and "Ran <model>, <effort>", or "model not recorded". A save error goes in `role="alert"`.

- [ ] **Step 4:** Run `npm test` and `npm run check`. Expected: PASS.

### Task 3: Fetch, cache and map benchmark data

**Files:**
- Create: `server/benchmarks.ts`
- Test: `test/benchmarks.test.ts` (new), with fixtures inline. Copy the sample slugs and names from the spec's "Candidates" section.

**Interfaces:**
- Produces: `type SourceData = { fetchedAt: string; asOf: string; error?: string; failedAt?: string; skipped?: number }`
- Produces: `type Bench = { aa?: SourceData & { models: AaModel[] }; openrouter?: SourceData & { evals: OrEval[]; arena: OrArena[] } }`
  - `AaModel = { slug, name, creator, released, intelligence, engineering, costPerTask, outputSpeed, priceIn, priceOut }`. Numbers may be `null`.
  - `OrEval = { model, type, accuracy, costPerTask, asOf }`. `model` is normalised as in Step 3.
  - `OrArena = { model, category, elo }`
- Produces: `readBench(file = benchFile()): Promise<Bench>`
- Produces: `refresh(opts?: { force?: boolean; now?: number; file?: string; fetcher?: typeof fetch }): Promise<Bench>`. A source is fetched when `force` is set, or when its `fetchedAt` is 7 or more days old. A source without a key is skipped.
- Produces: `type Candidate = { tool: Tool; model: string; effort: string; aa?: AaModel; evals: OrEval[]; arena: OrArena[] }`
- Produces: `candidates(bench: Bench, tool: Tool, codexSlugs: string[], now?: number): Candidate[]`
- Produces: `splitSlug(slug: string, name: string): { model: string; effort: string } | null`
- Produces: `orModel(permaslug: string): string`

- [ ] **Step 1: Write the failing tests**
  - **`splitSlug`:**

    | Slug | Name | Result |
    |---|---|---|
    | `gpt-6-2-sol-xhigh` | | `gpt-6-2-sol`, `xhigh` |
    | `claude-opus-5-5-high` | | `claude-opus-5-5`, `high` |
    | `claude-opus-5-5` | "Claude Opus 5.5 (Max, Default Fallback)" | `max` |
    | `gpt-6-sol-non-reasoning` | | `null` |
    | `claude-opus-4-6-adaptive` | | `null` |
    | `gpt-6-sol-daybreak-blue` | "GPT-6 Sol (Daybreak Blue, max)" | `null` |
    | `claude-sonnet-4-6` | "(Non-reasoning, High)" | `null` |

  - **`orModel`:** `anthropic/claude-opus-5.5-20260921` gives `claude-opus-5-5`, and `openai/gpt-6.1-sol-20260929` gives `gpt-6-1-sol`.
  - **`candidates` for Codex:** with `codexSlugs = ['gpt-6.2-sol', 'gpt-reserve']`, the Codex candidates carry model `gpt-6.2-sol` (the Codex spelling) for 5 efforts, and none for `gpt-reserve`.
  - **`candidates` for Claude:** Anthropic models released within 12 months that match `^claude-(opus|sonnet|haiku|fable)-\d+(-\d+)?$`. A non-Anthropic model is left out, and so is one older than 12 months.
  - **`refresh`, with a stubbed `fetcher`:**
    - `pages AA until has_more is false`.
    - `fetches only sources 7 or more days old`.
    - `skips a source with no key and makes no request`.
    - `keeps the last good data when a response has the wrong shape`: AA returns `{ data: 'x' }`. Expect the old models, plus `error` and `failedAt`, while OpenRouter still updates.
    - `an error never carries the key`: the fetcher throws an error whose message contains the key. Expect the saved `error` to have no key.
    - `asOf is OpenRouter's meta.as_of`.
    - `skipped counts AA slugs that didn't map`.

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement**
  - **Requests:**
    - AA: `GET https://artificialanalysis.ai/api/v2/language/models/free?page=N`, header `x-api-key`.
    - OpenRouter: `GET https://openrouter.ai/api/v1/benchmarks?source=openrouter` and `?source=design-arena`, header `Authorization: Bearer`.
    - Keep only the fields above, and only `tau_bench_verified_airline` and `gpqa_diamond` evals.
  - **`orModel`:** drop the text up to `/`, drop a trailing `-\d{8}`, and turn `.` into `-`.
  - **Errors:** an error message is reduced to `String(e.message).replaceAll(key, '…')` and capped at 200 characters.
  - **Only one refresh at a time:** use a module promise, kept on `globalThis` as `runs.ts` keeps its map.

- [ ] **Step 4:** Run `npm test` and `npm run check`. Expected: PASS.

### Task 4: Weights and ranking

**Files:**
- Create: `server/suggest.ts`
- Test: `test/suggest.test.ts` (new)

**Interfaces:**
- Consumes: `Candidate`, `Bench` (Task 3) and `Rating` (Task 2).
- Produces: `type Weights = { quality: number; cost: number; speed: number; focus: Focus[] }`, with `Focus = 'general' | 'engineering' | 'tooluse' | 'design'`.
- Produces: `type WeightsEntry = { weights: Weights; savedAt: string; applied?: { tool: Tool; model: string; effort: string; at: string; dataAsOf: string } }`
- Produces: `defaultWeights(agentName: string): Weights`. The values come from the spec table: implementer 8/5/2 G E T, bug-fixer 8/5/2 G E T, reviewer 9/3/1 G E, test-writer 6/7/2 E T, docs-writer 5/7/4 G, any other 6/5/3 G T.
- Produces: `readWeights(file?)` and `saveWeights(agentKey: string, entry: Partial<WeightsEntry>, file?)`. Sliders are 0–10 integers, focus is non-empty, and the sliders don't sum to 0. An unreadable file is refused.
- Produces: `type Row = { tool; model; effort; score: number; partial: string[]; numbers: { source: 'aa' | 'openrouter'; metric: string; value: number | null; asOf: string; allEfforts?: boolean }[]; stars: { avg: number; count: number; latest: string } | null; usedHere: boolean }`
- Produces: `rank(cands: Candidate[], w: Weights, ratings: Rating[], seenModels: string[]): Row[]`. It returns the top 10, sorted by score.

- [ ] **Step 1: Write the failing tests**
  - `scales each metric between the lowest and highest candidate`: three candidates with intelligence 30, 45 and 60 give quality 0, 0.5 and 1.
  - `cost is on a log scale and cheaper is better`: costs $1, $10 and $100 give cost scores 1, 0.5 and 0.
  - `a missing metric is scored on the rest and marked partial`.
  - `leaves out a candidate with no quality metric`.
  - `uses τ-bench cost only when AA has none and Tool use is checked`.
  - `stars never change the score`: the same candidates with and without ratings give the same scores.
  - `refuses weights that are all zero`, and `refuses a focus outside the four`.
  - `default weights by name, other names get 6/5/3 General and Tool use`.
  - `stars group by tool, model and effort with average, count and latest date`.
  - `usedHere is false for a model not in seenModels`.

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement** the spec's "Ranking" steps 1–5.
  - Score is `(Q·q + C·c + S·s) / (q + c + s)`, using only the terms the candidate has.
  - Design focus is the mean Elo of `codecategories`, `website` and `uicomponent`.

- [ ] **Step 4:** Run `npm test` and `npm run check`. Expected: PASS.

### Task 5: API and the weekly refresh

**Files:**
- Modify: `server/api.ts`
- Test: `test/api.test.ts` (add)

**Interfaces:**
- Consumes: Tasks 2–4, `findAgent` and `listAgents` from `server/agents.ts`, the existing `models()`, and `allSessions`.
- Produces these routes:
  - `GET /benchmarks` returns `{ aa?: SourceData & { hasKey: boolean }, openrouter?: … }`, without models and never with keys.
  - `GET /suggestions?agent=<key>&tool=<tool>` returns `{ weights, isDefault: boolean, rows: Row[], sources: GET /benchmarks shape, current: { model, effort }, applied? }`.
  - `POST /weights { agent, weights?, applied? }` returns the saved entry.
  - `POST /benchmarks/refresh` returns the `/benchmarks` shape. It is refused within 10 minutes of the last fetch with "Refreshed less than 10 minutes ago. Try again later."

- [ ] **Step 1: Write the failing tests**, through the existing API test harness:
  - `GET /benchmarks never includes a key`, with a test key in env.
  - `POST /weights needs the token`.
  - `refresh is refused within 10 minutes`.
  - `GET /suggestions falls back to default weights by name`.

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement**
  - **Seen models:** the `seenModels` for ranking come from `allSessions()`: every `model` logged for that tool.
  - **The agent key:** parse it back to a `Where` with the same check as `where()`. A `project/<repo>/<name>` key's repo goes through `knownRepo`.
  - **The weekly timer,** at module level in `api.ts`. Keep it on `globalThis`, as `runs.ts` keeps `omniQuiet`, so a Vite reload doesn't start a second timer:

    ```ts
    (globalThis as { omniBench?: NodeJS.Timeout }).omniBench ??= setInterval(() => void refresh().catch(() => {}), 86_400_000).unref()
    ```

    Also call it once at load. Without keys it makes no requests, so tests stay offline.

- [ ] **Step 4:** Run `npm test` and `npm run check`. Expected: PASS.

### Task 6: Suggestions section and Apply

**Files:**
- Create: `src/Suggestions.tsx`
- Modify: `src/Agents.tsx`. Render `<Suggestions agent={agent} tool={t} version={version} onApplied={onChange} />` under each `VersionForm` in `Detail`, at about line 207.
- Test: `test/suggest.test.ts` (add the apply helper test)

**Interfaces:**
- Consumes: the Task 5 routes, `post` from `src/ui.tsx`, and part 1's `POST /api/agents/save { …where, tool, fields, stamp }`.
- Produces: `applyPick(save: (fields) => Promise<unknown>, record: (applied) => Promise<unknown>, version: Version, pick: { model; effort }, now: string): Promise<void>`, exported from `server/suggest.ts` so it can be tested.
  - It calls `save` with `{ description, tools, instructions }` from `version`, plus the picked `model` and `effort`.
  - Then it calls `record` with `{ tool, model, effort, at: now, dataAsOf }`.
  - When `save` rejects, `record` is never called.

- [ ] **Step 1: Write the failing tests**
  - `apply writes only model and effort`.
  - `apply with a stale stamp records nothing`: `save` rejects, so `record` is not called.

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement** `applyPick`, then `Suggestions.tsx` per the spec's "The page" sketch.
  - **Sliders and focus:**
    - Quality, Cost and Speed are `input type=range` 0–10 with labels.
    - The Focus checkboxes and slider changes save through `POST /weights`.
  - **The table:** a date in every source header, a "may be stale" marker over 30 days, and "partial data" and "all efforts" markers.
  - **Stars:** shown as "avg (count, latest d Mon)" or "not rated".
  - **Sort by my ratings:** a checkbox.
  - **Apply:**
    - It asks `confirm("Write <model>, <effort> to <file>?")`.
    - A model with `usedHere === false` asks a second time: "<model> hasn't been used on this PC yet. Write it anyway?"
    - For a plugin agent, part 1's plugin warning is repeated.
    - Built-ins show no Apply, but offer Install.
  - **Around the table:** "Now in the file: …" and "Applied <date>, from data of <date>".
  - **Missing data:**
    - A missing key shows `setx OMNI_AA_KEY <your key>` (or the OpenRouter one) and "Restart the server after setting it." in place of that source's columns.
    - A source error shows the error with the date of the data in use.
  - **Always:** the Refresh button and the credit line. Errors go in `role="alert"`.

- [ ] **Step 4:** Run `npm test` and `npm run check`. Expected: PASS.

- [ ] **Step 5: Browser check** with `npm run dev`, with both keys set, in a scratch user agent.
  - Open an agent and see both sources' dates.
  - Move a slider and see the order change.
  - Toggle "Sort by my ratings".
  - Apply, and see the agent file's `model` and `effort` change.
  - Rate a run by keyboard and see its stars on the row.
  - Unset `OMNI_AA_KEY`, restart, and see the setup line while OpenRouter's columns still show.
  - Delete the scratch agent afterwards.

### Task 7: Docs

**Files:**
- Modify: `README.md`, `docs/PLAN.md`, `docs/superpowers/specs/2026-11-22-model-picks-and-ratings-design.md` (status line only).

- [ ] **Step 1: `README.md`**
  - The two env keys, with `setx` lines.
  - What is fetched and how often: weekly, plus Refresh.
  - The three `~/.omni/` files and what they hold: no code, no task text.
  - The credit to both sources.
- [ ] **Step 2: `docs/PLAN.md`:** part 2 points to the new spec.
- [ ] **Step 3: The 22 Nov spec's status line** becomes: "Replaced by `2026-11-30-model-suggestions-design.md`, except its ratings and session-lookup sections, which that design builds."
- [ ] **Step 4:** Run `npm test` and `npm run check`. Expected: PASS. Leave everything uncommitted for Felix's review.
