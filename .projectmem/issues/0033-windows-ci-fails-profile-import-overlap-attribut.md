# #0033 Windows CI fails profile import, overlap attribution and reviewed draft removal on deepen-todo-list and main

- 2026-12-27T08:55:27Z `issue`: Windows CI fails profile import, overlap attribution and reviewed draft removal on deepen-todo-list and main [.github/workflows/test.yml]
- 2026-12-27T08:58:18Z `attempt`: Used realpathSync.native on the API, overlaps and runs fixture roots, as in event.test.ts. All three original failures reproduced with short TEMP before the change and passed afterward on Windows Node 26. [test/api.test.ts:11] (worked)
- 2026-12-27T09:02:12Z `fix`: Expanded short Windows temp paths at fixture creation in api, overlaps and runs tests. On Windows Node 24.24.0 with 8.3 TEMP, tsc passed and the host suite had 379 passes, 3 skipped, 0 failures. Remote CI awaits push. [test/api.test.ts:11]
