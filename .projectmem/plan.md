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
- [ ] 4. Features: #38 ahead/behind main on hover (done), Data step 2 "make your own chart" (done, saved charts on this PC only, as the owner chose), Agents page part 3 (the owner picked stats and history, live status, and try it and checks to design first; draft in docs/superpowers/specs/2026-12-11-agents-page-part-3-design.md, waiting for the owner's approval before any build)

Ten more to-dos, asked 2026-12-11 (branch `claude/todo-ten`, not pushed):
- [x] #46 To-do lists no longer repeat tasks from merged worktrees; Suggested #7 legacy CLAUDE.md on Turn off
- [x] #31 Agents Install clicked through; #3 real Codex terminal check; #47 missing node-pty test; #27 closed by measurement; #1 research note
- [ ] Waiting for the owner: #2 font pick, #24 Codex notify (chain or replace the existing computer-use notify), Suggested #8 Pages (turn on or delete pages.yml), #26 toast, #28 still blocked by Codex's sandbox

## Next
_Queued, but not started._

- [ ] [AI chat in OmniCodeSpace](../docs/ai-chat-plan.md) follows Flight Desk's conversation flow with short-lived memory, retry and a fresh chat from any local view.
- [ ] Terminal view in the page: built. Still to check with the owner: a real Codex interactive run, and Esc then Tab in a real run (`TODO.md` #3)
- [ ] Needs the owner: a Windows toast after granting browser permission (#26), local models through Ollama and OpenCode (`docs/PLAN.md` step 10), a cloud session ordering a local agent on GitHub (step 11)

## Someday / maybe

## Shipped
_Move completed plans here so the top stays about the future._

- [x] Desktop notifications when an agent needs you, a run ends, or an order or report arrives (`TODO.md` #4)
