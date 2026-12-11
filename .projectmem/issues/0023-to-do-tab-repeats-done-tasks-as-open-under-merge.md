# #0023 To-do tab repeats done tasks as open under merged worktrees: todoLists adds every linked worktree and only hides items identical in General

- 2026-12-11T19:41:47Z `issue`: To-do tab repeats done tasks as open under merged worktrees: todoLists adds every linked worktree and only hides items identical in General [server/project.ts:89]
- 2026-12-11T19:41:50Z `fix`: todoLists hides branch items unchanged since the merge-base (count = max of base and General), so merged worktrees and stale or reworded copies drop out. New test in test/project.test.ts; project tests 6/6; this repo now shows only General. [server/project.ts:89]
