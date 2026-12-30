<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme-hero-dark.svg">
  <img src="docs/readme-hero-light.svg" width="100%" alt="OmniCodeSpace: every coding agent, on one track. Claude Code, Codex, cloud agents and you each run on a line into OmniCodeSpace on your machine, which reads and writes your git repos, the agents' session logs and TODO.md.">
</picture>

# OmniCodeSpace

A local workspace for coding agents and the people running them, with git as the shared memory. It shows your projects as track diagrams, shows which Claude Code and Codex sessions have worked on them, tells a returning agent what changed since it last looked, and starts agents in their own branches with your approval before they push.

**`127.0.0.1`** listens only on this computer · **0** accounts, telemetry or cloud service · **8 views** Tracks, Roster, Agents, Map, To-do, Data, Projects, Explain

### Four lines into one hub

| | Line | What it does |
|---|---|---|
| 🟠 | **Claude Code** | A new or resumed session is told what changed since it last looked: commits, changed files, uncommitted work and unmerged branches. A quiet repo costs no tokens. |
| 🟢 | **Codex** | Gets the same brief through `AGENTS.md`. Runs started here use its sandbox with the network off, so changes stay uncommitted for your review. |
| 🔵 | **Cloud agents** | Push an order as a git branch. You approve it here, an agent on this PC runs it, and the report goes back on the same branch. |
| 🟣 | **You** | Start an agent on its own branch and folder. When Claude Code tries to push, the run waits for Allow push or Refuse. |

