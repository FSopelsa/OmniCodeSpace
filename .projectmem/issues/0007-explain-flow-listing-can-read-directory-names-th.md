# #0007 Explain flow listing can read directory names through a linked .omni/flows folder.

- 2026-12-09T15:13:27Z `issue`: Explain flow listing can read directory names through a linked .omni/flows folder. [server/flows.ts]
- 2026-12-09T15:15:05Z `attempt`: Check flow directory and file paths for links before reading either. [server/flows.ts] (worked)
- 2026-12-09T15:15:08Z `fix`: Flow listing now checks its directory before reading. The combined flow test rejects a directory junction. [server/flows.ts]
