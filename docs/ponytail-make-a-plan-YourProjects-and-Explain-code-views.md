# Your Projects and Explain Code implementation plan

## Assignments

1. **Codex** owns [Your Projects](implement-your-projects.md) on `fel/projects-view`. This includes the project profile, TODO editing, branch task lists, the public read-only snapshot, and the shared Start dialog change.
2. **Claude Code** owns [Explain Code](implement-explain-code.md) on `fel/explain-view`. This includes the flow file format, local reader, value paths, and explainer agent.

Each brief is ready to assign on its own. Both implementers may delegate to subagents. Give each subagent separate file ownership. Each implementer reviews and tests the whole feature.

## Start and merge

- Start from local `main` at `c7cc591`. The planning checkout was on `codex/config-and-setup` at `c298f21`, which lacks the Terminal and Pages changes. Use separate worktrees and keep local changes in the original checkout intact.
- Codex puts the small Start dialog change in the first commit on `fel/projects-view`. Claude branches `fel/explain-view` from that exact commit once it is available. Claude can design and test `server/flows.ts` from `main` before that commit lands. The branches share only the launcher and can ship in either order.
- The plan, sketches, and new prototypes were local files in the planning checkout. Read them there or copy the relevant files into each worktree before starting. Include feature commits only in each branch.
- Both branches add a tab and API routes. Codex handles the combined merge check for `src/App.tsx` and `server/api.ts` after both branches are ready. Keep both tabs and route sets, then run `npm test` and `npm run check` and exercise both launch buttons. Verify the Pages build includes only Projects of the two new views.
- Leave both branches available locally for review. Follow the repository's `Agent:` and `Why:` commit trailer rules.

The Projects sketch uses H1 for the project name and H2 for its optional subtitle. Ordered task lists are numbered and reorderable. Context checkboxes attach task instructions for variables, parameters, and environment variable names. Explain Code displays example flows authored by an agent and saved as files.

Reference designs are the [Projects prototype](prototypes/d-projects.png), the [Explain prototype](prototypes/e-explain.png), and the [original sketches](../View-ideas-/).
