# #0003 Roster grouped activity can hide a chat awaiting a decision and show the wrong branch. The Roster and Map also overflow at 390px. Reproduced with Playwright.

- 2026-12-01T22:58:56Z `issue`: Roster grouped activity can hide a chat awaiting a decision and show the wrong branch. The Roster and Map also overflow at 390px. Reproduced with Playwright. [src/Roster.tsx:66]
- 2026-12-01T23:14:28Z `attempt`: Show each asking session in a Roster queue, resolve linked worktrees by path, collapse run history, and refine Map routes and narrow layouts. Playwright reproduced the fixed handoff and 390px/768px fit. (worked)
- 2026-12-01T23:15:03Z `fix`: Roster now lists waiting chats individually and jumps to an exact verified worktree. Playwright passed keyboard handoff, collapsed run history, and no document overflow at 390px/768px. The worktree matcher tests cover nested paths, Windows case and separators, removed trees, and prefix collisions. [src/Roster.tsx]
