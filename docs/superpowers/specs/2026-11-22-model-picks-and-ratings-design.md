# Model picks and star ratings for agent templates

Status: Replaced by [2026-11-30-model-suggestions-design.md](2026-11-30-model-suggestions-design.md), which builds on the ratings and session-lookup sections below.

Lines marked **(call)** were decided by the designer, not by Felix.

## Why

A model is picked by guesswork today, so cheap jobs can run on expensive models and hard jobs on weak ones. Each template should point to the best result for the least cost. Felix's own ratings should then show, over time, whether that holds for his work, and give data for improving the picks.

## Goals

- Each built-in template recommends a tool, model and effort, with a step-up choice and the reason for both.
- A run can be rated 1 to 5 stars once it has ended.
- The Start dialog shows the average and the number of ratings for each choice, per template.
- A rating records what really ran, including when the model field was left empty.

## Non-goals

- Fetching benchmarks or prices automatically. The picks are updated by editing the templates.
- Sharing ratings between PCs, written comments on ratings, a ratings chart, or clearing a rating.
- A template editor (already in `TODO.md`).
- An effort trailer on orders, and Codex's `ultra` effort **(call)**: the index has no data for `ultra`.

## Anti-goals

- Stars changing, reordering or overriding the pre-filled choice.
- An average shown without its count.
- A guessed model or effort saved as what ran.
- Ratings lost by "Remove folder", or a ratings file overwritten because it couldn't be read.

## Decided by Felix

- Rate results 1 to 5 stars, averaged per model per template.
- Start from the main Claude models and the GPT-6 family, using Artificial Analysis as a main source.
- Stars are only shown. They never switch the pre-filled model.
- Ratings live in one local file.

## Approaches

Where ratings live:

1. **One local file (picked by Felix).** Covers every project, survives "Remove folder" and never dirties a repo. Each PC has its own averages.
2. One file synced through git. Shared averages, but a changed file and a possible merge after every rating.
3. A field in each run's record. Least code, but "Remove folder" deletes the record and the stars with it.

What stars do:

1. **Only show (picked by Felix).**
2. Switch the pre-fill to the best average. One bad run could flip it while there are few ratings.

## The picks

