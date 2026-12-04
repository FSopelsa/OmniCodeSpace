# #0002 Claude Code's alternate config directory is skipped when listing enabled plugins and managing everywhere settings.

- 2026-12-03T16:46:52Z `issue`: Claude Code's alternate config directory is skipped when listing enabled plugins and managing everywhere settings. [server/agents.ts]
- 2026-12-03T16:51:50Z `attempt`: Reused claudeDir for user agent and hook settings reads and writes. Verified the installed Claude CLI writes .claude.json inside the override with an isolated MCP registration. (partial)
- 2026-12-03T16:53:02Z `fix`: Agents and everywhere now use the alternate Claude directory. Targeted tests passed for creating agents, default settings, plugin discovery and hook install/read/remove; isolated Claude CLI confirmed .claude.json placement.
