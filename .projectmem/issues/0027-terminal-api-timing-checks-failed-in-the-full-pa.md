# #0027 Terminal API timing checks failed in the full parallel Windows test run during Observability verification.

- 2026-12-21T16:23:54Z `issue`: Terminal API timing checks failed in the full parallel Windows test run during Observability verification. [test/api.test.ts]
- 2026-12-21T16:24:49Z `attempt`: Reduced the full Node test suite to three workers in the sandbox. API terminal cleanup still timed out after 13 seconds. (failed)
- 2026-12-21T16:35:48Z `attempt`: Stopped the two sandbox test processes and ran Node on the Windows host with three workers. All three terminal API checks completed in 1–2 seconds. (worked)
- 2026-12-21T16:35:53Z `fix`: Use the host runner for Windows process-tree tests. API type, resize and terminal stream tests passed unchanged outside the sandbox. [test/api.test.ts]
