# OmniCodeSpace — plan

> Editable **intent** file: ideas + plans — what we *mean to do*.
> This is NOT the event log. `events.jsonl` -> `summary.md` records what
> *happened*; this file records what we *intend*. The AI reads it at
> session start and edits it directly (like `PROJECT_MAP.md`): add ideas
> and plans, check items off, move done work down to Shipped. Plans are
> never logged as events.

## Ideas
_Loose thoughts, not yet committed to._

## Active plans
_What we're working toward now. Use `- [ ]` / `- [x]` checklists._

To-do sweep, agreed 2026-12-10, in this order (numbers are `TODO.md` items):
- [x] 1. #40: `npm test` exits on Windows
- [x] 2. Small fixes: #41 favicon, #43 untrack `.playwright-mcp/`, #42 Vega "fit-y" warning, #39 heading weights
- [x] 3. Smaller open items: #14 and #15 order signatures, #17 to #19 run records, #20, #22, #32, #33
- [ ] 4. Features: #38 ahead/behind main on hover (done), Agents page part 3, Data step 2 "make your own chart". The last two wait on a design with the owner: part 3's spec says each part gets its own design, and saved chart specs need a choice between this-PC-only and committed specs behind a URL-refusing loader

## Next
_Queued, but not started._

- [ ] Terminal view in the page: built. Still to check with the owner: a real Codex interactive run, and Esc then Tab in a real run (`TODO.md` #3)
- [ ] Needs the owner: a Windows toast after granting browser permission (#26), local models through Ollama and OpenCode (`docs/PLAN.md` step 10), a cloud session ordering a local agent on GitHub (step 11)

## Someday / maybe

## Shipped
_Move completed plans here so the top stays about the future._

- [x] Desktop notifications when an agent needs you, a run ends, or an order or report arrives (`TODO.md` #4)
