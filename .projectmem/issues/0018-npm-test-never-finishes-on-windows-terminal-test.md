# #0018 npm test never finishes on Windows: terminal.test.ts leaves node -e stdin echo children running (orphans from earlier runs still alive)

- 2026-12-10T10:17:40Z `issue`: npm test never finishes on Windows: terminal.test.ts leaves node -e stdin echo children running (orphans from earlier runs still alive) [test/terminal.test.ts]
- 2026-12-10T17:12:13Z `fix`: Real cause: node-pty 1.1 on Windows queues write() and kill() until a program first prints, so post-exit pty.kill() never ran for silent programs and its worker and pipes kept tests alive. terminal.ts forces _isReady before kill; echo tests wait for output. npm test 317/317, exits in 107s. [server/terminal.ts:59]
