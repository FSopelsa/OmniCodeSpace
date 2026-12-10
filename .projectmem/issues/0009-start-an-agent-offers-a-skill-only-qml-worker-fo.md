# #0009 Start an agent offers a skill-only QML worker for standalone runs, so it stops asking for its parent skill's inputs.

- 2026-12-09T23:19:30Z `issue`: Start an agent offers a skill-only QML worker for standalone runs, so it stops asking for its parent skill's inputs. [src/Runs.tsx]
- 2026-12-09T23:24:55Z `attempt`: Mark workflow workers by version and block direct runs and new defaults. Add a readiness-review fallback. [server/agents.ts] (worked)
- 2026-12-09T23:24:58Z `fix`: Picker smoke omits the installed QML worker and blocks stale selection. Both CLI launch tests reject it before creating a worktree. [src/Runs.tsx]
