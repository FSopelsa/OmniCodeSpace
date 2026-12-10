# #0019 terminal attach test flakes under full-suite load: ConPTY repaint leaves an explicit trailing space ('line 9 ')

- 2026-12-10T21:31:23Z `issue`: terminal attach test flakes under full-suite load: ConPTY repaint leaves an explicit trailing space ('line 9 ') [test/terminal.test.ts:109]
- 2026-12-10T21:36:20Z `fix`: Attach test trims trailing spaces before comparing lines; full npm test 324/324 pass, exit 0, 102 s [test/terminal.test.ts:124]
