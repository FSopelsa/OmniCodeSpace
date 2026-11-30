# Agents page

Status: approved by Felix on 2026-11-30, with his tweaks folded in: plugin agents are editable, the old templates are pre-made starting points, and the Reports view is added. Nothing is built.

This is part 1 of 3. Part 2 is the 22 Nov model picks and star ratings, re-keyed from templates to agents. Part 3 is the extras: stats, live status, where available, what it can touch, try it, copy across, history and checks. Each part gets its own design, in that order.

Lines marked **(call)** were decided by the designer, not by Felix.

## Why

Felix wants to create, tweak and configure agents in the app. Each agent must work in two places: in his own Claude Code and Codex chats, and as the role of a run started from the app.

Today these are two separate things:

- **Agent files.** These are `.claude/agents/*.md` and `.codex/agents/*.toml`, at user level or project level. The app only reads them, and they are what the chats use.
- **Templates.** These are `templates/*.md`, which a project can override in `.omni/templates/`. They only shape runs started from the app.

He wants one list.

## Goals

- A new top-level **Agents** tab that lists every agent in one list: built in, user, project and plugin, with a project filter.
- Create an agent at user level or in a project, with a Claude Code version, a Codex version or both.
- Edit an agent's description, model, effort, instructions and, for Claude Code, its tools, in a form.
- Delete an agent, after you confirm.
- Install a built-in agent to user level or to a project, for one tool or both.
- Start a run from the page, or from the Start dialog, with any listed agent. The run behaves as the agent does in a chat.
- Templates go away as a separate list. Their text lives on: the 5 templates become built-in agents, and **New agent** can start from any of them.
- A **Reports** view on the page shows audit reports with a "Fix these findings" button, the bug fixers' reports on how each fix went, and a **Commit and push** button for a run's branch.

## Non-goals

- Model picks, step-up, evidence and star ratings. Those are part 2.
- The extras. Those are part 3, including copying a version across tools or scopes.
- Editing Claude fields beyond the five above, such as `permissionMode`, `skills`, `hooks`, `mcpServers`, `color` or `memory`. These are kept as they are in the file, but not shown in the form **(call)**.
- Codex `features.*` switches, and `sandbox_mode`. Codex's docs say an agent file can't change its sandbox, so the form doesn't offer it. App runs keep setting the sandbox themselves.
- Renaming an agent. Create a new one, then delete the old one **(call)**.
- Honouring `CLAUDE_CONFIG_DIR`, which is already in `TODO.md`.
- Changing the repo view's "Agents" list or the Map, which keep reading as today.

## Anti-goals

- Changing or deleting any part of an agent file that the form doesn't show, such as unknown keys, comments or the order of other lines.
- Writing a file that the app can't read back exactly as it was saved.
- Overwriting a file the app couldn't read.
- Writing anywhere except an agent folder, at a path the server worked out itself.
- Built-in agents showing up in chats before you install them. Claude may delegate to any agent whose description fits.
- An agent that behaves one way in a chat and another way in an app run.

## Approaches

How the page edits agents:

1. **One Agents tab across all projects, with a form (picked by Felix).** This gives one place per agent, which part 3's extras need. It needs a careful writer for frontmatter and TOML, with no new dependencies.
2. The same tab, but you edit the raw file text. This is less code, but you'd need to know YAML, TOML and each tool's field names, and a file breaks easily.
3. Inside each project's view. This fits today's layout, but built-in and user agents belong to no project.

How an app run uses an agent **(call)**:

1. **Claude Code: the tool's own `--agent`, with the definition passed in a file (picked).** The run starts with `claude -p --agents <file> --agent <name>`. The app writes the file from the definition it read. This gives the exact chat behaviour, including tools, model and effort, and the agent's instructions replace Claude Code's default system prompt as they do in a chat. Passing a file also covers a project agent that isn't committed yet, which a run's fresh worktree wouldn't have. It also covers built-ins that aren't installed anywhere.
2. Putting the instructions in front of the task, as templates do today. This works for both tools, but a Claude run would then differ from the same agent in a chat.

Codex has no `--agent` for `codex exec`, which I checked on 0.172.0. So a Codex run keeps the template way: the agent's instructions go in front of the task, with its model and effort passed as flags.

## Design

### What an agent is (`server/agents.ts`, new)

