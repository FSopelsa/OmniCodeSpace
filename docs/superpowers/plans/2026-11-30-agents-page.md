# Agents Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an Agents tab where you can create, edit, install and start Claude Code and Codex agents. It also has a Reports section with review cards, Fix these findings, and Commit and push.

**Architecture:**
- **Agent files:** they stay the tools' own files. New writers in `server/agentfile.ts` change only the known keys, then check the result by reading it back.
- **Listing and saving:** `server/agents.ts` lists agents by scope and saves them. The server works out every path itself.
- **Runs:** a run takes an agent in place of a template. Claude Code gets `--agents <file> --agent <name>`. Codex gets the instructions put in front of the task.
- **Reports:** these build the 16 Nov review cards design, inside the Agents tab.

**Tech Stack:** Node 24 running `.ts` directly, `node:test`, React 19, Tailwind, git. No new dependencies.

**Spec:**
- `docs/superpowers/specs/2026-11-30-agents-page-design.md`, which is the authority.
- `docs/superpowers/specs/2026-11-16-review-cards-design.md`, for the Reports details it points to.

**Worktree:** `C:\Users\Felix\IdeaProjects\OmniCodeSpace.worktrees\AgentsPage`, on branch `fel/feature/AgentsPage`, cut from `main`. `main` has no event-log code, so there is no `src/lamp.ts`, and `sessionLamp` lives in `src/ui.tsx`.

## Global Constraints

- No new dependencies.
- Every write route needs the page's token. Paths never come from the page.
- **Agent names** match `^[a-z0-9][a-z0-9_-]{0,63}$`.
- **Effort** is one of `low`, `medium`, `high`, `xhigh` or `max`, or empty. `ultra` is refused.
- **Model** names pass the check `startRun` already uses: `/^[\w.:/-]*$/`, with no leading `-`.
- **Saving a file:**
  - A file that couldn't be read is never written.
  - A write that doesn't read back exactly as saved is refused, with: "This file uses a form Omni can't safely edit, so it was left alone." plus the path.
  - Writes go to a temporary file in the same folder, which is then renamed over the old file. A file keeps its own line endings and BOM.
- **Copy:**
  - Plugin agent warning: "This agent belongs to the plugin <plugin>. Updating the plugin replaces your changes. Clone it to keep them."
  - Clone warning, shown when the instructions mention `CLAUDE_PLUGIN_ROOT`: "These instructions point at files inside the plugin, which a clone can't reach."
  - Project reminder: "Project agents stay uncommitted. Commit .claude/agents and .codex/agents to share them."
