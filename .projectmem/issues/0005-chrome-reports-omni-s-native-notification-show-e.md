# #0005 Chrome reports Omni's native Notification show event, but the Windows toast was not found for a live click in the desktop accessibility checks.

- 2026-12-03T16:55:03Z `issue`: Chrome reports Omni's native Notification show event, but the Windows toast was not found for a live click in the desktop accessibility checks. [src/Notify.tsx]
- 2026-12-03T16:56:16Z `attempt`: With an isolated regular Chrome profile and granted permission, a simulated completed run produced a real Notification show event. A simulated click opened the exact run in Roster. Windows notification banner and Notification Center click remain unverified. (partial)
