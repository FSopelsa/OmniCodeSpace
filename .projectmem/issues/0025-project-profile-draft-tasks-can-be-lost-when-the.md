# #0025 Project profile draft tasks can be lost when the temporary checkout is removed after review.

- 2026-12-14T09:11:12Z `issue`: Project profile draft tasks can be lost when the temporary checkout is removed after review. [src/Projects.tsx]
- 2026-12-14T09:15:21Z `attempt`: Projects import test verified selection, conflicts and linked main. Last assertion incorrectly assumed an item completed only on feature stayed completed on an empty main. (partial)
- 2026-12-14T09:15:56Z `attempt`: Import passed. The API suite's repo inventory saw the three test repos until suite teardown. Scope fixture cleanup to the test. (partial)
- 2026-12-14T09:21:40Z `attempt`: Shared task routing passed linked-checkout and draft import tests. Remaining failures were a nullable share state in Reminder and the original General label expectation. (partial)
- 2026-12-14T09:23:50Z `attempt`: Chromium found an immediate branch import used the previous main revision after adding a draft suggestion. The server correctly refused it. Refresh Projects as soon as the draft write succeeds. (partial)
- 2026-12-14T09:24:53Z `attempt`: Refresh the parent Projects list immediately after adding suggestions. Chromium passed selective import, immediate branch collection, a new feature section and a 390px branch-origin check. Source folders stayed unchanged. (worked)
- 2026-12-14T10:40:17Z `fix`: Projects and run review now import selected draft suggestions into main’s shared TODO.md. 354 tests passed. Chromium verified section moves, branch import, cancellation and confirmed draft cleanup with a simulated run, retaining the chosen task and profile. [server/project.ts]
