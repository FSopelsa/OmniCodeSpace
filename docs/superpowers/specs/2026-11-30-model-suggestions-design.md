# Model suggestions and star ratings for agents

Status: approved by Felix on 2026-11-30. Nothing is built.

This is part 2 of 3 from `2026-11-30-agents-page-design.md`. It replaces the hand-typed picks in `2026-11-22-model-picks-and-ratings-design.md`, and keeps that design's star ratings and its "what really ran" lookup, keyed by agent instead of template.

Lines marked **(call)** were decided by the designer, not by Felix.

## Why

Picking a model and effort for an agent is guesswork today. Felix wants each agent to get a suggestion based on real benchmark data, ranked by what that agent's role needs, next to his own star ratings from real runs. Pick lists change every few weeks, so every number must say how old it is.

## Goals

- Fetch model data from Artificial Analysis (AA) and OpenRouter, and keep it current with a weekly background refresh plus a Refresh button.
- Give each agent Quality, Cost and Speed sliders and Focus checkboxes, with defaults for the built-ins, so most agents need no setup.
- Rank the models and efforts each agent's tools can run, and suggest the top one.
- Show each source in its own column, with its date, and Felix's stars beside them.
- **Apply** writes the confirmed model and effort into the agent's own file.
- Rate any ended run 1 to 5 stars. Each rating is dated.

## Non-goals

- Mixing stars into the ranking. Stars sit beside it, and a "Sort by my ratings" switch reorders by them (Felix).
- Merging sources into one combined score across sources **(call)**. Each source's numbers stay in their own column. Only the ranking combines them, and it says which numbers it used.
- AA Pro data. The free tier has no Coding Index or Agentic Index.
- Sharing ratings or weights between PCs, rating comments, charts, clearing a rating.
- Applying a suggestion automatically.
- An Effort field in the Start dialog, `--effort` for runs without an agent, and the 22 Nov dialog rows with averages (Felix). Effort comes from the agent file, and Apply changes it.
- Codex's `ultra` effort and AA's non-reasoning variants **(call)**: neither maps to an effort the app can pass.

## Anti-goals

- A score, suggestion or rating shown without its date.
- An average shown without its count.
- A failed fetch blanking or overwriting the last good data.
- An API key in a repo file, a log, the page, or a URL.
- Apply writing anything other than `model` and `effort`, or bypassing part 1's stale-file check.
- A guessed model or effort recorded as what ran.

## Decided by Felix

- Use all three: his own 1–5 ratings, the app's own ranking, and fetched data.
- Sources: AA's free API and OpenRouter's benchmarks API.
- Everything is dated clearly.
- Stars and data disagree: side by side, never mixed, plus a "Sort by my ratings" switch.
- Weights: sliders per agent, with built-in defaults.
- Confirming a suggestion writes `model` and `effort` to the agent file.
- Fetch on the server, with a weekly background refresh and a Refresh button.
- Of the unbuilt 22 Nov groundwork, build only what ratings need. No Effort field in the Start dialog, and no rating rows there.

## Approaches

1. The server fetches and ranks, the page shows, refresh on demand. Keys stay on the server, and the ranking is testable.
2. The server only caches, the page ranks. Less server code, but the logic lands in React, where this project has no tests.
3. **Like 1, plus a background refresh (picked by Felix, weekly).** Data is fresh when he opens the page, at about 6 requests a week.

## What the sources give (checked 2026-11-30)

**AA**, `GET https://artificialanalysis.ai/api/v2/language/models/free?page=N`, header `x-api-key`. 4 pages of 200, 773 models.

- Per model: `slug`, `name`, `release_date`, `model_creator.name`, the `evaluations` indexes, `artificial_analysis_intelligence_index_cost.cost_per_task.total_cost`, `pricing` (input, output, cache hit, cache write per 1M tokens), `performance.median_output_tokens_per_second`.
- `artificial_analysis_intelligence_index` is filled for 160 models and `artificial_analysis_engineering_index` for 160. `coding_index` and `agentic_index` are empty for every model on the free tier.
- Effort is part of the model. `claude-opus-5-5-high` is named "Claude Opus 5.5 (High, Default Fallback)", and `claude-opus-5-5` is "(Max, Default Fallback)".
- Attribution to https://artificialanalysis.ai/ is required for free use.
- `/api/v2/language/models` (no `/free`) returns 403 on this tier, and `/api/v2/data/*` returns 410.

**OpenRouter**, `GET https://openrouter.ai/api/v1/benchmarks`, header `Authorization: Bearer <key>`. 1,846 items. Limited to 30 requests a minute and 500 a day.

