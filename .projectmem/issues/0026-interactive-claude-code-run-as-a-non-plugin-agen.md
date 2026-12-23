# #0026 Interactive Claude Code run as a non-plugin agent fails at start: "--agents takes a JSON object, or a file path only with --print (-p)". interactiveCommand passes the agent file path to --agents without -p.

- 2026-12-21T15:50:35Z `issue`: Interactive Claude Code run as a non-plugin agent fails at start: "--agents takes a JSON object, or a file path only with --print (-p)". interactiveCommand passes the agent file path to --agents without -p. [server/runs.ts:136]
- 2026-12-21T15:53:14Z `fix`: Interactive Claude runs now pass the agent definition to --agents as inline JSON (headless -p runs keep the file). Test "an interactive Claude run gets the agent as JSON..." checks the args through node-pty, and real claude.exe 2.1.353 started as the agent with inline JSON in a pty.
