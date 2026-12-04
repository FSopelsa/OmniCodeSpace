# #0001 Remove folder in the Runs and Reports UI can delete ignored worktree files such as .env without confirming with the user.

- 2026-12-03T15:46:48Z `issue`: Remove folder in the Runs and Reports UI can delete ignored worktree files such as .env without confirming with the user. [src/Runs.tsx]
- 2026-12-03T15:54:29Z `attempt`: Added a native confirmation in the shared RunPanel removal handler with the worktree path and ignored-file warning. Added a unit test for cancel and confirm. [src/Runs.tsx] (partial)
- 2026-12-03T15:57:12Z `fix`: RunPanel now warns about the target folder and ignored files before calling /api/runs/remove. Unit test and Chromium checks in Roster and Reports confirmed cancel sends no request and confirm sends one. [src/Runs.tsx]