- Every item has `source`, `model_permaslug` (like `anthropic/claude-opus-5.5-20260921`) and `display_name`. The response's `meta.as_of` dates it, and `meta.citation` gives the credit line when filtered to one source.
- `source=openrouter` items: `benchmark_type` (`tau_bench_verified_airline`, `gpqa_diamond`, `search_*`), `accuracy`, `accuracy_stddev`, `avg_cost_per_task`, `total_tasks`, `last_run_timestamp`. One configuration per model, not per effort.
- `source=design-arena` items: `category` (`codecategories`, `website`, `uicomponent`, …), `elo`, `win_rate`.
- `source=artificial-analysis` items repeat AA's indexes. They are ignored, since AA is fetched directly **(call)**.

Sample, OpenRouter evals as of 17 Nov: τ-bench Sonnet 5.5 0.79 at $0.16 per task, Opus 5.5 0.75 at $0.34, Haiku 5.5 0.73 at $0.01, Fable 5.2 0.68 at $0.79.

## Design

### Keys

- Read from the environment: `OMNI_AA_KEY` and `OMNI_OPENROUTER_KEY` **(call)**. They are never written to disk by the app, never sent to the page, and never logged.
- A source with no key is skipped. The page says which key is missing and shows the PowerShell line to set it (`setx OMNI_AA_KEY …`), noting that the server must be restarted.
- Each key is sent only to its own source's host.

### Fetching (`server/benchmarks.ts`, new)

- `fetchSources()` fetches AA's pages until `pagination.has_more` is false, then OpenRouter's `source=openrouter` and `source=design-arena`.
- The result is written to `~/.omni/benchmarks.json`: per source, `fetchedAt`, `asOf` (OpenRouter's `meta.as_of`, or AA's `fetchedAt`, since AA gives no date), and the trimmed fields above. Write to a temporary file, then rename. `OMNI_BENCHMARKS` overrides the path, for tests.
- **One source failing keeps that source's last good data** and records `error` and `failedAt` for it. The other source still updates.
- A response missing the expected fields counts as a failure, not as empty data.
- **Weekly refresh:** on server start, and then once a day, the server checks each source's `fetchedAt`. When it is 7 or more days old, it fetches that source **(call: the daily check is a timer, so the PC being off on the due day only delays the refresh)**. Only one fetch runs at a time.
- **Refresh button:** `POST /api/benchmarks/refresh` needs the page's token. It fetches now, and refuses a second press within 10 minutes **(call)**, to stay far below OpenRouter's limits.

### Candidates

A candidate is one tool, one model id, and one effort that the tool can run.

One rule covers both tools, checked against AA's data on 2026-11-30:

- **Effort comes from the slug.** A slug ending in `-low`, `-medium`, `-high` or `-xhigh` has that effort, and the model id is the slug without it.
  - `gpt-6-2-sol-xhigh` ("GPT-6.2 Sol (Xhigh)") becomes `gpt-6-2-sol`, `xhigh`.
  - `claude-opus-5-5-high` becomes `claude-opus-5-5`, `high`.
- **A base slug with no suffix is `max`**, and its bracketed name says so: `gpt-6-2-sol` is "(Max)", `claude-opus-5-5` is "(Max, Default Fallback)". A base slug whose name doesn't start with "(Max" is skipped.
- **Every other variant is skipped:** `-non-reasoning`, `-adaptive`, `-non-reasoning-low-effort`, `-daybreak-blue` and anything unknown. The skipped slugs are counted in `GET /api/benchmarks`, so a new naming style shows up instead of silently vanishing.
- **Claude Code:** AA models whose `model_creator.name` is Anthropic, released within the last 12 months, whose model id matches `^claude-(opus|sonnet|haiku|fable)-\d+(-\d+)?$` **(call)**. AA's ids match the ids in Claude Code's own logs (`claude-opus-5-5`, `claude-sonnet-5-5`).
- **Codex:** AA models whose model id equals a `~/.codex/models_cache.json` slug with dots turned into dashes. The id written by Apply is the Codex slug, for example `gpt-6.2-sol`. On 2026-11-30, 10 of the 12 cached slugs matched. `gpt-reserve` and `codex-auto-review` have no AA data, so they get no row.
- **An id not yet seen in this PC's session logs** is marked "not used here yet", and its Apply asks a second time **(call)**. Part 1's model check only checks characters, so it can't catch an id the tool would refuse.
- **OpenRouter's numbers join by model, not by effort.** `anthropic/claude-opus-5.5-20260921` becomes `claude-opus-5-5`: drop the provider and the date suffix, and turn dots into dashes. The same τ-bench score then shows on every effort of that model, marked "all efforts".
- The builder checks the mapping against the live data and logs, in the test fixtures, any model that fails to map.

### Weights (`~/.omni/weights.json`)

