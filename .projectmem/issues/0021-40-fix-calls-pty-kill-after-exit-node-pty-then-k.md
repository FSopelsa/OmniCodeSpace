# #0021 #40 fix calls pty.kill() after exit; node-pty then kills the exited child's PID after a 5 s timeout, hitting unrelated processes that reused the PID (exit 1)

- 2026-12-11T00:16:36Z `issue`: #40 fix calls pty.kill() after exit; node-pty then kills the exited child's PID after a 5 s timeout, hitting unrelated processes that reused the PID (exit 1) [server/terminal.ts]
- 2026-12-11T10:30:36Z `fix`: After exit, terminal.ts replaces node-pty's _agent._getConsoleProcessList with an empty list before kill(), so no stale-PID kill. New regression test fails on old code (killed old pid 6912), passes now; npm test at default concurrency 328/328 twice, exit 0, no AttachConsole noise. [server/terminal.ts:61]
