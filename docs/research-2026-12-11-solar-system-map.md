# Research: a 3D "solar system" Map view

For `TODO.md` #1, "Research 3D map view - solar system". This note sets out the options and the question for the owner. Nothing is built.

## What the Map is today

`src/Map.tsx` draws one project at a time as hand-drawn SVG. The project is the hub. The tools that run here (Claude Code, Codex, local models) branch off it, their agents hang off each tool, and worktrees and remotes sit around it. Each node is a keyboard-focusable `role="button"` with an `aria-label`, and selecting one opens the details panel.

Two earlier decisions in `docs/PLAN.md` bear on this:

- Line 499: "Tracks, Roster and Map stay hand-drawn SVG." A WebGL scene would reverse that decision.
- Line 129: the whole-workspace Map waited until orders gave it something to follow. Orders are built now, so that wait is over.

## What "solar system" could mean

1. **One project as the sun.** Tools are planets, agents are their moons, and worktrees and remotes are outer bodies. This is today's Map in orbits. It adds motion but no new information.
2. **The workspace as the system.** Projects are planets, sized by activity and lit when an agent works in them. Agents are moons of the project they work in, and orders travel between planets. This is the whole-workspace Map that line 129 deferred, and it shows something no current view does.

## How it could be drawn

**A. SVG orbits, no new dependency.** Ellipses tilted by a fixed angle look 3D without being 3D. It keeps the same `role="button"` nodes, labels, themes and details panel as today's Map, and works in the Pages build. Motion has to respect `prefers-reduced-motion`. Limits: no camera you can turn, and depth is only drawn.

**B. A real 3D scene with three.js, through react-three-fiber.** You can turn and zoom the camera, and depth is real. It reverses the SVG decision and adds the project's first 3D dependency. A canvas has no focusable nodes, so the same nodes need a parallel list for keyboard and screen-reader users. Each theme's colours have to be passed into the scene, since CSS variables don't reach WebGL materials.

Not checked: library versions, React 19 support and bundle sizes for B. The docs lookup (Context7) was over its quota, so this note gives no figures from memory.

## Recommendation

Prototype meaning 2 with option A, as `docs/prototypes/d-solar.html` next to the other prototypes. It answers the open question line 129 left, it needs no dependency, and it keeps the Map's accessibility. Move to B only if the prototype shows that a camera you can turn is worth the extra cost.

## Question for the owner

Which do you mean: one project as the sun (1), or every project as a planet in one system (2)? And should it be real 3D you can turn (B), or is drawn depth enough (A)?