- An agent is one name in one scope. Each agent holds a Claude Code version, a Codex version, or both.
- The scope is `built-in`, `user`, `project` (with its repo) or `plugin` (with the plugin's name).
- The same name in two scopes gives two rows. Part 3 marks which one wins.
- Each version holds `file`, `description`, `model`, `effort`, `instructions`, and for Claude Code `tools`. It also holds `readable`, which is false when the file couldn't be parsed. In that case the page shows the version read-only, with its path.
- **Names:** `^[a-z0-9][a-z0-9_-]{0,63}$` **(call)**. One name goes into both tools and into file names. Claude forbids `:` and a leading `-`, and Codex's examples use `_`.
- **Locations:**

  | Scope | Claude Code | Codex |
  |---|---|---|
  | user | `~/.claude/agents/` | `~/.codex/agents/` |
  | project | `<repo>/.claude/agents/` | `<repo>/.codex/agents/` |
  | plugin | each enabled plugin's `agents/` | (none) |

- **File names:** a new file is `<name>.md` or `<name>.toml`. An existing file keeps its own name, because both tools take the name from inside the file.
- **Reuse `server/setup.ts`:** its `claudeAgents`, `codexAgents`, `frontmatter` and `toml` readers serve here too. `AgentDef` gains `effort`, which Claude reads from `effort` and Codex from `model_reasoning_effort`. Fix the readers where the round-trip check below needs it. For example, they should unescape a double-quoted value, and not only strip the quotes.
- **Required fields:** Claude needs `name` and `description`. Codex needs `name`, `description` and `developer_instructions`. Saving refuses a version that is missing one.

### Built-in agents (`agents/`, replacing `templates/`)

- The 5 templates move to `agents/<name>.md`, named `reviewer`, `bug-fixer`, `implementer`, `test-writer` and `docs-writer`. They keep their bodies and their `tool` and `model`.
- A built-in is written in Claude Code's agent format, plus Omni-only keys:
  - `tool`, the default tool.
  - `claude-model` and `codex-model`, the model for each tool.
  - `claude-effort` and `codex-effort`, the effort for each tool.

  Claude ignores unknown keys, but a built-in is never read by a tool directly anyway.
- A built-in has both versions and can't be edited. To change one, install it and edit the copy.
- **Pre-made starting points:** **New agent** offers "Start from: blank", any built-in, or any plugin agent (Felix). Picking one fills the new agent's description, instructions, tool and model, which you then edit before saving.
- **Cloning a plugin agent:** a plugin agent's detail view has **Clone**, which opens New agent started from it. The name is filled in without the plugin prefix, since `:` isn't allowed in a name. The clone is an ordinary user or project file, so a plugin update leaves it alone. Its name differs from the plugin's `<plugin>:<name>`, so the two don't hide each other.
- **What a clone doesn't carry:** a plugin agent's instructions may point at the plugin's own files or skills, for example through `${CLAUDE_PLUGIN_ROOT}`. A clone saved elsewhere can't reach those. When the instructions mention `CLAUDE_PLUGIN_ROOT`, the page says so before you create the clone **(call)**.
- **Install** writes a normal Claude file (`name`, `description`, `model`, `effort` and the body) and/or a Codex file (`name`, `description`, `model`, `model_reasoning_effort` and `developer_instructions`), at user or project level. It refuses when that scope already has the name for that tool.
- `server/templates.ts`, `/api/templates` and `.omni/templates` support go away. No project on this PC has `.omni/templates` **(call)**.

### Saving (`server/agents.ts`)

- **The server works out every path** from the scope, the repo (through `knownRepo`) and the name. The page never sends a path.
- **Claude `.md`:** for each of `name`, `description`, `model`, `effort` and `tools`:
  - Replace the key's line, including its indented list or block lines.
  - Remove the key when its value is emptied.
  - Add the key before the closing `---` when it is new.

  Every other line stays exactly as it was. The body becomes the instructions. A value that isn't plain text is written as a double-quoted YAML string. `tools` is written as a comma list.
- **Codex `.toml`:** the same, for the top-level keys `name`, `description`, `model`, `model_reasoning_effort` and `developer_instructions`. Only the part before the first `[table]` is changed, and new keys go there.
  - Single-line values become basic strings.
  - `developer_instructions` becomes a `'''` multi-line literal string. It becomes a `"""` string, escaped, when the text contains `'''`.
- **Descriptions are one line** **(call)**. Claude uses the description to decide when to delegate.
- **The round-trip check:** after building the new text, parse it with the same readers. Write it only when every saved field reads back exactly as saved. Otherwise refuse with "This file uses a form Omni can't safely edit, so it was left alone", and give the path.
- Writes go to a temporary file in the same folder, which is then renamed over the old file. A file keeps its own line endings and any BOM.
- A file that couldn't be read is never written.
- Project agents are left uncommitted. The page shows a text reminder to commit them **(call)**. The Commit and push button belongs to run branches, in Reports.
- **Plugin agents are editable** (Felix). Their files sit in Claude Code's plugin cache, so an update of the plugin replaces them. The detail view says so above the form, points at Clone as the way to keep changes, and each save repeats the warning.
- **Delete** removes one version's file after you confirm in the page. A user-level delete says it can't be undone.

### API (`server/api.ts`)

- `GET /api/agents` lists every agent. This covers built-ins, user agents, every known repo's project agents and the enabled plugins' agents.
- `GET /api/models` gives the model suggestions for each tool:
  - Claude Code: the aliases `sonnet`, `opus`, `haiku` and `fable`, plus the full ids seen in session logs.
  - Codex: the slugs in `~/.codex/models_cache.json`, plus the ids seen in logs.
  - Free text is still allowed **(call)**.
- Writes need the page's token:
  - `POST /api/agents/save { scope, repo?, name, tool, fields, create? }`
  - `POST /api/agents/delete { scope, repo?, name, tool }`
  - `POST /api/agents/install { name, scope, repo?, tools }`

  `create` refuses when a file with that name exists. Without `create`, the save refuses when no file exists.
- **Refuse stale saves (call):** `GET /api/agents` gives each version a `stamp` (mtime and size). Save and delete send it back, and refuse when the file changed on disk since. The page then says so and offers to reload. Without this, an edit made in IntelliJ or in Claude's `/agents` while the page is open would be lost.
- The model and effort are checked as `startRun` checks a model today, because both go on a command line later. Effort is one of `low`, `medium`, `high`, `xhigh` or `max`, or empty.

### Starting a run (`server/runs.ts`, `src/Runs.tsx`)

- `startRun` takes `agent?: { scope, repo?, plugin?, name }` in place of `template`. The server reads the definition again itself.
- **Claude Code:**
  - Write the definition to `.git/omni/runs/<id>-agent.json` as `{ "<name>": { … } }`.
  - **Keys passed (call):** every flat key the reader can read, under the names `--agents` uses: `description`, `prompt` (the body), `tools`, `disallowedTools`, `model`, `effort`, `maxTurns` and `skills`. The builder should check which of these `--agents` accepts, and leave out any it doesn't.
  - **Keys left out (call):**
    - `permissionMode`, because a run keeps its own `acceptEdits` and push gate.
    - `hooks` and `mcpServers`, because they are nested and the reader can't parse them.
    - The run's first line names any of these left out, so a difference from a chat is never silent.
  - Add `--agents <that file> --agent <name>` to the command.
  - A plugin agent runs as `--agent <plugin>:<name>`, without the file.
  - A model chosen in the dialog still adds `--model`, which wins over the agent's model.
- **Codex:**
  - Put the instructions in front of the task, as `withTemplate` does today.
  - Add `-m <model>` and `-c model_reasoning_effort=<effort>` from the version, unless the dialog changed them.
- **The 20,000-character limit:** for Claude Code it now counts the task only. For Codex it counts the task plus the instructions.
- The run records `agent?: string`, as `<scope>/<name>`. An old record's `template` still shows.
- **The Start dialog:**
  - "Template" becomes "Agent". It lists built-in, user, plugin and the chosen repo's project agents, with the tools each one has.
  - Picking an agent sets the tool: the built-in's `tool`, or the only version, or else Claude Code. It also fills the model from that version.
  - "Fix findings" pre-selects the built-in `bug-fixer`.
- Orders run as they do today, with no agent.

### Reports (`src/Reports.tsx`, new; `server/runs.ts`)

This builds `docs/superpowers/specs/2026-11-16-review-cards-design.md` as designed: one card per branch, the fix report, finding counts, "Is it on main?", "Maybe fixed" with Check, the card states and groups, and the badge. It has these changes:

- The cards live in a **Reports** section of the Agents page, not in Roster. The badge counts on the Agents tab **(call)**.
- **The two buttons:**
  - **Fix these findings** starts the built-in `bug-fixer` agent, or an installed agent with that name.
  - **Check** starts a read-only run with the `reviewer` agent's tool.
- The review-cards change to the Reviewer template, numbered headings, goes into `agents/reviewer.md`.
- **Commit and push** (Felix), on a card whose branch has uncommitted changes or unpushed commits:
  1. It commits the run worktree's changes. The message is the run's task line. Its trailers are `Agent: <tool> as <agent>, committed from OmniCodeSpace` and `Why: <the task's first line>`. **(call)**
  2. It pushes the branch with `git push -u origin <branch>`.
  3. It reports a rejected push the way `shareTodo` does, by saying what to do next.
  - It needs the page's token, and it runs no git hooks of the agent's choosing, as the notes commit does (`NO_HOOKS`).
  - The click is your approval, so the push gate doesn't apply to it.
- **Built after the page,** on the same branch **(call)**.

### The page (`src/Agents.tsx`, new, in `VIEWS` as `agents: 'Agents'`)

- **The list:**
  - It is grouped as: Built in, Yours (user), one group per project, and Plugins.
  - A project filter shows built-ins, user and plugin agents, plus that project's own.
  - Each row shows the name, the description, a badge for each tool's version, and the scope.
- **The detail view:**
  - It shows one form per version, with an empty choice meaning the tool's default:
    - Description.
    - Model, a text field with the suggestions.
    - Effort.
    - Tools, for Claude only, where empty means every tool.
    - Instructions.
  - **Buttons:** Save, Delete, and Start (which opens the Start dialog with this agent). A built-in gets Install instead of Save and Delete.
  - **Add the other tool's version:** this starts the new version from this one's description and instructions.
  - An unreadable version shows read-only, with its path.
- **New agent:** asks for a name, a scope (user, or a project), which tools, and what to start from (blank or a pre-made).
- **Unsaved edits** ask before you leave the agent.
- Every field has a label, and errors use `role="alert"`, as elsewhere in the app.

### Docs

- `README.md`: replace the templates section with agents. Say where the files live, and that project agents need committing.
- `docs/PLAN.md`: add this part and the two that follow.
- `TODO.md`: tick "Template editor in Omni", since this replaces it.

## Constraints

- No new dependencies.
- Writes need the page's token. Paths come only from the server.
- The Claude and Codex agent file formats are the tools' own. The readers must degrade to "can't edit", never to an error or a wrong write.
- `2026-11-16-review-cards-design.md` and part 2 touch `server/runs.ts` and `src/Runs.tsx` too, so they are built one after another.
- Review cards are built here, as part of Reports.
- **Effort values:** Codex's model list also offers `ultra`. It stays out, as in the 22 Nov design.

## Tests

- **Writers:**
  - Round trip with quotes, `:`, `#`, a leading `-`, unicode, CRLF files, a BOM, and instructions containing `'''`, `"""` and `---`.
  - Unknown keys and comments are kept byte for byte.
  - A key is removed when its value is emptied.
- Refusals:
  - an unreadable file.
  - a failed round trip.
  - a bad name, including `..`, `/` and `:`.
  - a missing required field.
  - `create` over an existing file, and a save with no file.
- **Install:** both tools, and a refusal when the name is taken.
- **Commands:**
  - Claude with the agent file, `--agent` and `--model` set by the dialog.
  - A plugin agent.
  - Codex with the instructions, `-m` and effort.
  - The 20,000 limit for each tool.
- **Listing:** every scope, and an unreadable file.

## Done when

On this PC:

- **A user Claude agent:**
  - Created in the app, it answers as itself in a new chat, when named or with `claude -p --agent <name>`.
  - Edited in the app, the change shows in the next chat.
- **A user Codex agent:** created in the app, it runs in `codex exec` when the prompt names it.
- **An uncommitted project agent:** started from the app, it runs with its own instructions in the run's worktree.
- **A built-in agent:** installed to user level, it appears in `~/.claude/agents/`.

## Risks

- **Plugin edits don't last.** A plugin update overwrites edited plugin agents. The page warns about this, but can't prevent it.
- **Codex might need a setting before it loads agents.** It might need `agents.enabled` or a `features` switch in `~/.codex/config.toml` before custom agents load. The real check finds out. If so, the page says what to set, rather than changing your config.

## Left to the builder

- Layout, wording and the order of the form fields.
- How the groups collapse.
- Where the Start button sits.
