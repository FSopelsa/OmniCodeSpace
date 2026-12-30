# #0005 Solar System controls overlapped and an eight-project page split the local 25-project workspace.

- 2026-12-23T22:32:40Z `issue`: Solar System controls overlapped and an eight-project page split the local 25-project workspace. [src/SolarSystem.tsx]
- 2026-12-23T22:32:49Z `attempt`: Positioned controls separately, distributed up to 30 projects over three orbits and limited persistent labels to active or selected projects. (worked)
- 2026-12-23T22:32:59Z `fix`: Playwright screenshot at 1440x900 showed 25 projects together with separate controls. test/orbits.test.ts checks spacing for counts 1 to 30.
