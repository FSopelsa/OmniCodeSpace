# To-do

- [ ] Research 3D map view - solar system
- [ ] Try the font Cascadia Mono in the different themes
- [ ] Terminal view in the page: an Interactive run you can type into from the Roster (PLAN.md, "Terminal view in the page"). Page built; still to check with a real Claude Code and Codex run, Allow push and a missing node-pty
  - Claude Code checked 2026-12-07. Still to check: Codex interactive, and Esc then Tab in a real run.
- [x] Desktop notifications when a chat or run needs you, a run ends, or an order or report arrives, while an Omni tab is open (PLAN.md, "Desktop notifications")
- [x] Push gate: also catch GitHub MCP push tools, not just shell commands (docs/audit-2026-11-06.md #1)
- [x] Say in README and runs.ts that local programs can read the page token (audit #2)
- [x] Orders: stop two overlapping checks from starting two questions at once (audit #3)
- [x] Honour CLAUDE_CONFIG_DIR for the session list and "What agents can touch" (sessions.ts, setup.ts), not only Plan left (audit #4, wider in 2026-11-09 audit #5)
- [x] Share one pushError helper between orders.ts and todo.ts (audit #5)
- [x] Keep one midnight() in datasets.ts and import it in Data.tsx (2026-11-09 audit #6)
- [x] Order branches claude/a-b and claude/a/b get the same worktree folder, so the second run fails
- [x] Template editor in Omni: create, edit and delete a project's .omni/templates from the app, with a reminder to commit, like the To-do view
- [x] Data tab: show ponytail's band tasks (cost, turns, agent time, tokens, reuse, tests) per project
- [ ] Orders: show SSH-signed commits as signed but unchecked, since git reports them as N without an allowed-signers file
- [ ] Orders: cache each order's signature check by commit, so a check doesn't run gpg for every order every time
- [x] Runs: ask before Remove folder, since it also deletes ignored files such as .env
- [ ] Runs: save records for repos whose .git is a file (linked worktrees, submodules)
- [ ] Runs: check new run ids against saved ones, now that records are kept
- [ ] Runs: save the last lines before a hard restart (saves are throttled to every 2 seconds)
- [ ] Review: show non-ASCII conflict file names unescaped (core.quotePath=false)
- [ ] Tests: cover removing an order run's folder, and the merge check in an empty checkout
- [ ] Lamps: a Claude chat that ends in a local slash command shows Working until it goes quiet
- [ ] Event log: add a PostToolUse hook that logs the files each chat changes, once the view of worktrees touching the same files is built (PLAN.md data step 4)
- [ ] Event log: Codex events through the notify setting in ~/.codex/config.toml
- [ ] Notifications: select the Claude Code chat in Roster when its notification is clicked
- [ ] Notifications: verify a Windows desktop toast after granting browser permission
- [ ] Runs: append each new line to a .jsonl record instead of rewriting the whole <id>.json every 2 seconds, if long runs make saving slow
- [ ] Codex: turn repos on from Codex sessions too, if its sandbox ever allows .git writes
- [ ] On everywhere: skip a gitignored AGENTS.md or CLAUDE.md in the notes commit instead of failing and leaving the other note staged
- [ ] On everywhere: Turn off deletes and commits a CLAUDE.md that holds only @AGENTS.md even when you wrote it; remember in git config that enable created it
- [ ] Agents: click through Install on a built-in in the browser (the route is checked, the form is not)
- [ ] Reports: /api/runs/cards runs several git commands per card on every poll, so many old run records slow it down
- [ ] Agents: a Codex agent whose effort is outside low..max (such as minimal) can't be started from the app
- [x] Agents and On everywhere: use CLAUDE_CONFIG_DIR for user settings.json in agents.ts and everywhere.ts
- [x] Reports: the fix report paragraph is written twice, in server/cards.ts (OUTCOME_ASK) and in the Fix task in src/Runs.tsx
- [x] Setup: a quoted TOML value with an unknown backslash escape in config.toml or a Codex agent file makes /api/setup fail for the whole repo view, since toml() throws; the Agents page already shows such a file read-only
- [x] Setup: deduplicate Codex user skills found in both ~/.agents/skills and ~/.codex/skills so React keys stay unique
- [ ] In Tracks, Map : -Hovering a branch/commit should show if it's behind/ahead of main

## Suggested

1. [ ] README: document the Projects and Explain views, and update the "6 views" line, the built-in agents list and the Layout section
2. [ ] CI: run npm test and npm run check on pushes and pull requests (the only workflow publishes Pages)
3. [ ] Repo: untrack .superpowers/brainstorm, including its .last-token file, and add it to .gitignore
4. [ ] Repo: remove or move the two Skärmbild screenshots at the root
5. [ ] Remotes: strip the whole login from a URL whose password contains an unencoded @ (server/stack.ts, audit 2026-11-06)
6. [ ] Runs: pressing Stop a second time on macOS or Linux should not return an error (audit 2026-11-06)
7. [ ] Choose a license and add a LICENSE file
