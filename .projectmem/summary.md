# projectmem - OmniCodeSpace

_Last updated: 2026-11-28_

## Project purpose
A local workspace for coding agents and the people running them, with git as the shared memory. It shows your projects as track diagrams, shows which Claude Code and Codex sessions have worked on them, tells a returning agent what changed since it last looked, and starts agents in their own…

## Recent issues
- [DONE] #legacy_86ca Legacy issue: Fix the four main findings from the 2026-11-09 audit (fixed)
- [DONE] #legacy_7b57 Legacy issue: fixed dependency bug (fixed)

## Decisions
- No decisions logged yet.

## Notes
- Smooth the rough edges from the 2026-11-05 plan
- Merge prel/rough-edges into main
- - Update server-side run and template logic - Refresh the Runs UI to match the latest data flow - Extend run and template test coverage for regression protection
- Add the design for turning OmniCodeSpace on in every repo by default
- Never turn on repos cloned from someone else automatically
- - Update AGENTS guidance and server run handling - Refine roster and runs UI behavior - Extend run tests for the updated flow
- Add the build plan for turning OmniCodeSpace on in every repo by default
- Add the design for model picks and star ratings per template
- ..
- Merge: Merge prel/on-everywhere into main

## Key files
- `TODO.md`
- `server/orders.ts`
- `server/runs.ts`
- `server/sessions.ts`
- `src/App.tsx`
- `test/runs.test.ts`
- `test/sessions.test.ts`
- `tsconfig.json`
- `vite.config.ts`
- `//github.com`
- `src/Chart.tsx`
- `src/Data.tsx`
- `src/Map.tsx`
- `src/Roster.tsx`
- `src/index.css`
- `README.md`
- `server/api.ts`
- `server/templates.ts`
- `src/Runs.tsx`
- `templates/bug-fixer.md`

## Open questions
- None logged yet.
