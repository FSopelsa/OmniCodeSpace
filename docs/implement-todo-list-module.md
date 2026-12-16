# Implement: deepen the to-do list module (architecture review candidate 1)

The owner agreed to this design on 2026-12-16, in a grilling session. The next session implements it, Claude Code or Codex. Its job is the Red, Move, Verify and Deliver steps of `docs/architecture-review-2026-12-15.md` ("Steps, per candidate").

- Branch: `deepen-todo-list`, local only, never pushed. It starts at `29e4adb`, which is `main` (`98fde86`) plus the review hand-off.
- Read first: section 1 of `docs/architecture-review-2026-12-15.md`. It gives the problem and the evidence.
- Terms: `GLOSSARY.md`, which is new. It defines to-do list, shared list, home branch, branch list, section, General and collect.
- File:line references below are at `29e4adb`. Re-locate each one before editing, with `codegraph_explore`, or with grep if that isn't available.
- Skills to load, where your tool has them: `codebase-design`, for the terms module, interface, seam and adapter, and a test-first skill for the Red step.
- Authority: commit on `deepen-todo-list` only. Never push, and never merge to `main`. The owner reviews and merges (`AGENTS.md`).
- Leave these out of every commit: the modified `AGENTS.md`, `docs/agents/`, `.projectmem/issues/0022-*.md` and `docs/architecture-review-20261215-*.html`. They belong to other work.

## Facts checked on 2026-12-16

- `editTodo` has no caller anywhere in the repo. A POST `/todo` reaches it only when the body has neither `branch` nor `revision` (`server/api.ts:332`).
- Neither page reads the response of POST `/todo` or `/todo/share`. Each page's `act` reloads the list (`src/Todo.tsx:80`, `src/Projects.tsx:103`). Today POST `/todo` also builds the whole `project()` view: the profile plus an `ls-files` tree.
- The GET `/todo` view has an `exists` field. Nothing reads it.
- The view's `items` copies `lists[0].items`. It is read at `src/Todo.tsx:96` and `:114`, and at `test/api.test.ts:96`.
- `importSuggestions` (`server/project.ts:282`) writes `TODO.md` too, with its own `mainRevision` check. That makes three write paths: `editTodo`, `editProjectTodo` and `importSuggestions`.
- `server/runs.ts` imports `draftRevision` from `server/project.ts`. So the to-do module must not import the run store, or the imports form a cycle.
- In the static Pages build, `useJson` maps `/api/todo` to `snapshot/todo.json` and `/api/project` to `snapshot/project.json` (`src/ui.tsx:8`).
- Both pages already use one section picker: `TaskSection` and `taskSection` in `src/Todo.tsx`. `Todo.tsx` uses it for add. `Projects.tsx` uses it for add and for relocate.
- The picker is reset by `key={target.revision}` (`Todo.tsx:128`, `Projects.tsx:212`). That reset is the fix from `a3aaad1` and projectmem issue 0022. It works around section ids being line numbers.

## Agreed design

### The module