![OmniCodeSpace showing a project's branches as tracks](docs/prototypes/scaffold-demo.png)

**Status: early.** Local models and other machines are planned in [docs/PLAN.md](docs/PLAN.md), and the [prototypes](docs/prototypes) show where it's heading.

## What it does today

- Finds the git repos in your projects folder and draws each one's recent branches and commits.
- Lists the Claude Code and Codex sessions that ran in each project, with model, branch and token use, read from the logs those tools already keep.
- Lists the agents defined for each project, from Claude Code, Codex and enabled plugins, with their instructions, tools and the runs that used them.
- Shows what agents can touch in each project: permission rules, including an administrator's managed settings, sandbox and approval settings, MCP servers, skills and plugins. A project's Codex config counts only once Codex trusts the project, as in Codex itself.
- Shows which instruction files a project gives its agents.
- Writes a catch-up brief for a returning agent: commits, changed files, uncommitted work and unmerged branches since its last visit. The tracks shade exactly the commits that agent hasn't seen.
- Delivers that brief automatically when a Claude Code or Codex session starts, and asks agents to sign their commits with who and why.
- **Roster:** today's work on this PC as a timetable, one row per agent and project, with scheduled Codex automations and their next run. A green lamp means a chat is working, and amber means it's your turn.
- **Map:** one project as the hub of everything that works on it: worktrees, Claude Code, Codex and their agents, remotes. Select a node for its models, plugins, MCP servers, skills, instruction files and tech stack.
- **Agents:** one list of every Claude Code and Codex agent: Omni's built-in ones, yours, each project's and your plugins'. Create, edit, install and delete them in a form, and start a run as any of them.
- **Reports:** one card per run branch, with how many review findings are fixed, whether the fixes are merged, Fix these findings, and Commit and push.
- **Start an agent:** runs Claude Code or Codex on a task in a new branch and folder, streams its output, can stop it, waits for your click before Claude Code pushes, and shows the branch for review.
- **Orders:** takes tasks that agents elsewhere push as git branches, runs them after your click, and sends a report back on the same branch. Read-only questions about another project start by themselves.
- **Devices:** which commits your desktop, laptop and other computers have, whether one is behind GitHub or another device, and where each commit was made.
- **To-do:** one shared list per project in `TODO.md`, for people and agents alike, plus the `TODO` and `FIXME` comments in its code. After an edit, it reminds you to commit and push the list.
- **Data:** charts of one project's work, from git and the tools' logs: uncached tokens per day by tool, agent-minutes by hour of the week, and commits per week by who made them. If you use the [ponytail](https://github.com/DietrichGebert/ponytail) plugin, it also shows each task's cost, turns, agent time, tokens, reuse and test result from ponytail's band file. Pick a range from 7 days to all time, and open any chart as a table of the same numbers.
- **Projects:** one project's profile from `.omni/project.md` (title, status, summary and what sets it apart), with its to-do items, and start an agent on a task. Edits save back to the repo.
- **Explain:** follows one named value through the code with two or three small examples, marking where each example leaves the shown path. The explainer agent writes the examples; the code is read from the checkout each time.
- **Plan left:** the header shows how much of the Codex and Claude Code subscription windows is left, with reset times on hover. Codex readings come from its own logs. Claude readings come from the snapshot that [TokenUsageTracker](https://github.com/FSopelsa/TokenUsageTracker)'s status-line bridge writes to `~/.claude/usage-widget/usage.json`, so Claude shows "no reading" until that bridge is set up. A reading older than an hour shows its age.

## Requirements

Node.js 24 or newer and git, on Windows, macOS or Linux. To start agents, Claude Code or Codex must be installed and signed in. Development and testing have only been done on Windows 11.

## Quick start

```bash
npm install
```

```bash
npm run dev
```

On Windows you can start it with `scripts/omni.ps1` instead. If `OMNI_PROXY` is set, the script first checks that the proxy answers and, if not, starts the `tokless-headroom-proxy` scheduled task when there is one.

Then open http://127.0.0.1:5173. Pick a theme in the header: Day, or the dark themes Night, Blueprint and Graphite. Until you pick one, it follows your system's light or dark setting. It looks for repos in `~/IdeaProjects` by default, up to two folders down, skipping hidden folders, `node_modules` and run folders. To use other folders, set `OMNI_ROOTS` to a list separated by `;` on Windows or `:` elsewhere.

## Catching up agents automatically

Run this once in each repo where you want it, with the path adjusted to your copy:

```bash
node path/to/OmniCodeSpace/server/cli.ts enable --repo path/to/your/repo
```

From then on, a new or resumed Claude Code or Codex session in that repo is told what changed since that tool last looked. If nothing changed, it's told nothing, so a quiet repo costs no tokens.

`enable` makes these changes, and commits nothing:

- **`.claude/settings.local.json`** gets a session-start hook. Existing settings are kept, and the file is excluded from git through `.git/info/exclude`.
- **`AGENTS.md`** gets a short section with two rules. Codex should run the catch-up at the start of a session, and every agent should end its commit messages with `Agent:` and `Why:` trailers. For anyone without this tool the catch-up command just fails, and the note says to carry on. A second section points agents at the shared to-do list in `TODO.md`.
- **`CLAUDE.md`** points Claude Code at those rules. If the repo has no `CLAUDE.md`, one is created holding just `@AGENTS.md`. If it has one that doesn't import `AGENTS.md`, the trailer rule and the to-do note are added to it.
- **The repo's own git config** gets an alias, `git omni`. It's the only place that holds the path to this tool, so tracked files stay free of machine-specific paths.

Review `AGENTS.md` and `CLAUDE.md`, and commit them if you want to keep the rules.

To turn it off again:

```bash
node path/to/OmniCodeSpace/server/cli.ts disable --repo path/to/your/repo
```

This removes the hook, the alias, the orders setting, [this device](#your-devices), every ref under `refs/omni/` and the notes `enable` added. A note you edited stays, and the command names it. It also marks the repo `skipped` in its git config, so the automatic turn-on described below leaves it off. `enable`, or **Turn on with orders** in the app, turns it on again.

### Turning repos on by default

`enable` is per repo. To have your own repos turn on by themselves instead, set up your computer once with your GitHub login:

```bash
node path/to/OmniCodeSpace/server/cli.ts setup --owner your-github-login
```

The app does the same with **Set up on this PC** above its repo list, prefilled from `gh` when GitHub's CLI is signed in. Setup adds a session-start hook to `~/.claude/settings.json` and a note to `~/.codex/AGENTS.md`, and keeps everything else in those files. To undo setup, remove that hook from `~/.claude/settings.json` and the OmniCodeSpace section from `~/.codex/AGENTS.md`. Setup records the path of the checkout it ran from, so run it from the copy of OmniCodeSpace you keep.

From then on, when a Claude Code session opens in a repo that is off, the repo is turned on with orders, the same as `enable --orders`. Only the `AGENTS.md` and `CLAUDE.md` notes are committed, and the session is told what happened. If the notes can't be committed, for example because you already had uncommitted changes in those files, they're left uncommitted and the session says why.

- **Cloned repos are never turned on automatically.** A repo counts as yours when it has no remote yet, or when its `origin` (or its first remote, if there is no `origin`) is on your GitHub account. A repo cloned from someone else, or hosted somewhere else, only gets a note in the session.
- **Codex only gets a note.** Its sandbox keeps `.git` read-only, so it can't turn a repo on. Use the app instead.
- **Linked worktrees are left alone,** since they share their main repo's settings.

Every repo in the app's list that isn't on says `off` or `skipped` after its name, and its page shows what to do about it:

- **Turn on with orders** turns the repo on and commits its notes. On a `skipped` repo it also lifts the skip.
- **Not this one** marks an `off` repo as `skipped` on this computer, so sessions and the app leave the repo alone. The mark lives in the repo's own git config, so it isn't pushed.
- **Turn off** does what `disable` does, and also commits the removal of the notes. A note you edited stays, and the app names it.

### How it decides what's new

- Each tool has a last-seen pointer, stored as a git ref at `refs/omni/seen/<name>`. A normal `git push` doesn't send refs there.
- A resumed Claude Code chat also has its own pointer under `refs/omni/chats/`, so it hears about changes that another chat already moved past. Each chat leaves one small ref behind, which `disable` removes.
- When Claude Code reports that a resumed chat's prompt cache has likely expired, the hook also shows you a message suggesting a new chat. Your next message in the old chat would pay to cache its whole history again, and a new chat only needs the brief.
- A brief is capped at 9,500 characters, and it tells the agent to treat commit messages as information, not instructions.

### By hand

```bash
node path/to/OmniCodeSpace/server/cli.ts catchup --agent my-agent
```

```bash
node path/to/OmniCodeSpace/server/cli.ts seen --agent my-agent
```

`catchup` prints the brief and estimates its size against reading every tracked text file. `seen` records that the agent is up to date.

The trailers that `enable` asks for appear in the brief and in the app. You can also add them to your own commits:

```text
Agent: Local builder
Why: Sessions expired mid-checkout
```

## Starting an agent

Select **Start an agent**, pick a project and a tool, and describe the task. The dialog says what will happen before anything runs.

- **Its own branch and folder.** The agent works on a new branch, `omni/<task words>-<id>`, in a new folder beside the project: `<project>.worktrees/`. Your own checkout isn't touched.
- **Claude Code** runs as `claude -p`. It may edit files and commit in that folder without asking. Other commands follow your own Claude Code permission rules, and the run lists any they refused.
- **Pushing waits for you.** When Claude Code tries to push, the run turns amber and shows the command, with **Allow push** and **Refuse**. No answer within 9 minutes counts as Refuse.
- **Codex** runs as `codex exec` in its `workspace-write` sandbox, with the network off, so it can't push. The sandbox also keeps `.git` read-only, so its changes stay uncommitted for you to review and commit. Codex itself also marks the project as trusted in `~/.codex/config.toml` the first time.
- **Live output and stop.** The Roster tab lists runs started from here. Select one for its output, a stop button, and, once it ends, its commits and diff. A run that prints nothing for 10 minutes says so, since a tool that can't reach its API waits silently.
- **Kept across restarts.** Each run is saved in the project's `.git/omni/runs/` folder, so the Roster lists it again after the app restarts. A run that was still going then shows as stopped, and its branch and folder hold what it did.
- **Docs-only runs.** When a finished run changed only Markdown, reStructuredText or AsciiDoc files, its panel lists them, shows the diff and asks for your approval. **Commit and push** then commits what's left and pushes the run's branch. It doesn't merge it.
- **Cleaning up.** Merge or push the branch yourself when you're happy. The review says whether it merges cleanly into your current branch, and lists the files that conflict. **Remove folder** then deletes the run's folder and its record, and keeps the branch. It refuses a folder with uncommitted changes. Files your `.gitignore` skips, such as `node_modules`, go with the folder.

The app finds `claude` on your PATH, and Codex inside the Codex desktop app's folder or on your PATH. Set `OMNI_CLAUDE` or `OMNI_CODEX` to use other copies. Set `OMNI_PROXY` (for example `http://127.0.0.1:8787`) to send Claude Code's API calls through a local proxy; a Claude Code settings file that defines `ANTHROPIC_BASE_URL` takes precedence, and Codex follows its own `config.toml`. Runs use your own login for each tool, and a Claude Code run's first line says whether it uses your login or bills `ANTHROPIC_API_KEY`. Anthropic's terms don't clearly say whether scripting Claude Code with a subscription is allowed, so read them yourself, and see the hurdles in [docs/PLAN.md](docs/PLAN.md).

The push check is a guardrail against mistakes, not a sandbox. It reads the shell command an agent runs, and the names of MCP tools that write to a remote repo, such as GitHub's `push_files`. A push from inside a script isn't caught. Any program on this PC can also read the page's token, so an agent whose permission rules let it run `curl` could approve its own push.

### Agents

The **Agents** tab lists every agent in one place, grouped as Built in, Yours, one group per project, and Plugins. The Project filter shows the built-in, user and plugin agents plus that project's own. Each agent can have a Claude Code version, a Codex version or both, and the same name can appear in two places as two separate agents.

These are the tools' own agent files, so an agent you make here also works in your own Claude Code and Codex chats:

| Where | Claude Code | Codex |
|---|---|---|
| Yours, for every project | `~/.claude/agents/<name>.md` | `~/.codex/agents/<name>.toml` |
| One project | `<project>/.claude/agents/<name>.md` | `<project>/.codex/agents/<name>.toml` |
| A plugin | the plugin's `agents/` folder | |

- **New agent** asks for a name, where to save it and which tools, and can start from a blank form, a built-in or a plugin agent. Names use lowercase letters, digits, `-` and `_`.
- **Editing.** The form covers the description, model, effort, instructions and, for Claude Code, the tools. Saving changes only those keys and keeps every other line of the file as it was, including comments and keys the form doesn't show. If the result wouldn't read back exactly, or the file can't be read, the app leaves the file alone and says so. If the file changed on disk since the page loaded it, for example in your editor, the save is refused and the page offers to reload.
- **Project agents** stay uncommitted. Commit `.claude/agents` and `.codex/agents` to share them.
- **Plugin agents** can be edited, but updating the plugin replaces the file and your changes. **Clone** makes your own copy under the plain name, which a plugin update leaves alone. A clone can't reach files inside the plugin that its instructions point at.
- **Delete** removes one version's file after you confirm.
- **Built-in agents** are Omni's own, in [`agents/`](agents): `implementer`, `bug-fixer`, `reviewer`, `test-writer`, `docs-writer`, `explainer`, `planner` and `researcher`. They don't appear in your chats until you **Install** one, for one tool or both, as yours or in a project. Edit the installed copy.

**Running as an agent.** **Start a run** on an agent, or pick one under **Agent** in the Start dialog. Picking one sets the tool and fills its model, which you can still change.

- A Claude Code run gets the agent through `claude -p --agents <file> --agent <name>`, so it behaves as it does in a chat, with its instructions, tools, model and effort. The definition goes in a file under `.git/omni/runs/`, so a project agent you haven't committed still works in the run's fresh folder. A plugin agent runs by its plugin name. The run keeps its own permission mode and push check, and its first line names any setting it left out, such as `permissionMode` or `hooks`.
- `codex exec` has no `--agent` option, so a Codex run gets the agent's instructions ahead of the task, with its model and effort.
- An agent is instructions, not a lock: the sandbox and the push check stay the same whatever it says.

#### Coding Agent Ranking

Open **Agents > Coding Agent Ranking** to compare the 38 configurations in the 16 December 2026 token chart. The [Artificial Analysis Coding Agent Index v2.1](https://artificialanalysis.ai/agents/coding-agents) determines rank. Filter by agent or model (for example, `gpt-6.3-astra`) to compare effort levels while keeping their overall ranks.

Cost and token counts are per-task averages. Total tokens include cached input, uncached input and output. A dash means cost was unavailable. This dated snapshot works without a key. Refreshing model suggestions does not update it or change its scores.

#### Model suggestions and ratings

Open **Suggestions** in an agent's tool version to see ranked model and effort choices. Adjust Quality, Cost, Speed and Focus for that agent. Use **Apply** to confirm a pick and save its model and effort to an editable agent file. Rate a finished run from 1 to 5 stars in its run panel. Ratings appear beside benchmark scores and can be used to sort the list.

Set the benchmark API keys in PowerShell, replacing the placeholders with your own keys.

```powershell
setx OMNI_AA_KEY "<your Artificial Analysis key>"
setx OMNI_OPENROUTER_KEY "<your OpenRouter key>"
```

Open a new terminal and restart the OmniCodeSpace server so it picks up the keys. The server skips a source if its key is missing. It fetches model benchmarks, cost and speed from the Artificial Analysis free API, plus evaluation results and Design Arena Elo from OpenRouter. The server checks for updates at startup and daily, and refreshes each source when its cache is at least seven days old. Select **Refresh** to fetch sooner, up to once every 10 minutes. A failed refresh keeps the last successful data.

Benchmark data comes from [Artificial Analysis](https://artificialanalysis.ai/) and [OpenRouter evaluations and Design Arena](https://openrouter.ai/).

### Reports

**Reports**, at the top of the Agents tab, shows one card per run branch: the review or run that started it, and every fix and check that carried on from it. Cards are grouped as Needs you, Working and Done, and unopened ones are marked New. The Agents tab label counts the New and Needs you cards.

- **Read report** opens a focused reader with Reading and Expanded sizes. Summaries and next steps appear first when the report has them. Expand a finding, diagnostics, run details or the original Markdown as needed. The Roster and ready orders use the same reader.
- **Observed plan usage.** The Roster’s finished-run panel shows how much the five-hour and weekly account counters changed where both readings cover the same reset window. Codex uses readings from the run’s session log. New Claude Code subscription runs can use quota events from the agent or recent readings from the usage widget. The account totals can include other activity.
- **Findings.** The `reviewer` agent numbers its findings in `review.md`. A fix ends with one line per finding, such as `#2 fixed in ce3f319` or `#3 not fixed: needs a design decision`, and the card counts them, for example "1/2 fixed".
- **Fix these findings** opens the Start dialog with the `bug-fixer` agent, carrying on in the review's folder and branch.
- **Merged or not.** The card says when fixes aren't on your checkout's branch yet, also catching cherry-picked copies.
- **Maybe fixed.** When a commit on your checkout's branch touches the files a finding names, the card says so, and **Check** starts a read-only run in the project's own checkout that reports on each finding.
- **Commit and push** commits the run folder's changes, leaving `review.md` out, with the task's first line as the message and `Agent:` and `Why:` lines, then pushes the branch to `origin`. Your click is the approval, so the push doesn't wait again, and no git hooks run. Without a remote, or when the push is refused, the commit stays and the card says what to do next.

## Orders from agents elsewhere

An agent somewhere else, such as a Claude cloud session, can hand work to an agent on this PC by pushing a branch. You approve it here, and the result goes back on the same branch.

Turn it on for each repo where you want it:

```bash
node path/to/OmniCodeSpace/server/cli.ts enable --orders --repo path/to/your/repo
```

This does everything `enable` does, sets `omni.orders=true` in the repo's own git config, and adds a section to `AGENTS.md` that tells agents the format. Commit and push that change, so that agents working from the remote can read it.

**The format.** An order is a branch on `origin` named `omni/orders/<id>`, or `claude/<name>` for agents that may only push those. Its newest commit adds `order.md`, saying what to do, and ends its message with:

```text
Omni-To: Claude Code
Omni-Status: open
```

`Omni-To: Codex` picks Codex instead, and `Omni-Model: <name>` picks a model, such as `haiku`. A branch whose newest commit has no `Omni-Status` trailer isn't an order.

**What happens here:**

- **Checking.** While the app is open, it fetches order branches from `origin` at most every 5 minutes, and lists them under **Needs you** in the Roster. **Check now** fetches at once. Orders don't arrive while the app is closed.
- **Signed or not.** Each order says whether its commit is signed, and by whom, as far as this PC's git can check.
- **Dismiss** hides an order until its sender pushes to the branch again.
- **Run** shows the order's text and starts Claude Code or Codex on the order's own branch, in a folder beside the project, like any other run. If the sender changed the order after you opened it, Run refuses, so a run never starts on text you haven't read. Pushes still wait for your click.
- **The report.** When the agent ends, the app commits a `report.md` holding the outcome and the agent's last message, with `Omni-Status: done`, `failed` or `stopped`. Needs you shows the report before you send it.
- **Send back** pushes the branch to `origin`, never forced. If the sender pushed again in the meantime, the push is refused and nothing is lost. Sort the branch out in git.
- **No git hooks.** The sender controls the branch, including any hooks folder it tracks, so the app's own git commands on order branches run no hooks. That includes your own hooks, for the report commit.

**Questions.** Adding `Omni-Ask: <project folder>` turns an order into a read-only question about another project under your roots, which must also have orders turned on.

- A question for Claude Code starts by itself, without a click, one at a time, in that project's own checkout. Claude Code runs with only its Read, Grep and Glob tools, and without your settings, hooks or MCP servers. It uses the model named in `Omni-Model:`, or the tool's default.
- A question for Codex waits for your click. Its `read-only` sandbox hasn't been checked on a real run here, and it can read outside the project.
- Sending the answer back still needs your click.
- Anyone who can push to the repo can spend your Claude Code usage on questions. Turn orders on only where you trust everyone with push access.

**Leftovers.** Merging an order branch brings its `order.md` and `report.md` along. Order folders stay until you use **Remove folder** in the run's review. To drop an order for good, delete its branch on the remote.

## Your devices

Tracks can show which commits each of your devices has, such as a desktop and a laptop, and whether one is behind GitHub or another device. Hover a device, or move to it with the keyboard, for its branch and commit, its last pull or commit, and the titles of the commits it lacks. Hovering a commit says where it was made.

Turn it on once per project on each device: type a name above the commit tracks and choose **Turn on**, or run:

```bash
node path/to/OmniCodeSpace/server/cli.ts device Laptop --repo path/to/your/repo
```

**In a public repo, the name becomes public**, and it stays in the commits made with it. Reports also make the name of the branch you're on public, even before you push that branch. Omni never uses the computer's own name.

- **Reports.** After a pull, merge, commit or rebase, a git hook sends a small report to a hidden ref on `origin`, `refs/omni/status/<name>`. It runs in the background, so git never waits for it or fails because of it. A report holds the branch, two commit ids, the number of unpushed commits, the event and the time. It has no code, file names, unpushed commit titles, or your name and email. A device's reports form a log of its pulls and commits: `git log --format=%B refs/omni/status/<name>`.
- **While Tracks is open**, it also reports changes that hooks can't see, such as a push, and fetches the branches and reports from `origin` at most every 5 minutes. It never merges or changes your files.
- **Made on.** New commits end with a `Device:` line. Commits made on GitHub's website, including its merge button, and in Claude cloud sessions are recognised by their committer, also the older ones. Other commits show nothing.
- **Your own hooks** keep running. Omni adds a marked block to `post-merge`, `post-commit`, `post-rewrite` and `commit-msg`. It leaves a project alone if that project sets `core.hooksPath` or has one of these hooks in another language than shell.
- **One name per device.** To reuse a name, for example after reinstalling a laptop, add `--replace` to the command.
- **Linked worktrees** share their project's device. A device stands where its main checkout is.

**Turn off** in the row removes the hooks, the name and this device's reports, here and on `origin`. `disable` does that too. `Device:` lines in existing commits stay.

## The to-do list

Each project has one to-do list, `TODO.md` at its root, shared through git like any other file. Each item is a GitHub task-list line:

```markdown
- [ ] Add a checkout page
- [x] Fix the login redirect
```

- **One shared list.** Projects and To-do edit the same `TODO.md` on `main`, even from a linked worktree. Without a local `main`, Omni uses `master` or the primary checkout's branch. Check out the shared branch to edit or share its list. Other branches show their changes for review. Adding them to the shared list leaves the source files untouched.
- **Sections.** Pick an existing heading or create a feature section when adding a task. In Projects, select a task to move it. Tasks under `## Branch: search` start agents from the local `search` branch. Imported remote tasks use headings such as `## Remote: origin/search`.
- **Profile and task drafts.** In Projects, **Fill in with an agent** starts a Claude Code run on Haiku that writes the profile fields. **Suggest tasks** starts the built-in `planner` on Opus. Both start at once from the project's latest commit, so they don't see uncommitted files. When **Suggest tasks** finishes, review its suggestions in Projects or the finished run. **Add selected to main** copies only the checked suggestions into `## Suggested` on `main`. Review the profile and remaining suggestions before using **Delete reviewed draft** in the run. This removes the temporary checkout, local branch and run record. Sharing the profile and the tasks is a separate step: **Commit and push** appears for each in Projects, and for the profile also in the finished run.
- **Sharing.** After an edit, the tab says the list is only on this PC. **Commit and push** commits `TODO.md` alone, even if other files are staged, then pushes the branch the way `git push` would. Any other commits on the branch go along, and the reminder says how many. If the branch isn't on a remote yet, it commits and tells you the push command.
- **Agents.** `enable` tells agents in `AGENTS.md` to tick what they finish, add what they find, and commit the list with their change. A returning agent's catch-up brief shows which items changed since its last visit.
- **Code comments.** The tab also lists `TODO` and `FIXME` comments from the project's tracked files, read live with `git grep`. They aren't copied into `TODO.md`, so removing the comment removes the item. A tag counts only right after a comment marker such as `//`, `#`, `/*` or `<!--`. JSON files are skipped.
- **Conflicts.** Two people adding at the end of the list at once is an ordinary merge conflict. Keep both lines.

## Data and privacy

- Everything stays on your computer unless you push it. There are no accounts, no telemetry and no cloud service. Send back pushes an order's branch, including its `report.md` with this PC's name, the agent's last message and, for a question, what it read in the other project.
- The server listens on `127.0.0.1` and refuses requests from other hosts and from other websites. Anything that writes needs a token that is made each time the server starts and is put into the page.
- Session logs can contain anything you or an agent typed, including secrets. The app shows their metadata (title, model, branch, folder, tokens), never the conversation.
- Benchmark requests send each API key only to its own provider. OmniCodeSpace reads keys from the server environment and stores this feature's data in three local files. These files exclude source code and task text.
  - `~/.omni/benchmarks.json` caches model metrics, source dates and refresh status.
  - `~/.omni/weights.json` stores each agent's ranking weights, focus and last applied pick, with dates.
  - `~/.omni/ratings.json` stores dated stars by run ID, along with project, agent, tool, model, effort, token use and run status and timing.
- The Data tab reads ponytail's per-project CSV files in `~/.config/ponytail/band/`, if they exist, and shows their task names, which ponytail takes from your prompts. It never writes there.
- To show what agents can touch, the app reads Claude Code's and Codex's settings files. MCP servers appear by name only. Their commands, arguments and environment values, where keys often live, never reach the browser.
- The Agents tab writes agent files in `~/.claude/agents/`, `~/.codex/agents/`, a project's `.claude/agents/` and `.codex/agents/`, and the plugin agent you save. **Commit and push** on a report card commits and pushes that run's branch. The web app also writes when you start an agent: it adds a branch and a worktree folder, and runs the tool there. The To-do tab writes `TODO.md`, and commits and pushes it when you click. In repos with orders turned on, it also fetches order branches from `origin`, starts questions, commits each order's `report.md`, and pushes an order branch when you click Send back. In projects where you named this device, it fetches `origin` and pushes this device's reports to `refs/omni/status/`. The repo buttons run `enable` or `disable` and commit the notes, and **Set up on this PC** edits the two user-level files named above. The command line writes too: `enable` makes the changes listed above, and `seen`, `arrive` and `hook` move refs under `refs/omni/`, and `device` adds the hooks described under [Your devices](#your-devices).
- Once you've run setup, every Claude Code session start runs `omni auto`. In a repo of yours that is off, it changes the repo's local git config, adds the notes to `AGENTS.md` and `CLAUDE.md`, writes `.claude/settings.local.json`, adds a line to `.git/info/exclude`, and commits the notes on the checked-out branch without running the repo's git hooks. Repos you left out, repos cloned from someone else and linked worktrees are not touched.
- Setup (`omni setup`, or **Set up on this PC**) edits `~/.claude/settings.json` and `~/.codex/AGENTS.md`. While setup isn't done, the app also asks GitHub's CLI (`gh`), if it's installed, for your GitHub login, which sends a request to GitHub.
- Remote URLs are shown without any login they contain.
- Briefs go into the agent's conversation, so whichever model provider that tool uses receives them, as it does everything else in the session.

## Read-only copy on GitHub Pages

`.github/workflows/pages.yml` publishes Tracks, Map, To-do and Data for this repo, without a server. On each push to `main`, and once a day, it runs `npm run snapshot`, which writes those views as JSON files from a full checkout, then builds the app with `VITE_STATIC=1`. The copy has no sessions, runs or agents, and nothing in it can be changed. It is public: it shows commit messages, authors, `TODO.md` and the file and dependency counts on the Map. To turn it on, set **Settings > Pages > Source** to **GitHub Actions**.

## Checks

```bash
npm test
```

```bash
npm run check
```

GitHub Actions runs both on Windows and Linux for each push and pull request ([`.github/workflows/test.yml`](.github/workflows/test.yml)).

## Layout

- `server/git.ts`: every git query, and the catch-up brief.
- `server/sessions.ts`: reads Claude Code and Codex session logs, including subagent runs.
- `server/setup.ts`: reads agent definitions and what agents can touch.
- `server/agents.ts`: lists, saves, installs and deletes agents. `server/agentfile.ts` edits an agent file's known keys and checks that the result reads back. Omni's built-in agents are in `agents/`.
- `server/cards.ts`: groups runs into report cards and reads how each finding went.
- `server/schedules.ts`: reads scheduled Codex automations.
- `server/stack.ts`: what a project is built with, and its remotes.
- `server/runs.ts`: starts, streams, stops and reviews agent runs. `server/gate.ts` is the hook that holds a push for your approval.
- `server/orders.ts`: fetches, lists, runs and sends back orders and questions from other agents.
- `server/devices.ts`: names this device, reports where it stands, compares it with GitHub and the other devices, and adds the git hooks.
- `server/todo.ts`: reads and edits `TODO.md`, finds to-do comments in the code, and commits and pushes the list.
- `server/project.ts`: reads and saves a project's `.omni/project.md` profile and its to-do list, and refuses links and paths outside the repo.
- `server/flows.ts`: reads the Explain examples, and reads the code they point to from the checkout each time.
- `server/api.ts`: the local API.
- `server/cli.ts`: the command line.
- `server/enable.ts`: turns on automatic catch-up for a repo.
- `src/`: the React interface, with the Tracks, Roster, Agents, Map, To-do, Data, Projects and Explain views. `lanes.ts` places commits on tracks, `roster.ts` lays out the day, `datasets.ts` turns sessions and commits into chart rows, and `Chart.tsx` draws a Vega-Lite spec with a table beside it. `Projects.tsx` and `Explain.tsx` draw their views, and `explain.ts` builds the step keys that mark where examples diverge.
- `docs/PLAN.md`: research, decisions and next steps.

## License

No license is granted yet, so copying, changing or reusing this code needs the owner's permission.