- **Sliders, 0 to 10:** Quality, Cost and Speed, as on AA's recommender.
- **Focus checkboxes**, which decide what Quality means:
  - General: AA Intelligence Index.
  - Engineering: AA Engineering Index.
  - Tool use: OpenRouter τ-bench.
  - Design: Design Arena Elo, the average of `codecategories`, `website` and `uicomponent` **(call)**.
- **Built-in defaults (call):**

  | Agent | Quality | Cost | Speed | Focus |
  |---|---|---|---|---|
  | implementer | 8 | 5 | 2 | General, Engineering, Tool use |
  | bug-fixer | 8 | 5 | 2 | General, Engineering, Tool use |
  | reviewer | 9 | 3 | 1 | General, Engineering |
  | test-writer | 6 | 7 | 2 | Engineering, Tool use |
  | docs-writer | 5 | 7 | 4 | General |
  | any other | 6 | 5 | 3 | General, Tool use |

- An installed or cloned agent with a built-in's name gets that built-in's defaults until its own weights are saved **(call)**.
- The file is keyed by agent key: `built-in/<name>`, `user/<name>`, `project/<repo path>/<name>` or `plugin/<plugin>/<name>`. Each entry holds the weights, `savedAt`, and the last `applied` suggestion: `{ tool, model, effort, at, dataAsOf }`.
- `OMNI_WEIGHTS` overrides the path, for tests. Writes are atomic. An unreadable file means the defaults are shown and saving is refused, so the file is never overwritten.

### Ranking (`server/benchmarks.ts`)

For one agent and one of its tools:

1. Take that tool's candidates.
2. For each metric in use, scale every candidate's value to 0–1 between the lowest and highest candidate:
   - Quality is the average of the scaled focus metrics, with a missing focus metric counted as 0. Changed on 2026-12-01: skipping it let older models with only a τ-bench score outrank newer models with full data.
   - Cost is AA's cost per task on a log scale, inverted so cheaper is better **(call: costs span over 100 times)**. A candidate with no AA cost has no cost. Changed on 2026-12-01: OpenRouter's τ-bench cost per task is shown but not scored, because it measures a different, much cheaper task than AA's and the two can't share one scale.
   - Speed is AA's median output tokens per second.
3. Score = (Quality × q + Cost × c + Speed × s) / (q + c + s).
4. **Missing data:** a candidate missing a metric is marked "partial data". A missing focus metric counts as 0, and a missing cost or speed is left out of the score. A candidate with no Quality metric at all is left out.
5. Return the top 10 with every raw number, its source and date, and which metrics were missing.

The #1 is the suggestion, and #2 replaces the 22 Nov design's "step up".

### What a run records (`server/runs.ts`, `server/sessions.ts`)

This is the part of the 22 Nov groundwork that ratings need, and nothing more.

- **Asked for:** a run records `effort`, the effort of the agent version it ran (empty without an agent), next to the `model` it already records.
- **What really ran:** when a run ends, find its session as the 22 Nov design says: same tool, no parent, `cwd` equal to the run's folder, and a first timestamp between 5 seconds before the start and the end. With exactly one match, save `used: { model, effort, tokens }` on the run.
  - No match or several: fall back to what was asked for, or "not recorded".
  - The lookup never delays or fails the end of a run.
  - A run the server lost on a restart uses the fallback.
  - A run saved before this change is looked up when it is rated.
- **`readClaude`** reads the top-level `effort` on assistant entries, and the comment saying Claude Code doesn't log it goes.
- Tests point the lookup at a temporary home, never at the real logs.

### Ratings (`server/ratings.ts`, new)

These are as designed on 22 Nov, with these changes:

- The file is `~/.omni/ratings.json`, keyed by run id. Each entry is `{ stars, at, project, agent, tool, model, effort, tokens, status, started, ended }`.
- `model`, `effort` and `tokens` come from the run's `used`, or its fallback, from the section above.
- `agent` is the full agent key: `run.agent` plus `run.repo` for a project agent **(call)**, since a run records `project/<name>` without the repo. It is empty for a run without an agent.
- `POST /api/runs/rate { id, stars }` needs the token. It takes whole numbers 1–5, only for ended runs, and rating again replaces the stars and the date.
- Rating happens in the run's panel, as a labelled, keyboard-usable radio group.

### API (`server/api.ts`)

