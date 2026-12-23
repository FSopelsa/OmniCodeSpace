# #0031 New comment promotion test used String.isWellFormed, which the TypeScript target does not expose (TS2550).

- 2026-12-23T18:16:57Z `issue`: New comment promotion test used String.isWellFormed, which the TypeScript target does not expose (TS2550). [test/todo.test.ts:33]
- 2026-12-23T18:17:34Z `attempt`: Assert the exact shortened task including the ellipsis at the Unicode boundary. npm run check now passes with the existing TypeScript target. (worked)
- 2026-12-23T18:17:38Z `fix`: Removed the newer string API from the test. The original compiler target and project settings still pass npm run check.
