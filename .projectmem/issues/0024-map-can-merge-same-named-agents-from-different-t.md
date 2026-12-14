# #0024 Map can merge same-named agents from different tools or miss a live agent that has no named session yet.

- 2026-12-13T21:32:14Z `issue`: Map can merge same-named agents from different tools or miss a live agent that has no named session yet. [src/Map.tsx:349]
- 2026-12-13T22:01:46Z `attempt`: Group rows by tool and agent name, including live runs before any named chat. Unit suite passed. Scratch browser fixture using another live server's saved run was ignored by loadRuns, as designed. [src/parts.tsx] (partial)
- 2026-12-13T22:04:03Z `attempt`: With a simulated in-memory run, Chromium found both qa nodes. Hovering the center of the Codex node hit the background between its two text lines. [src/Map.tsx:30] (partial)
- 2026-12-13T22:19:54Z `attempt`: Used the SVG node bounding box for hit testing. Chromium hovered both qa agents and verified separate tool, status, model, checkout and HEAD values with a scratch repo and simulated Codex run. [src/index.css:469] (worked)
- 2026-12-13T22:19:58Z `fix`: Group by tool and name, include active run records and use whole SVG nodes for hover. All 349 tests passed. Chromium distinguished the Claude Code chat on feature/ui from a waiting Codex run on main before its chat existed. [src/parts.tsx:19]