- `GET /api/benchmarks`: each source's `asOf`, `fetchedAt`, `error`, `failedAt`, and whether a key is set. Never the key itself.
- `GET /api/suggestions?agent=<agent key>&tool=<tool>`: the weights in use (saved or default), the ranked list, and the agent's ratings grouped by model and effort, each with its average, count and latest date.
- `POST /api/weights { agent, weights }` needs the token, and checks the ranges and focus names.
- `POST /api/benchmarks/refresh` needs the token.
- **Apply** uses part 1's `POST /api/agents/save` with `model` and `effort` changed and the other fields as read, plus the version's `stamp`. Afterwards the page sends `POST /api/weights` with `applied`. A stale stamp refuses as in part 1, and nothing is recorded as applied.

### The page (`src/Agents.tsx`)

A **Suggestions** section in each agent's detail view, one per tool version:

```
Suggestions for Claude Code                          AA data 30 Nov · OpenRouter evals 17 Nov  [Refresh]
Quality ●●●●●●●●○○  Cost ●●●●●○○○○○  Speed ●●○○○○○○○○   Focus: [x] General [x] Engineering [x] Tool use [ ] Design

   Model, effort          Score  AA intel  AA eng  τ-bench (all efforts)  Cost/task   Your stars
1  claude-opus-5-5 high    0.82   51.8      …       0.75                   $…          4.0 (3, latest 28 Nov)   [Apply]
2  claude-sonnet-5-5 xhigh 0.79   49.9      …       0.79                   $…          not rated               [Apply]
…
[ ] Sort by my ratings          Now in the file: claude-opus-5-5, xhigh   Applied 30 Nov, from data of 30 Nov
Data: Artificial Analysis (artificialanalysis.ai) · OpenRouter evals and Design Arena via openrouter.ai
```

- Every source column header carries its date. Data whose `asOf` is over 30 days old is marked "may be stale" **(call)**.
- The current `model` and `effort` in the file are shown, so a suggestion that is already applied reads as such.
- **Apply** asks first: "Write claude-opus-5-5, high to `<path>`?". For a plugin agent, the warning from part 1 is repeated.
- **Built-in agents:** no Apply, and the page offers Install instead, since part 1 makes built-ins read-only. Sliders still save for them.
- **"Sort by my ratings"** reorders by average stars, then by count. Unrated rows go last, in score order. The Score column stays.
- A source error shows its message and the date of the data still in use.
- No key shows the missing key's setup line. Changed on 2026-12-01: that source's columns stay, with their dates, while it has cached data, because the cached data still ranks the rows.
- The credit line to both sources is always visible.
- Labels, `role="alert"` for errors, and keyboard sliders, as elsewhere in the app.

### Docs

- `README.md`: the two keys and how to set them, what is fetched and how often, the three files in `~/.omni/` and what they hold (no code, no task text), and the credit to both sources.
- `docs/PLAN.md`: part 2 points here.
- Mark `2026-11-22-model-picks-and-ratings-design.md` as replaced by this file, except for its ratings and lookup sections.

## Constraints

- No new dependencies: `fetch` is built into Node.
- Both APIs are external and may change shape. A changed shape degrades to an error with the last good data, never to a crash or a wrong ranking.
- Model ids written by Apply must pass part 1's model check and `startRun`'s.
- Part 1 is merged (PR #2). This builds on `main`.
- None of the 22 Nov design is built yet. Runs record no `effort` or `used`, no session lookup runs at the end of a run, there is no `server/ratings.ts`, and `readClaude` doesn't read effort. Current Claude logs do carry a top-level `effort`.

## Tests

- **Fetching**, with stubbed `fetch`:
  - AA paging.
  - One source failing keeps its old data while the other updates.
  - A response missing fields counts as an error.
  - The weekly check fetches only stale sources.
  - Refresh is refused within 10 minutes.
  - No key means no request.
  - A key never appears in what the API returns or in an error.
- **Mapping:** Claude slugs with and without an effort, Codex dots and dashes, OpenRouter permaslugs with a date, a non-reasoning variant dropped, an unknown model skipped.
- **Ranking:**
  - Scaling, the log-scale cost, and missing metrics marked partial.
  - No Quality metric leaves a candidate out.
  - Weights all zero are refused.
  - Default weights by name.
  - Stars never change the score.
- **Ratings:** as in the 22 Nov design's tests, keyed by agent.
- **Apply:** writes only `model` and `effort`, refuses a stale stamp, and records `applied` only after a successful save.
- **Browser:** open an agent, move a slider, see the order change, sort by ratings, Apply and see the file change, rate a run by keyboard.

## Done when

On this PC, with both keys set:

- The Agents page shows suggestions for the implementer with both sources' dates.
- Apply on a user agent changes its file, and the next chat uses that model.
- A run of that agent can be rated, and the stars show on its row.
- With the AA key removed, the page says so, and OpenRouter's columns still show.

## Left to the builder

- Layout, wording, how sliders and stars are drawn.
- How many rows show before "more".
- Whether averages are computed on the server or in the page.
