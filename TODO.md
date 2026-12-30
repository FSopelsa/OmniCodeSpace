# To-do

1. [x] Research 3D map view - solar system. Options and a question for the owner in docs/research-2026-12-11-solar-system-map.md
2. [x] Try the font Cascadia Mono in the different themes. Done 2026-12-12: a Code font setting under Theme offers Overpass Mono and Cascadia Mono, both bundled, and the terminal follows it
  - Compared 2026-12-11 in all eight themes on the Tracks commit history. Waiting for the owner's pick. Adopting it means a font package, since Windows 10 doesn't ship it, and the terminal too: src/Terminal.tsx sets "Overpass Mono" itself instead of using --font-mono.
3. [x] Terminal view in the page: an Interactive run you can type into from the Roster (PLAN.md, "Terminal view in the page"). Page built; still to check with a real Claude Code and Codex run, Allow push and a missing node-pty
  - Claude Code checked 2026-12-07. Codex 0.177 checked 2026-12-11: its screen, a typed follow-up, Esc interrupting a turn, Esc then Tab leaving the terminal, and Stop leaving no process. The missing node-pty case is now #47. Not checked: that interactive Codex really has no network (docs/PLAN.md).
4. [x] Desktop notifications when a chat or run needs you, a run ends, or an order or report arrives, while an Omni tab is open (PLAN.md, "Desktop notifications")
5. [x] Push gate: also catch GitHub MCP push tools, not just shell commands (docs/audit-2026-11-06.md #1)
6. [x] Say in README and runs.ts that local programs can read the page token (audit #2)
7. [x] Orders: stop two overlapping checks from starting two questions at once (audit #3)
8. [x] Honour CLAUDE_CONFIG_DIR for the session list and "What agents can touch" (sessions.ts, setup.ts), not only Plan left (audit #4, wider in 2026-11-09 audit #5)
9. [x] Share one pushError helper between orders.ts and todo.ts (audit #5)
10. [x] Keep one midnight() in datasets.ts and import it in Data.tsx (2026-11-09 audit #6)
11. [x] Order branches claude/a-b and claude/a/b get the same worktree folder, so the second run fails
12. [x] Template editor in Omni: create, edit and delete a project's .omni/templates from the app, with a reminder to commit, like the To-do view
13. [x] Data tab: show ponytail's band tasks (cost, turns, agent time, tokens, reuse, tests) per project
14. [x] Orders: show SSH-signed commits as signed but unchecked, since git reports them as N without an allowed-signers file
15. [x] Orders: cache each order's signature check by commit, so a check doesn't run gpg for every order every time
16. [x] Runs: ask before Remove folder, since it also deletes ignored files such as .env
17. [x] Runs: save records for repos whose .git is a file (linked worktrees, submodules)
18. [x] Runs: check new run ids against saved ones, now that records are kept
19. [x] Runs: save the last lines before a hard restart (saves are throttled to every 2 seconds)
20. [x] Review: show non-ASCII conflict file names unescaped (core.quotePath=false)
21. [x] Tests: cover removing an order run's folder, and the merge check in an empty checkout. The test found that a checkout on a branch with no commits showed as merging cleanly; fixed
22. [x] Lamps: a Claude chat that ends in a local slash command shows Working until it goes quiet
23. [x] Event log: add a PostToolUse hook that logs the files each chat changes, once the view of worktrees touching the same files is built (PLAN.md data step 4). Done 2026-12-12 without a hook: Claude Code and Codex logs already list the files each chat edits. The Map warns about files changed in two places, or by two chats since the last commit
24. [x] Event log: Codex events through the notify setting in ~/.codex/config.toml. Done 2026-12-12 through Codex's own hooks in ~/.codex/hooks.json instead, so notify stays as it is
25. [x] Notifications: select the Claude Code chat in Roster when its notification is clicked
26. [ ] Notifications: verify a Windows desktop toast after granting browser permission
27. [x] Runs: append each new line to a .jsonl record instead of rewriting the whole <id>.json every 2 seconds, if long runs make saving slow. Not needed: measured 2026-12-11, a save takes about 1 ms at 1,000 lines, 6 ms at 10,000 and 33 ms at 50,000, at most once every 2 seconds
28. [ ] Codex: turn repos on from Codex sessions too, if its sandbox ever allows .git writes. Checked 2026-12-11 with Codex 0.177's :workspace sandbox: other files write, but git config, update-ref and commit are still denied
29. [x] On everywhere: skip a gitignored AGENTS.md or CLAUDE.md in the notes commit instead of failing and leaving the other note staged
30. [x] On everywhere: Turn off deletes and commits a CLAUDE.md that holds only @AGENTS.md even when you wrote it; remember in git config that enable created it
31. [x] Agents: click through Install on a built-in in the browser (the route is checked, the form is not). Checked 2026-12-11: Install made both files and opened the copy, and a second Install showed "Codex already has an agent named researcher there."
32. [x] Reports: /api/runs/cards runs several git commands per card on every poll, so many old run records slow it down
33. [x] Agents: a Codex agent whose effort is outside low..max (such as minimal) can't be started from the app
34. [x] Agents and On everywhere: use CLAUDE_CONFIG_DIR for user settings.json in agents.ts and everywhere.ts
35. [x] Reports: the fix report paragraph is written twice, in server/cards.ts (OUTCOME_ASK) and in the Fix task in src/Runs.tsx
36. [x] Setup: a quoted TOML value with an unknown backslash escape in config.toml or a Codex agent file makes /api/setup fail for the whole repo view, since toml() throws; the Agents page already shows such a file read-only
37. [x] Setup: deduplicate Codex user skills found in both ~/.agents/skills and ~/.codex/skills so React keys stay unique
38. [x] In Tracks, Map : -Hovering a branch/commit should show if it's behind/ahead of main
39. [x] Type weights in Tracks, Roster, Agents, Map, To-do and Data: headings still use font-extrabold and font-bold. Match the 600 heading, 500 label scale now used in the header, Projects and Explain
40. [x] Tests: npm test never finishes on Windows. node-pty held each silent test program's worker and pipes open after exit (.projectmem issue 0018)
41. [x] Add a favicon link to index.html, since every page load logs a 404 for /favicon.ico
42. [x] Data: Vega logs 'Dropping "fit-y" because spec has discrete height.' for one of the charts
43. [x] Ignore .playwright-mcp/ in .gitignore and untrack its 35 committed screenshots and logs
44. [x] Terminal: node-pty's console-list agent prints 'Error: AttachConsole failed' to the server's stderr each time an interactive run ends on Windows, since the post-exit kill() now runs. Harmless, but noisy. Gone with #45's fix, which skips the console list after exit
45. [x] Tests: npm test failed 4 to 8 tests at random, as git or node exited with code 1. The #40 fix's kill() after exit made node-pty end the program's old PID 5 s later, which Windows had often given to another process (.projectmem issue 0021)
46. [x] To-do tab: lists from merged worktrees repeated tasks done here as open. A branch list now shows only what the branch changed since it forked (.projectmem issue 0023)
47. [x] Terminal: start an interactive run with node-pty missing and check the page shows terminal.ts's "Interactive runs need node-pty" message. Checked in test/terminal.test.ts and Chromium on 2026-12-23. The Start dialog shows the error and no folder, branch or run is created.
48. [ ] Event log: turn the hooks switch on again, approve its three Codex hooks with /hooks in Codex, then check a Codex permission prompt turns that chat's lamp amber, and that the hook's session id matches the Codex log
49. [x] Deepen the to-do list module: one read, change and share interface, sections named by heading text (docs/implement-todo-list-module.md, branch deepen-todo-list)
50. [x] Projects: keep the selected task after an unrelated edit to TODO.md, by matching its section and text instead of the revision (src/Projects.tsx:122)
51. [x] Keep the case-insensitive "Suggested" heading rule in one place: addToSection, draftSuggestions and src/Projects.tsx each have it (with architecture review candidate 5)
52. [x] Data and Map: show MCP calls, failures and time per server and tool from local Claude Code and Codex logs (docs/PLAN.md, data step 6)
53. [x] Data: chart local CSV, JSON and JSONL files from ~/.omni/data/ with size limits (docs/PLAN.md, data step 3)
54. [x] Agents: try a saved agent on a read-only question and show its answer inline (Agents page part 3)
55. [x] To-do: warn when the last fetch brought changes to the shared list (docs/PLAN.md, shared list step 6)
56. [x] To-do: add a source comment to the shared list without changing the source (docs/PLAN.md, shared list step 5)
57. [ ] Implement [AI chat in OmniCodeSpace](docs/ai-chat-plan.md) with short-term conversation history, Retry and New chat
58. [x] Add an optional Solar System workspace view with a rotatable camera, project and session details, and links to Classic Map and Roster.

## Suggested

1. [x] README: add explainer, planner and researcher to the list of built-in agents
2. [x] CI: run npm test and npm run check on each push and pull request, since the only workflow publishes Pages
3. [x] Add a LICENSE file, or say in the README that none is granted (README says none is granted; add a LICENSE if you pick one)
4. [x] Repo: untrack .superpowers/brainstorm, including its .last-token file, and add it to .gitignore
5. [x] Remotes: strip the whole login from a URL whose password contains an unencoded @ (server/stack.ts, audit 2026-11-06)
6. [x] Runs: pressing Stop a second time on macOS or Linux should not return an error (audit 2026-11-06)
7. [x] On everywhere: repos turned on before omni.createdclaudemd existed keep their CLAUDE.md on Turn off, since nothing says enable made it. Turn off now also checks that Turn on's own commit added it
8. [x] Pages: the Pages workflow fails on every push to main, because the repo has no Pages site (GitHub API 404). Turn Pages on in the repo settings, or remove .github/workflows/pages.yml. Done 2026-12-11: the owner set the Pages source to GitHub Actions, and the run started by hand published the site