- **Commits:**
  - Code stays uncommitted for Felix to review in IntelliJ. Commit only the docs, with the trailers `Agent: Claude Code` and `Why: …`, plus `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - So the "commit" steps below are checkpoints: run the whole suite, then add a line to the ledger.
- **Checks:** `npm test` and `npm run check` must be green at the end of every task.

## Review Focus

1. **A user agent file someone else wrote,** with list-style `tools`, a `>` block description, comments, and keys like `hooks:` with nested lines. Saving must keep every untouched line byte for byte, nested lines included. Task 1 tests this.
2. **The same name in two scopes,** for example `reviewer` as a built-in and as an installed user agent. These must stay two rows, with separate saves and separate runs. Tasks 2 and 4 test this.
3. **An uncommitted project agent started from the app.** The run's worktree doesn't have the file, so the definition must come from the `--agents` file. Task 4 tests this.
4. **The file changes on disk between load and save,** for example an edit in IntelliJ. The save must refuse because of the stamp, and must not overwrite. Task 2 tests this.
5. **Commit and push on a branch with no remote, or a rejected push.** The commit must stay, with a clear next step, and work is never lost. Task 7 tests this.

---

### Task 1: Agent file writers

**Files:**
- Create: `server/agentfile.ts`
- Modify: `server/setup.ts:30` (`unquote`), `server/setup.ts:57-64` (`tomlValue`), and `AgentDef` with the `claudeAgents` and `codexAgents` readers.
- Test: `test/agentfile.test.ts`

**Interfaces:**
- Produces:
  - `type ClaudeFields = { name: string; description: string; model: string; effort: string; tools: string[] }`
  - `type CodexFields = { name: string; description: string; model: string; effort: string; instructions: string }`
  - `writeClaude(text: string, fields: ClaudeFields, body: string): string`. Pass `''` for a new file.
  - `writeCodex(text: string, fields: CodexFields): string`. Pass `''` for a new file.
  - `readClaude(text: string): (ClaudeFields & { body: string }) | null` and `readCodex(text: string): CodexFields | null`. Each returns null when the text can't be read.

  Both writers throw `Error(UNSAFE)` when the result doesn't read back to the same fields, where `UNSAFE = "This file uses a form Omni can't safely edit, so it was left alone."`
- Produces: `AgentDef.effort: string`. Claude reads it from `effort`, and Codex from `model_reasoning_effort`.

- [ ] **Step 1: Write the failing tests in `test/agentfile.test.ts`.**
  - `'a new Claude file reads back exactly'`:
    - Write it with the description `Reviews code: "quotes", #hash, - dash, ünïcode`, the model `claude-sonnet-5-5`, the effort `high`, the tools `['Read', 'Grep']`, and a body holding `---`, `'''` and `"""` lines.
    - `readClaude` returns the same fields and body.
  - `'saving keeps every line the form does not show'`. Start from this file text:
    - a CRLF line ending and a BOM;
    - a `# comment`;
    - `color: blue`;
    - `hooks:` with two nested lines;
    - `tools:` as a YAML list;
    - `description: >` with two block lines.

    Then change only `model`. Every line except `model` stays byte for byte, CRLF and BOM included, and `tools` is still the list. Changing `tools` turns it into one comma line, and removes the list lines.
  - `'an emptied field removes its key'`: setting `effort` to `''` removes the `effort:` line.
  - `'a new Codex file reads back exactly'`:
    - The instructions hold `'''`, so the file uses a `"""` string.
    - Other instructions with no `'''` use `'''`.
    - Single-line values with `"` and `\` survive.
  - `'Codex saving changes only the part before the first table'`:
    - A file with `[mcp_servers.x]` and `features.shell_tool = false` keeps both.
    - A new key goes before the first `[`.
  - `'text the readers cannot parse is refused'`:
    - A Claude file whose frontmatter doesn't close makes `readClaude` return null.
    - A Codex `developer_instructions = """` that never closes makes `readCodex` return null.
  - `'agent definitions carry their effort'`: `claudeAgents` and `codexAgents` from `setup.ts`, pointed at temp folders, return `effort`.

- [ ] **Step 2: Run `node --test test/agentfile.test.ts`.** Expected: it fails, with "Cannot find module '../server/agentfile.ts'".

- [ ] **Step 3: Implement.**
  - **The Claude writer** works line by line inside the frontmatter. A known key's block is its `key:` line plus any following lines that are indented or start with `  - `. Replace that block, remove it, or add a new line before the closing `---`.
  - A value matching `/^[\w .,()\/@+-]+$/` that doesn't start with `-` is written as it is. Anything else is written with `JSON.stringify`.
  - Keep the line ending found in the file, or `\n` for a new file. Keep a leading BOM.
  - **The Codex writer** works the same way, on the lines before the first `^\s*\[` line. A known key's block runs to the line that closes its `'''` or `"""`.
  - **Fix the readers:** `unquote` should `JSON.parse` a double-quoted value. The TOML `"""` strings should unescape `\\`, `\"` and `\n`.

- [ ] **Step 4: Run `node --test test/agentfile.test.ts test/setup.test.ts`.** Expected: all pass.

- [ ] **Step 5: Checkpoint.** Run `npm test` and `npm run check`, and expect both green. Add a ledger line.

---

### Task 2: Listing and saving agents

**Files:**
- Create: `server/agents.ts`, and the `agents/` folder.
- Move: `templates/*.md` to `agents/<name>.md`, with the new keys.
- Delete: `server/templates.ts`, `test/templates.test.ts` and `templates/`.
- Test: `test/agents.test.ts`

**Interfaces:**
- Consumes: Task 1's writers and readers.
- Produces:
  - `type Scope = 'built-in' | 'user' | 'project' | 'plugin'`
  - `type Version = { tool: Tool; file: string; stamp: string; readable: boolean; description: string; model: string; effort: string; tools: string[]; instructions: string }`
  - `type Agent = { name: string; scope: Scope; repo?: string; plugin?: string; tool?: Tool; claude?: Version; codex?: Version }`. `tool` is a built-in's default tool.
  - `type Where = { scope: Scope; repo?: string; plugin?: string; name: string }`
  - `listAgents(repos: string[], home?: string, builtIn?: string): Promise<Agent[]>`
  - `findAgent(where: Where, home?, builtIn?): Promise<Agent>`. It throws "No agent with that name there." when there is none.
  - `saveAgent(where: Where, tool: Tool, fields: { description: string; model: string; effort: string; tools: string[]; instructions: string }, opts: { create?: boolean; stamp?: string }, home?): Promise<Agent>`
  - `deleteAgent(where: Where, tool: Tool, stamp: string, home?): Promise<void>`
  - `installAgent(name: string, to: { scope: 'user' | 'project'; repo?: string }, tools: Tool[], home?, builtIn?): Promise<Agent>`
  - `NAME` (the regex), `EFFORTS` and `withInstructions(instructions: string, task: string): string`, which replaces `withTemplate` with the same text shape.
- **Built-in file keys:** `name`, `description`, `tool`, `claude-model`, `codex-model`, `claude-effort` and `codex-effort`, plus the body. The old `model` goes to the key for the old `tool`.

- [ ] **Step 1: Write the failing tests in `test/agents.test.ts`.** Use a temp `home`, a temp repo, a temp plugin folder registered the way `setup.ts` finds plugins, and the real `agents/` folder.
  - `'lists every scope, and the same name twice stays two rows'`:
    - The built-ins are `reviewer`, `bug-fixer`, `implementer`, `test-writer` and `docs-writer`, each with both versions.
    - A user `reviewer.md` gives a second `reviewer` row with `scope: 'user'`.
    - A project `.codex/agents/x.toml` and a plugin agent `p:helper` each appear.
  - `'an unreadable file lists read-only with its path'`: such a version has `readable: false` and its `file` set.
  - `'save writes only to the scope folder the server works out'`:
    - `saveAgent({ scope: 'user', name: 'tutor' }, 'Claude Code', …, { create: true })` writes `home/.claude/agents/tutor.md`.
    - The names `'../x'`, `'a:b'` and `'-a'` throw "That isn't an agent name".
  - `'create refuses an existing file, and a save refuses a missing one'`.
  - `'a save or delete refuses when the file changed since it was listed'`:
    - Change the file after listing, then save with the old stamp. It throws `/changed on disk/`, and the file still holds the other edit.
  - `'required fields are enforced'`: a Codex save without instructions throws `/instructions/`, and a save without a description throws `/description/`.
  - `'install writes both tools and refuses a taken name'`:
    - `installAgent('reviewer', { scope: 'user' }, ['Claude Code', 'Codex'])` writes `reviewer.md`, holding no Omni-only keys, and `reviewer.toml`.
    - A second install throws `/already/`.
  - `'a plugin agent can be saved'`: the save changes the plugin's file.
  - `'a bad effort or model is refused'`: `'ultra'` throws, and so does `'--x'`.

- [ ] **Step 2: Run `node --test test/agents.test.ts`.** Expected: it fails, with "Cannot find module".

- [ ] **Step 3: Implement `server/agents.ts`.**
  - **Reuse:** the plugin discovery and the readers from `setup.ts`. Export what's needed rather than copying it.
  - **The stamp** is `${mtimeMs}:${size}`.
  - **Writing:** write to `<file>.<random>.tmp`, then rename it over the file.
  - **Errors:** "That isn't an agent name." for a bad name, and "<file> changed on disk since you opened it. Reload to see the change." for a stale save.

- [ ] **Step 4: Move the 5 templates into `agents/`.** Name them `reviewer`, `bug-fixer`, `implementer`, `test-writer` and `docs-writer`, and keep their bodies word for word. The Reviewer's instructions should now ask for numbered finding headings, such as `## 1. Title`, as the review cards design says.
  - **Remove the old code:** delete `server/templates.ts` and `test/templates.test.ts`. Then remove their imports, and fix the callers that `npm run check` reports. `api.ts` and `runs.ts` get finished in Tasks 3 and 4, but they must compile at the end of this task.

- [ ] **Step 5: Run `node --test test/agents.test.ts`, then `npm test` and `npm run check`.** Expected: all green.

---

### Task 3: API routes

**Files:**
- Modify: `server/api.ts` (`route`, `write`, and the imports)
- Test: `test/api.test.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `GET /api/agents` returns `Agent[]`, for `findRepos(roots())`.
  - `GET /api/models` returns `{ 'Claude Code': string[]; Codex: string[] }`:
    - Claude Code: `sonnet`, `opus`, `haiku` and `fable`, plus the models seen in `allSessions()`.
    - Codex: the `slug`s in `~/.codex/models_cache.json`, plus the models seen. Each list is unique and sorted.
  - `POST /api/agents/save { scope, repo?, plugin?, name, tool, fields, create?, stamp? }`
  - `POST /api/agents/delete { scope, repo?, plugin?, name, tool, stamp }`
  - `POST /api/agents/install { name, scope, repo?, tools }`
  - `repo` goes through `knownRepo`. `GET /api/templates` goes away.

- [ ] **Step 1: Write the failing tests in `test/api.test.ts`.** Follow the file's existing pattern.
  - `'agent writes need the page token'`: each of the 3 routes without the token gives 403.
  - `'an agent save in an unknown folder is refused'`: `repo: 'C:/elsewhere'` gives 404, with "That folder is not a repo in this workspace."
  - `'templates are gone'`: `GET /api/templates` gives 404.

- [ ] **Step 2: Run `node --test test/api.test.ts`.** Expected: the new tests fail.

- [ ] **Step 3: Implement the routes in `server/api.ts`.**

- [ ] **Step 4: Run `npm test` and `npm run check`.** Expected: green.

---

### Task 4: Starting runs with an agent

**Files:**
- Modify:
  - `server/runs.ts`: `Run` (lines 12-32), `StartOptions` (201-218), `startRun` (220-), and `command` (72-84).
  - `server/api.ts`: the `/runs` case.
  - `src/Runs.tsx`: `StartDialog` and `RunPanel`, where line 205 shows "as <template>".
- Test: `test/runs.test.ts`, which replaces the template test at line 189.

**Interfaces:**
- Consumes: `findAgent`, `withInstructions` and `Where` from Task 2.
- Produces:
  - `StartOptions.agent?: Where`, in place of `template`.
  - `Run.agent?: string`, recorded as `<scope>/<name>`, or `plugin/<plugin>:<name>`. An old record's `template` still shows.
  - `command(tool, model, readOnly?, extra?: { agentFile?: string; agentName?: string; effort?: string }): [string, string[]]`
  - The `/runs` body takes `agent?: { scope, repo?, plugin?, name }`. The server reads the agent again itself.

- [ ] **Step 1: Write the failing tests in `test/runs.test.ts`.**
  - `'a Claude run uses the agent through --agents and --agent'`:
    - Start with a user agent, `OMNI_CLAUDE` faked as in the existing tests, and a `cmd` capture.
    - The args contain `--agents`, followed by a path under `.git/omni/runs/` ending `-agent.json`, then `--agent` and the name.
    - The JSON file holds `{ "<name>": { description, prompt, tools, model, effort } }`.
    - The stdin is the task alone.
  - `'an uncommitted project agent still runs'`:
    - The agent file is written in the repo but not committed.
    - The run's worktree lacks the file, but the `--agents` JSON carries the definition.
  - `'a plugin agent runs by its plugin name, without a file'`: the args contain `--agent p:helper`, and no `--agents`.
  - `'a Codex run gets the instructions ahead of the task, with model and effort'`:
    - stdin starts with the instructions and contains `## Your task`.
    - The args contain `-m gpt-x` and `-c model_reasoning_effort=high`.
  - `'a model picked in the dialog wins over the agent model'`: `--model` is the dialog's model.
  - `'the 20,000 limit counts the task alone for Claude, and task plus instructions for Codex'`.
  - `'left-out keys are named in the first line'`: a Claude agent with `permissionMode:` and `hooks:` gives a first `note` line naming both.

- [ ] **Step 2: Run `node --test test/runs.test.ts`.** Expected: the new tests fail.

- [ ] **Step 3: Implement.**
  - **Keys passed to `--agents`:** `description`, `prompt`, `tools`, `disallowedTools`, `model`, `effort`, `maxTurns` and `skills`. Before relying on each one, check that `claude --help` or a `claude -p --agents` dry run accepts it. Leave out any that are refused, and add a ledger ruling.
  - **The file:** `--agents` takes a path only together with `--print`, which `-p` is.
  - **Shared code:** the read-only path, used for Check in Task 6, shares `command`.

- [ ] **Step 4: Update `StartDialog`.**
  - "Template" becomes "Agent". It fetches `/api/agents` and shows built-in, user, plugin and the chosen repo's project agents. Each option is labelled with its scope, plus "(Claude Code, Codex)" for the tools it has.
  - Picking an agent sets the tool: the built-in's `tool`, or the only version, or Claude Code. It also fills the model from that version.
  - "Fix findings" pre-selects the built-in `bug-fixer`.
  - Remove the "A project adds its own in .omni/templates" text.

- [ ] **Step 5: Run `npm test` and `npm run check`.** Expected: green.

---

### Task 5: The Agents page

**Files:**
- Create: `src/Agents.tsx`
- Modify: `src/App.tsx` (`VIEWS` at line 355, and the view switch in `App`)

**Interfaces:**
- Consumes: the Task 3 routes, `StartDialog` from Task 4, and `Lamp`, `button`, `primary`, `post`, `useJson` and `sessionLamp` from `src/ui.tsx`.
- Produces: `export function AgentsView({ repos, onStart }: { repos: { name: string; path: string }[]; onStart: (agent: Where) => void })`, and `VIEWS.agents = 'Agents'`.

- [ ] **Step 1: Build the list.**
  - The groups are "Built in", "Yours (user)", one per project by repo name, and "Plugins". Add a "Project" filter, defaulting to "All projects".
  - Each row shows the name, a one-line description, and badges for "Claude Code" and "Codex". It also has a lamp, the busiest of `sessionLamp` over `/api/roster` sessions whose `agent` equals the name.
- [ ] **Step 2: Build the detail view.**
  - Show one form per version, with the fields Description, Model (an `<input list>` over `/api/models` for that tool), Effort (a select, where the empty option reads "Tool's default"), Tools (Claude only, a comma text, where empty means every tool) and Instructions.
  - **Buttons:** Save, Delete (with `confirm`, adding "This can't be undone." for user level), and Start a run.
  - **Built-ins:** Install, with a scope select and checkboxes for the tools. Built-ins have no Save or Delete.
  - "Add a Codex version" or "Add a Claude Code version" starts the new version from this one's description and instructions.
  - **Copy to show:** the plugin warning above the form, and the project reminder after a project save. Both are the exact text from the Global Constraints.
  - Refusals show in `role="alert"`. A stale refusal also offers "Reload".
  - Unsaved edits ask before you switch agent.
- [ ] **Step 3: Build New agent.**
  - It asks for a name, where to save (user, or a project from `repos`), and which tools.
  - "Start from" offers Blank, the 5 built-ins, and every plugin agent, grouped as "Built in" and "Plugins". A pre-made choice fills the description, instructions, tool and model.
  - A plugin agent's detail view has **Clone**, which opens New agent started from it, with the name pre-filled without the `<plugin>:` prefix. Show the clone warning when the instructions mention `CLAUDE_PLUGIN_ROOT`.
  - Create calls save with `create: true`, once for each tool chosen.
- [ ] **Step 4: Check it in the browser.**
  - Run `npm run dev -- --port 5199 --strictPort` and open the Agents tab with Playwright.
  - Create a user agent from Reviewer, edit its model, add a Codex version, start a run with it, and then delete it.
  - Clone a plugin agent to user level. Its file lands in `~/.claude/agents/` under the plain name, and the plugin's file is unchanged.
  - Expected: each step shows in `~/.claude/agents` and `~/.codex/agents`, and there are no errors in the browser console.
  - Then remove the test agent's files.
- [ ] **Step 5: Run `npm test` and `npm run check`.** Expected: green.

---

### Task 6: Review cards on the server

**Files:**
- Create: `server/cards.ts`
- Modify: `server/runs.ts` (the `Run` fields `after?`, `seen?`, `outcome?` and `refused?`; the end-of-run hook; and the Check run), and `server/api.ts`
- Test: `test/cards.test.ts`

**Interfaces:**
- Consumes: `Run` and `startRun` with `agent`, and the read-only `command` path.
- Produces:
  - `parseOutcome(text: string): { n: number; state: 'fixed' | 'not fixed'; sha?: string; why?: string }[]`
  - `countFindings(reviewMd: string): number | null`
  - `type Card = { key: string; title: string; project: string; branch: string; state: 'needs you' | 'working' | 'done'; reason: string; isNew: boolean; fixed: number; total: number | null; maybe: { n: number; sha: string }[]; runs: { id: string; kind: 'review' | 'fix' | 'check' | 'run'; agent: string; ended: string; note: string }[]; dirty: boolean; unpushed: number }`
  - `cards(runs: Run[]): Promise<Card[]>`
  - The routes `GET /api/runs/cards`, `POST /api/runs/seen { id }`, and `POST /api/runs/check { id }`. The last one starts Check with `after` set to the review run.

- [ ] **Step 1: Write the failing tests in `test/cards.test.ts`.**
  - `'the fix report is read finding by finding, and later reports win'`:
    - The input lines are `#2 fixed in ce3f319`, `- #3 not fixed: needs a design decision` and `**#2** not fixed: x`, in that order.
    - The result is `[{n:2,state:'not fixed',why:'x'},{n:3,state:'not fixed',why:'needs a design decision'}]`.
  - `'findings are counted by numbered headings'`: `## 1. A` and `2. **B**` give 2. Text with no numbered headings gives null.
  - `'card states follow the design order'`:
    - Any of these makes the card `needs you`: a failed last run, refused commands, a not-fixed finding, or a fix that isn't merged.
    - A running run makes it `working`.
    - All findings fixed and on main makes it `done`.
    - An ended run that hasn't been opened makes it `isNew`.
  - `'the cherry check sees copies of fixes on main'`: on a scratch repo, cherry-picking the fix commit onto `main` makes the card not report "not merged".
  - `'maybe fixed names a later commit touching the finding files'`.
  - `'dirty and unpushed are counted for Commit and push'`.

- [ ] **Step 2: Run `node --test test/cards.test.ts`.** Expected: it fails, with "Cannot find module".

- [ ] **Step 3: Implement `server/cards.ts`, and the run changes the design lists.**
  - The "Fix these findings" task text gains the outcome paragraph quoted in the review cards design, word for word.

- [ ] **Step 4: Run `npm test` and `npm run check`.** Expected: green.

---

### Task 7: Reports view, and Commit and push

**Files:**
- Create: `src/Reports.tsx`
- Modify: `server/runs.ts` (add `commitAndPush`), `server/api.ts`, `src/Agents.tsx` (the Reports section), and `src/App.tsx` (the badge on the Agents tab)
- Test: `test/runs.test.ts`

**Interfaces:**
- Consumes: `Card` and the routes from Task 6.
- Produces:
  - `commitAndPush(id: unknown): Promise<{ committed: boolean; pushed: boolean; note: string }>`
  - The route `POST /api/runs/push { id }`.

- [ ] **Step 1: Write the failing tests in `test/runs.test.ts`.** Use a scratch repo with a bare remote, as the orders tests do.
  - `'commit and push commits the worktree and pushes the branch'`:
    - The commit message's first line is the task line.
    - The trailers include `Agent: Codex as bug-fixer, committed from OmniCodeSpace`.
    - The remote has the branch afterwards.
  - `'with no remote, the commit stays and the note says how to push'`: `pushed` is false, and the note contains `git push -u origin`.
  - `'a rejected push keeps the commit and says to pull first'`.
  - `'a running run cannot be committed'`: it throws "A run is still working in this folder. Stop it first."

- [ ] **Step 2: Run `node --test test/runs.test.ts`.** Expected: the new tests fail.

- [ ] **Step 3: Implement `commitAndPush`.**
  - Run git with `NO_HOOKS`, `add -A` and `commit`. Skip the commit when nothing changed. Then `push -u origin <branch>`.
  - Word a rejected push the way `shareTodo` does.

- [ ] **Step 4: Build `Reports.tsx` as the mockup shows.**
  - The groups are Needs you, Working, and Done (folded).
  - Each card shows its title, project and branch, `fixed/total`, the reason, and the run list.
  - **Buttons:**
    - Fix these findings. It opens `StartDialog` with `after` set and `bug-fixer` chosen.
    - Check, on maybe-fixed findings.
    - Commit and push, when the card is `dirty` or has `unpushed`.
    - Open review.md.
  - Opening a run posts `/api/runs/seen`.
  - The Agents tab label shows the count of New plus Needs you cards, polled every 30 s.

- [ ] **Step 5: Check it in the browser.**
  - Use a scratch run: a Codex review, then a bug-fixer run on a temp repo with a bare remote. Alternatively, write seeded run records into the scratch repo's `.git/omni/runs/`.
  - Expected:
    - The card shows `n/m fixed`.
    - Fix these findings starts with `bug-fixer`.
    - Commit and push updates the remote.
- [ ] **Step 6: Run `npm test` and `npm run check`.** Expected: green.

---

### Task 8: Docs and the real checks

**Files:**
- Modify: `README.md`, `docs/PLAN.md`, `TODO.md`, and the spec if the checks change anything.

- [ ] **Step 1: Run the design's "Done when" checks on this PC.** Use real `claude -p` and `codex exec` runs, with Haiku where a model choice is free.
  - A user Claude agent made in the app answers in `claude -p --agent <name> "say hi"`.
  - An edit made in the app shows in the next chat.
  - A Codex agent made in the app runs when a `codex exec` prompt names it. If Codex needs a config switch for that, record it, and add the page hint the spec's Risks section describes.
  - An uncommitted project agent runs from the app.
  - An installed built-in appears in `~/.claude/agents/`.
  - Afterwards, remove every test agent file.
- [ ] **Step 2: Update the docs.**
  - `README.md`: replace the templates section with Agents and Reports. Cover file locations, committing project agents, plugin edits being overwritten, and Commit and push.
  - `docs/PLAN.md`: add this feature as built, with parts 2 and 3 next.
  - `TODO.md`: tick "Template editor in Omni".
- [ ] **Step 3: Commit the docs only.** Leave the code uncommitted for review.
