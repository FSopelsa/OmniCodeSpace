# #0030 Reselecting the open agent can clear the unsaved flag without remounting its editor, allowing a trial against an older saved prompt.

- 2026-12-23T15:21:18Z `issue`: Reselecting the open agent can clear the unsaved flag without remounting its editor, allowing a trial against an older saved prompt. [src/Agents.tsx:587]
- 2026-12-23T18:14:20Z `attempt`: Keep the open editor and its dirty state when the selected agent is clicked again. Reproduced the extra dialog before the change, then passed the same interaction in Chromium. (worked)
- 2026-12-23T18:14:24Z `fix`: Reselecting an agent leaves its draft unchanged and Try it disabled. Chromium confirmed no discard prompt, followed by a successful stand-in trial after restoring the saved text.
