# #0012 Tracks overflows the whole document on phones. Chromium measured 641 px of scroll width in a 390 px viewport before the redesign.

- 2026-12-10T02:06:29Z `issue`: Tracks overflows the whole document on phones. Chromium measured 641 px of scroll width in a 390 px viewport before the redesign. [src/App.tsx:304]
- 2026-12-10T02:11:04Z `attempt`: Bound Tracks grid columns, branch labels and canvas scrolling, and replace the commit table with wrapping history rows. (partial)
- 2026-12-10T02:17:31Z `fix`: Chromium measurements after the Tracks layout change: document width equals viewport at 320, 390, 1024 and 1440 px. Commit details remain accessible by keyboard and open inline on phones.
