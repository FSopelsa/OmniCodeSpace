# #0022 To-do Add sends an old section line with a new list revision after a heading moves

- 2026-12-11T19:40:31Z `issue`: To-do Add sends an old section line with a new list revision after a heading moves [src/Todo.tsx:106]
- 2026-12-11T19:43:56Z `attempt`: Key the native section picker by list ref and revision and read its displayed choice from FormData. Chromium reproduced stale line 2 before the edit and passed the remove and polling checks afterward. [src/Todo.tsx:93] (worked)
- 2026-12-11T19:44:06Z `fix`: Section selection resets on list ref or revision changes while draft text stays. Chromium verified removal, polling and Add payloads before/after; npm check and all 12 to-do/project tests passed. [src/Todo.tsx:105]
- 2026-12-16T11:40:33Z `attempt`: Use heading titles in the shared section picker and validate them against the current file. The 0022 interface test and Chromium polling check both pass. [src/Todo.tsx] (worked)
- 2026-12-16T11:40:37Z `fix`: Sections use heading text across reloads. test/todo.test.ts covers moved, duplicate and deleted headings. Chromium verified that Add keeps the selected section after the five-second poll. [server/todo.ts]