`server/todo.ts` becomes the to-do list module.
- It takes over from `server/project.ts`: `projectList`, `todoHome`, `writableTodo`, `branchHeading`, `todoLists`, `editProjectTodo`, the private `readTodo` file reader (rename it, say to `readTodoFile`, because `readTodo` becomes the interface's read), `itemKey`/`itemCounts`, `taskText` and `MAX_TODO`.
- `editTodo` and `todo()` are deleted.
- The shared list and the branch lists stay one module, with no seam between them. Each source of a list (the worktree file, `git show`) has only one adapter.
- Imports run one way: `project.ts` may import `todo.ts`, and `todo.ts` never imports `project.ts` or `runs.ts`.
- `todo.ts` needs `safe()` and `hash()` from `project.ts`. Move them where both modules can import them: `server/git.ts` works, or export them from `todo.ts`.

The interface is three functions. The names are suggestions. The behaviour is agreed.

```ts
type TodoSection = { title: string; ordered: boolean; ref?: string } // title is the section's id; '' is General
type TodoItem = { line: number; done: boolean; text: string; section: string; ordered: boolean; position?: number }
type TodoList = {
  ref: string; label: string; heading: string; writable: boolean; revision: string
  items: TodoItem[]; sections: TodoSection[]; targets?: string[]
}
type TodoView = { file: string; lists: TodoList[]; code: CodeTodo[]; share: ShareState | null }

readTodo(repo, options?: { hide?: string[]; snapshot?: boolean }): Promise<TodoView>
changeTodo(repo, change): Promise<void> // always checked against change.revision
shareTodo(repo): Promise<void>
```

- The types replace `ProjectItem`, `ProjectSection` and `ProjectList`. Rename the old `Item` type from `parseItems` so the names don't clash.
- `lists[0]` is the shared list, and the rest are branch lists.

### Conflict rule: one revision check

- Every change carries the shared list's whole-file revision. A stale revision gets 409 "TODO.md changed. Reload the list."
- The same revision means the same bytes. So the per-line `expect` field goes, and items stay addressed by `line` within that revision.
- `collect` keeps its second check: `sourceRevision`, the revision of the branch list it copies from.
- The `branch` field leaves the POST body, because only the shared list is writable. The "Branch lists are read-only" path goes with it.
- If the home branch isn't checked out, a change gets 409 "Check out <home> to edit the shared list." That is today's `writableTodo` rule.
- Validation stays as it is: one-line text, 300 characters, single-line headings, the `MAX_TODO` size cap.

The change body for POST `/todo` and `changeTodo`. Every op also carries `repo` and `revision`.

| op | fields |
|---|---|
| `add` | `text` (a string; `importSuggestions` passes a string array, added all at once), then `section` or `newSection`, and optionally `ordered` |
| `toggle`, `remove` | `line` |
| `edit` | `line`, `text` |
| `move` | `line`, `to` (a line in the same section) |
| `relocate` | `line`, then `section` or `newSection` |
| `order` | `section`, `ordered` |
| `collect` | `source` (a ref), `sourceRevision` |

### Section ids: the heading text

- A section's id is its heading text without `## `. General's id is `''`.
- The id survives every reload that keeps the heading. A line number does not, and that was the 0022 bug.
- `section` must name a heading that still exists, or the change gets 409 "That section changed. Reload the list."
- `newSection` finds the heading or creates it.
- With both fields, a stale id never silently brings back a deleted or renamed heading.
- Duplicate headings: writes go to the first match, which is today's rule for a named section. The view lists that title once.

### Home rule everywhere

- The home branch is main, else master, else the branch of the first worktree. That is `todoHome` as it is today.
- `readTodo`, `changeTodo` and `shareTodo` use it.
- `draftSuggestions` and `importSuggestions` use it too, in place of hard-coded `main` (`project.ts:258`, `:290`).
- `importSuggestions` writes through `changeTodo`: `{ op: 'add', newSection: 'Suggested', text: [...], revision }`. Its `mainRevision` check becomes that one revision check.
- `draftSuggestions` takes the shared list from `readTodo(repo).lists[0]`. Its items give the known-task filter. `writable ? revision : null` gives `mainRevision`. `label` gives the home branch's name, so `DraftTasks` can show it. If polling `/project/drafts` gets slow, measure it before adding a lighter read.
- In `DraftTasks`, "Check out main", "Add selected to main" and "Added … on main" name the home branch (`Projects.tsx:59`, `:75`, `:76`). So does the 409 from `importSuggestions`.

### Hiding draft branches

- `readTodo` takes `hide`: the names of branches that hold profile-draft runs.
- `api.ts` computes them in one line: `await loadRuns([repo])`, then `listRuns().filter((r) => r.repo === repo && r.draftProfile).map((r) => r.branch)`.
- The module drops the branch list of each hidden `refs/heads/<name>` and leaves hidden names out of `targets`.
- Candidate 5 later moves that one line into a profile-draft module.

### One read view

- GET `/todo` returns `readTodo(repo, { hide })`.
- POST `/todo` calls `changeTodo`, then returns `readTodo(repo, { hide })`.
- POST `/todo/share` calls `shareTodo`, then returns `readTodo(repo, { hide })`.
- GET `/project` returns `project()`, which no longer carries `lists`. The Projects page fetches `/api/todo` for its lists, and both fetches share one `version` counter. The `visible` helper in `api.ts:228` goes.
- The view drops `exists` and `items`. `Todo.tsx` reads `lists[0].items` instead.
- `snapshot.ts` saves `readTodo(repo, { snapshot: true })` as `todo.json`. `project.json` has no `lists` any more.
- Snapshot mode reads one read-only list from `HEAD:TODO.md`. It has no branch lists, no `targets` and `share: null`, and `code` is `codeTodos(repo)`. The list's `label` is the current branch, or `HEAD` when HEAD is detached. Today that label is "General", which now names only the tasks above the first heading.

### Fields that take the `Branch: ` rule out of the client

- `TodoList.heading`: the section a collect from this list would use, such as `Branch: feature` or `Remote: origin/x`. It is `''` for the shared list. Use it at `Todo.tsx:137`, which today builds `Branch: ${label}` and says "Branch" even for remote branches.
- `TodoList.targets`, on the shared list only: the headings `Branch: <name>` for linked worktrees whose branch has no section yet. This replaces `branches` and the filter at `Todo.tsx:12`. The picker's Worktrees group sends one as `newSection`, and may show the heading text as it is.
- `TodoSection.ref`, on a shared-list section with a `Branch:` or `Remote:` heading: its git ref (`refs/heads/<name>` or `refs/remotes/<name>`). Use it at `Projects.tsx:126-127` in place of the regex.

### Client

- `TaskSection`'s option values become section titles: `''` for General, plus the `targets` and "New section…".
- `taskSection(form)` returns `{ section }` or `{ newSection }`.
- Remove the `key={target.revision}` resets (`Todo.tsx:128`, `Projects.tsx:212`). Keep `key={item.line}` on the relocate picker (`Projects.tsx:266`), because it follows the selected task.
- No request body sends `branch` or `expect` any more (`Todo.tsx:99`, `:102`, `:106`; `Projects.tsx:137`, `:253`, `:254`, `:258`, `:259`, `:264`).
- `item.section` and `entry.line` comparisons become comparisons of section titles (`Todo.tsx:142-144`; `Projects.tsx:125`, `:220-237`).

## Tests: replace, don't layer

The tests use `node:test`, with temporary git repos and worktrees built the way `test/project.test.ts` builds them.

- **Keep:** the pure `applyChange` tests (`test/todo.test.ts:9-55`), updated to section titles and with no `expect`, as tests of an internal seam. They check exact file edits (CRLF, numbering, notes kept) without a git repo. Also keep the `codeTodos` test (`:60`) as it is.
- **Move onto the interface:** sharing (`todo.test.ts:76`) and the returning agent's catch-up (`:103`). Both use `editTodo` today only to set up data.
- **Move onto the interface:** the list tests in `test/project.test.ts:42-103`: stale revision, branch-list occurrences, collect, stale branch copies, and the first task creating `TODO.md`. Profile and `draftProfile` tests stay in `project.test.ts`. The exception is the assertion `view.lists[0].items[0].ordered` (`project.test.ts:22`): it moves to the to-do tests, because `project()` no longer carries `lists`.
- **Update:** `test/api.test.ts:92-96`. Drop the `branch: 'refs/heads/elsewhere'` case, and read `lists[0].items` instead of `items`.
- **Update:** the draft import test (`api.test.ts:99`), only as far as the home rule and the new write path require.
- **Add, through `readTodo`, `changeTodo` and `shareTodo`:** add, toggle, edit, move, relocate, order, collect and share.
- **Add:** an add with a deleted `section` gets 409, and a `newSection` creates the heading.
- **Add:** a `master`-only repo, where the shared list and the import both use `master`.
- **Add:** `hide` removes a branch list and its entry in `targets`.
- **Add:** snapshot mode.
- **Add the 0022 case.** Read the list. Take a section title from that read. Move that heading in the file. Read again. Add with the new revision and the old title. The task must land under the moved heading.
- **Delete:** `editTodo` and its tests, and the assertion that `todoLists` equals `project().lists` (`project.test.ts:60`).

## Steps

1. **Red.** Write the tests above at the new interface, and see them fail.
2. **Move.** Build the module, then move every caller onto it:
   - `server/api.ts`: GET `/project` and `/todo` (223-239), POST `/todo` (330-333), `/todo/share` (334-335), and the imports (22, 24).
   - `server/project.ts`: `project()` (179, 185), `draftSuggestions`, `importSuggestions`.
   - `server/snapshot.ts:23`.
   - `src/Todo.tsx` and `src/Projects.tsx`: see Client above.
   - Delete the shallow pieces and their tests. Don't keep both old and new paths.
3. **Verify.** `npm run check` and `npm test` must pass.
   - Then check in the browser with `npm run dev`, on the To-do and Projects tabs.
   - On the To-do tab: add a task to a section. Then pick a section, move its heading in `TODO.md` in an editor, wait for the 5-second reload, and click Add. That is the 0022 case.
   - On the To-do tab: collect from a worktree, then share.
   - On the Projects tab: relocate a task, start a task from a `Branch:` section and check "Start from", then import a profile-draft suggestion.
   - Run `npm run snapshot`, and check `public/snapshot/todo.json` has the new shape.
   - Each grep below must find hits only in `server/todo.ts`, or none at all:
     - `editTodo`, `editProjectTodo` and `todo(` as an export.
     - `todoLists`, `todoHome`, `writableTodo`, `projectList` and `branchHeading` outside `server/todo.ts`.
     - `'main'` in the draft functions of `server/project.ts`.
     - `Branch: ` and `(Branch|Remote)` in `src/`.
     - `expect:` and `branch: l.ref` / `branch: list.ref` in `src/`.
     - `visible(` in `server/api.ts`.
     - `key={target.revision}` in `src/`.
4. **Deliver,** per `AGENTS.md`.
   - Commit on `deepen-todo-list`, and don't push. Commit messages end with the `Agent:` and `Why:` trailers.
   - Tick the `TODO.md` line for this work.
   - With projectmem, if available, `record_fix` issue 0022: section ids are heading text now, and a test covers the bug. If the design changes on the way, log an `add_decision` that supersedes the 2026-12-16 decision it replaces.

## Not in this candidate

These have `TODO.md` lines. Leave them unless they become trivial.

- The Projects page drops the selected task after any edit to `TODO.md`, even an unrelated one, because `Projects.tsx:122` matches on the revision. It could match on section and text instead.
- `Suggested` is matched without regard to case in three places: `addToSection` (`todo.ts:40`), `draftSuggestions` (`project.ts:266`) and `Projects.tsx:220`. That belongs to candidate 5, profile draft.