From the [Artificial Analysis Coding Agent Index](https://artificialanalysis.ai/agents/coding-agents) v2.1, read 2026-11-22. Each template uses the benchmark nearest its job. Cost is the average API cost per task, which only approximates subscription usage.

| Template | Benchmark | Recommended | Score, cost | Step up | Score, cost |
|---|---|---|---|---|---|
| Implementer | FrontierCode (build) | Codex, `gpt-6.2-sol`, xhigh | 40.4, $0.90 | Codex, `gpt-6.1-sol`, max | 42.5, $1.51 |
| Bug fixer | Terminal-Bench (terminal) | Codex, `gpt-6.2-sol`, xhigh | 57.6, $0.90 | Codex, `gpt-6.2-astra`, high | 60.1, $2.37 |
| Test writer | FrontierCode (build) | Codex, `gpt-6.2-sol`, high | 38.3, $0.76 | Codex, `gpt-6.2-sol`, xhigh | 40.4, $0.90 |
| Reviewer | SWE-Atlas-QnA (read code) | Codex, `gpt-6.1-sol`, max | 59.9, $1.51 | Claude Code, `claude-fable-5-2`, medium | 63.7, $2.89 |
| Docs writer | SWE-Atlas-QnA (read code) | Codex, `gpt-6.2-sol`, medium | 50.3, $0.57 | Codex, `gpt-6.1-sol`, max | 59.9, $1.51 |

Limits of this data:

- No benchmark measures review or docs, and none were run on Felix's code.
- Opus 5.5 ($12.61), Sonnet 5.5 ($11.40) and Haiku 5.5 ($2.25) are only measured at max. At that effort none is a value pick. Lower efforts can be tried and rated.
- GPT-5.6 Luna is cheap per token, but the index pages read had no score for it.
- No reliable survey of what developers prefer per role was found.

## Design

### Templates (`templates/*.md`, `server/templates.ts`)

Three new flat frontmatter fields, next to `tool` and `model`:

```
tool: Codex
model: gpt-6.1-sol
effort: max
step-up: Claude Code, claude-fable-5-2, medium
evidence: Reading code 59.9 at $1.51 per task, step-up 63.7 at $2.89 (Artificial Analysis, 2026-11-22)
```

- `effort` is one of low, medium, high, xhigh or max. Anything else reads as empty.
- `step-up` needs exactly three valid parts, otherwise it is ignored.
- Model names are full ids, not aliases like `sonnet`, so they match what the logs record.
- A project's template overrides all of this, as it does today.
- Docs writer moves from Claude Code with Sonnet to the pick above.
- **(call)** Codex can't commit in Omni's sandbox. Implementer's description stops promising a commit. Its commit step, and Bug fixer's, gain: "If you can't commit here, leave the changes uncommitted and say so."

### Starting a run (`server/runs.ts`, `server/api.ts`, `server/orders.ts`)

- `effort` travels with `model` from the dialog through `POST /api/runs` and `POST /api/orders/run` to `startRun`. Any value outside the five is refused, because it goes on a command line.
- Claude Code gets `--effort <value>`. Codex gets `-c model_reasoning_effort=<value>`. Both apply to read-only runs too. An empty effort adds no flag.
- A run also records `effort` and `templateKey`: `omni/<id>` for a built-in template, `<repo path>/<id>` for a project's own, and empty for none. A project's template has different instructions, so its averages are kept apart **(call)**.

### What really ran (`server/runs.ts`, `server/sessions.ts`)

- When a run ends, find its session in `allSessions()`: same tool, no parent, `cwd` equal to the folder the agent ran in, and a first timestamp between 5 seconds before the run started and when it ended.
- With exactly one match, save `used: { model, effort, tokens }` on the run and write the record at once. The lookup never delays or fails the end of a run.
- With no match or several, fall back to the model and effort that were asked for. If no model was asked for, it is "model not recorded".
- Do the lookup at the end of the run, not at rating time. In a test on the five saved runs on 2026-11-22, three matched exactly one log, with model, effort and tokens. The other two runs' Codex logs were no longer on disk.
- A run the server lost track of on a restart has no end time, so it is never matched: a later run in the same folder could be mistaken for it. It uses the fallback.
- Tests point the lookup at a temporary home, never at the real logs.
- A run saved before this change is looked up when it is rated. Its `templateKey` comes from its template name, through `templates(repo)`.
- `readClaude` starts reading the top-level `effort` on assistant entries, and the comment saying Claude Code doesn't log it goes. Roster and Map will then show effort for Claude chats as well.

### Ratings (new `server/ratings.ts`)

- The file is `~/.omni/ratings.json`, the cross-repo folder `docs/PLAN.md` already names. `OMNI_RATINGS` overrides the path, for tests.
- It maps a run id to `{ stars, at, project, templateKey, tool, model, effort, tokens, status, started, ended }`. It holds no task text, output or code. Tokens and times are there for judging cost against stars later.
- `POST /api/runs/rate { id, stars }` needs the page's token. It accepts whole numbers 1 to 5, only for a run that is finished, failed or stopped. Rating again replaces the stars.
- `GET /api/ratings` returns the entries.
- Writes go to a temporary file that is renamed over the old one. A missing file means no ratings. An unreadable file makes both routes report an error, and is never written over. Starting runs still works.

### Start dialog (`src/Runs.tsx`)

```
Template  [ Reviewer ]
          Reading code 59.9 at $1.51 per task, step-up 63.7 at $2.89 (...)

(o) Codex, gpt-6.1-sol, max                 Recommended   4.3 stars (6 runs)
( ) Claude Code, claude-fable-5-2, medium   Step up       not rated yet
( ) Claude Code, claude-opus-5-5, high      You used it   3.0 stars (1 run)

Tool    (o) Codex  ( ) Claude Code
Model   [ gpt-6.1-sol ]
Effort  [ max ]
```

- Rows are the recommendation, the step-up, then other rated combinations for that template key, most-rated first. Averages never change the order of the first two.
- A row is one tool, model and effort **(call)**: the same model at medium and at max differs too much in cost and score to share an average.
- Choosing a row fills the three fields, which stay editable. Changing the tool clears model and effort.
- Effort's empty choice reads "Tool's default".
- With no template, the rows are the rated runs that had none.
- Ratings with no known model stay in the file but get no row.
- A known model with no known effort gets its own row, labelled "effort not recorded". Choosing it leaves Effort empty.
- Averages show one decimal.
- "Fix these findings" pre-selects Bug fixer today without applying its tool and model. It will apply all three fields once templates load, unless the fields were already edited.
- Running an order keeps its requested tool and model, and only gains the Effort field.

### Rating (`RunPanel`)

- An ended run shows "How good was the result?" with five stars and its current rating, plus the model and effort that ran.
- The stars are a labelled radio group that works by keyboard and screen reader, and a save error is announced.
- Every ended run can be rated, including failed runs, orders and runs without a template **(call)**. Each fix run is rated on its own.

### README

Update the templates table, the frontmatter example, and the privacy notes: what the ratings file holds and where it is.

## Constraints

- No new dependencies.
- Built-in picks must be model ids the installed tools accept. The Codex ids and efforts above were in Codex's own model list on 2026-11-22.
- Both log formats are internal to their tools, so a changed format must degrade to "not recorded", never to an error.
- `2026-11-16-review-cards-design.md` changes the same files (`server/runs.ts`, `src/Runs.tsx`), so the two are built one after the other.
- That design expects fixes reported as "fixed in <sha>". With Codex as Bug fixer there is no sha, so it will need a "fixed, not committed" state when it is built. That change is outside this design.

## Tests

- Both tools' commands with and without effort, read-only included, and a refused effort.
- Template parsing of the new fields, including bad values.
- Session matching: one, none, several, a subagent, and an order question's folder.
- `readClaude` effort.
- Ratings: save, replace, bad stars, a run still working, a missing token, an unreadable file left untouched, and a rating that outlives "Remove folder".
- Averages and row order, including that stars don't move the recommendation.
- In the browser: pick a template, switch row, rate a run by keyboard, and see the count change.

## Left to the builder

Exact wording, colours, spacing, how a star is drawn, and whether averages are computed on the server or in the page.
