# #0015 Projects task list: done and selected state are visual only (aria-hidden box, line-through, bg); screen readers hear just the text

- 2026-12-10T03:02:00Z `issue`: Projects task list: done and selected state are visual only (aria-hidden box, line-through, bg); screen readers hear just the text [src/Projects.tsx:95]
- 2026-12-10T10:17:37Z `fix`: Task buttons get aria-current when selected and a sr-only "Done: " prefix when done; verified in browser (accessible text "Done: ...", aria-current="true" on the picked task) [src/Projects.tsx:95]
