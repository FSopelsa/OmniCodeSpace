# #0001 Agents page TOML editor can append a duplicate bare key when a valid equivalent quoted key already exists

- 2026-11-30T20:27:16Z `issue`: Agents page TOML editor can append a duplicate bare key when a valid equivalent quoted key already exists [server/agentfile.ts:140]
- 2026-11-30T20:29:23Z `attempt`: Guarded writeCodex against quoted top-level assignment keys. Regression reproduced missing rejection before the guard and now passes for basic, literal, and escaped keys. [server/agentfile.ts:136] (worked)
- 2026-11-30T20:29:36Z `fix`: Refuse Codex agent saves with quoted top-level keys before touching the file. The targeted 18-test suite passes, including exact file preservation for three quoted spellings and normal edits with a quoted key inside a table. [server/agentfile.ts:136]
