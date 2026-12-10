# #0013 Native dialog max-height clips the launcher footer when the new bounded form is taller than Chromium's default top-layer dialog limit.

- 2026-12-10T02:18:51Z `issue`: Native dialog max-height clips the launcher footer when the new bounded form is taller than Chromium's default top-layer dialog limit. [src/Runs.tsx:83]
- 2026-12-10T02:19:14Z `attempt`: Override the browser's dialog size limits and keep the form bounded by the dynamic viewport, with only its field region scrolling. (partial)
- 2026-12-10T02:20:09Z `fix`: Chromium checks confirm the launcher actions stay inside the visible dialog, and Escape closes the dialog at desktop and phone widths.
