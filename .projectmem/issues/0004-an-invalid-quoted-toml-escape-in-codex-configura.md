# #0004 An invalid quoted TOML escape in Codex configuration or an agent file can make /api/setup fail for the entire repo.

- 2026-12-03T16:46:59Z `issue`: An invalid quoted TOML escape in Codex configuration or an agent file can make /api/setup fail for the entire repo. [server/setup.ts]
- 2026-12-03T16:51:59Z `attempt`: Isolated TOML parse failures per file for setup/defaults, with an unreadable status for configs and healthy agent files still displayed. (partial)
- 2026-12-03T16:53:10Z `fix`: Setup tests confirm malformed Codex config values, table names and agent files are isolated while healthy agents, Claude rules and the valid config layer remain readable.
