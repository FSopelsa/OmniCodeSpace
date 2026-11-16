# On everywhere: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every repo of the owner's turns OmniCodeSpace on (catch-up and orders) by itself when a Claude Code session opens there. Repos cloned from someone else only get a note. The app shows each repo's state, with Turn on with orders, Not this one, Turn off, and a one-time Set up on this PC.

**Architecture:** One new server module, `server/everywhere.ts`, holds:

- repo state and ownership;
- the shared turn-on, turn-off and skip actions, with the notes commit;
- the session check;
- the per-PC setup.

`server/cli.ts` gets `auto` and `setup` commands. `server/api.ts` gets one read route and four write routes. `src/App.tsx` shows the state and the buttons. `enable()` and `disable()` in `server/enable.ts` are reused unchanged, except that `CLI` is exported.

**Tech stack:** Node 24 TypeScript (run directly, as in the rest of `server/`), React with Tailwind in `src/`, `node:test`, git.

**Spec:** `docs/superpowers/specs/2026-11-14-on-everywhere-design.md`

## Global constraints

- **States:** on means local git config `alias.omni` is set. Skipped means local git config `omni.skip=true`, which is per PC and untracked. Off means neither.
- **Ownership:** a repo is the owner's when it has no remotes, or when the owner part of `github.com/<owner>/<name>` in its `origin` URL (HTTPS or SSH) equals the owner's login. The comparison ignores case. Any other `origin`, including one not on GitHub, is someone else's. With no `origin`, use the first remote's URL.
- **Repos cloned from someone else** are never turned on automatically.
- **Commits:**
  - Only `AGENTS.md` and `CLAUDE.md` are committed, and only the ones `enable` or `disable` changed.
  - Nothing is ever pushed.
  - The commit is skipped, with a reason, when either file had uncommitted changes beforehand, when HEAD is detached, when a merge, rebase or cherry-pick is in progress, or when `git commit` fails.
- **Session check:**
  - It exits 0 on any error.
  - It is a no-op outside git repos, in linked worktrees, and in repos that are on or skipped.
  - It costs at most two git calls in those cases.
- **Per machine:** the path to `server/cli.ts` goes only into untracked, per-PC files: `~/.claude/settings.json`, `~/.codex/AGENTS.md`, and local git config.
- **The owner's login** goes into a hook command line, so it is validated as a GitHub login before use: `^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$`.
- **Codex** gets a reminder line only, never an enable. *Plan ruling: Codex keeps `.git` read-only in its sandbox, so `enable` would fail partway. It would leave a `.claude/settings.local.json` hook pointing at a `git omni` alias that was never set. The spec allows "may fail, then say so". Not trying is the safe form of that.*
- **App routes:** every write route goes through `write()` (page token) and `knownRepo()`.
- **Work location:** a local branch the owner approves (the proposal is `prel/on-everywhere`). Leave changes uncommitted for review. The owner's rule: big code changes wait for review.
- **Copy:** plain sentence case, as in the rest of the app.

## Review focus

1. **Commit signing or a slow or failing pre-commit hook in the repo.** The notes stay uncommitted with a reason, and the session still starts. The commit gets its own 15 s limit. Pinned by a failing-hook test in Task 2.
2. **A repo with no commits yet (unborn HEAD).** Turning on makes the first commit. Pinned in Task 2.
3. **A fresh repo with no `AGENTS.md` or `CLAUDE.md`.** Both new files are added and committed. Pinned in Task 2.
4. **An existing `~/.claude/settings.json` with other `SessionStart` hooks, and a CRLF `~/.codex/AGENTS.md`.** Both keep everything they had, and the CRLF file stays CRLF. Pinned in Task 4.
5. **A session opened in a subfolder, or in a folder that isn't a repo (the home folder).** Subfolder: works on the repo. Not a repo: prints nothing. Pinned in Task 3.

---

### Task 1: State and ownership

**Files:**
- Create: `server/everywhere.ts`
- Test: `test/everywhere.test.ts`

**Interfaces:**
- Produces:
  - `export type State = 'on' | 'off' | 'skipped'`
  - `export function ownerOf(url: string): string`
  - `export async function readState(repo: string, owner = ''): Promise<{ state: State; own: boolean }>`

- [ ] **Step 1: Write the failing tests.** Test repos are made in a temp folder as in `test/hook.test.ts`, with local `user.name`, `user.email` and `commit.gpgsign=false`.

```ts
test('reads the owner from GitHub URLs only', () => {
  assert.equal(ownerOf('https://github.com/FSopelsa/OmniCodeSpace.git'), 'FSopelsa')
  assert.equal(ownerOf('git@github.com:Loamasa/us-mobile.git'), 'Loamasa')
  assert.equal(ownerOf('ssh://git@github.com/FSopelsa/x'), 'FSopelsa')
  assert.equal(ownerOf('https://gitlab.com/FSopelsa/x.git'), '')
})

test('a repo is on, off or skipped, and whose it is', async () => {
  // fresh repo, no remotes
  assert.deepEqual(await readState(repo, 'FSopelsa'), { state: 'off', own: true })
  await git(repo, 'remote', 'add', 'origin', 'https://github.com/fsopelsa/shop.git')
  assert.equal((await readState(repo, 'FSopelsa')).own, true)          // case ignored
  await git(repo, 'remote', 'set-url', 'origin', 'git@github.com:Loamasa/shop.git')
  assert.equal((await readState(repo, 'FSopelsa')).own, false)
  await git(repo, 'config', '--local', 'omni.skip', 'true')
  assert.equal((await readState(repo)).state, 'skipped')
  await git(repo, 'config', '--local', 'alias.omni', '!node x')
  assert.equal((await readState(repo)).state, 'on')                    // on wins over skipped
})
```

- [ ] **Step 2: Run them.** Run `node --test test/everywhere.test.ts`. Expected: FAIL, because `server/everywhere.ts` doesn't exist.
- [ ] **Step 3: Implement both functions.**
  - `ownerOf`: match `/github\.com[:/]([^/]+)\//i`.
  - `readState`: one call to `git config --local --get-regexp '^(alias\.omni|omni\.skip|remote\..*\.url)$'`. A non-zero exit (no matches) means off with no remotes.
- [ ] **Step 4: Run them.** Expected: PASS.

### Task 2: Turn on, turn off, skip, and the notes commit

**Files:**
- Modify: `server/everywhere.ts`, and `server/enable.ts` (export the existing `const CLI`)
- Test: `test/everywhere.test.ts`

**Interfaces:**
- Consumes:
  - `enable(folder, { orders: true })`, which returns `{ repo, changed }`;
  - `disable(folder)`, which returns `{ repo, changed, kept }`;
  - `git()` from `server/git.ts`.
- Produces:
  - `export type Done = { repo: string; committed: boolean; reason: string }`
    - `reason` is `''` when the commit was made, or when there was nothing to commit.
  - `export async function turnOn(folder: string): Promise<Done>` turns the repo on with orders, unsets `omni.skip`, and commits the notes.
  - `export async function turnOff(folder: string): Promise<Done & { kept: string[] }>` runs `disable`, sets `omni.skip=true`, and commits the removed notes.
  - `export async function skip(folder: string): Promise<void>` sets `omni.skip=true` and nothing else.

- [ ] **Step 1: Write the failing tests.**
  - `turn on commits only the notes, including new files, in a repo with no commits yet`
    - Set-up: an unborn repo, plus an untracked `other.txt`.
    - `turnOn` returns `committed: true`.
    - `git log -1 --name-only` lists exactly `AGENTS.md` and `CLAUDE.md`.
    - The message has `Agent: OmniCodeSpace`.
    - `other.txt` is still untracked.
    - `alias.omni` is set and `omni.orders` is `true`.
  - `turn on leaves the notes uncommitted when you had edits in them`
    - Set-up: a committed `AGENTS.md`, then an uncommitted edit to it.
    - Expect `committed: false`, and `reason` matches `/uncommitted changes of yours/`.
    - Commit count unchanged.
  - `turn on reports a failing commit and keeps the repo on`
    - Set-up: `core.hooksPath` points at a folder whose `pre-commit` does `exit 1`.
    - Expect `committed: false`, and `reason` matches `/git commit failed/`.
    - `readState` is `on`.
  - `turn on leaves the notes uncommitted on a detached HEAD`
    - Expect `reason` matches `/detached/`.
  - `turn off commits the removal and is remembered as skipped`
    - `turnOn` then `turnOff`.
    - The last commit touches the notes.
    - `readState` is `skipped`.
  - `turn on clears a skip`
    - `skip` then `turnOn`.
    - `readState` is `on`.
- [ ] **Step 2: Run them.** Expected: FAIL, because `turnOn`, `turnOff` and `skip` aren't exported.
- [ ] **Step 3: Implement them.**
  - Check the notes before `enable` or `disable` runs: `git status --porcelain -- AGENTS.md CLAUDE.md`.
  - HEAD is detached when `git symbolic-ref -q HEAD` fails.
  - "In progress" means any of these exists: `git rev-parse --git-path MERGE_HEAD`, `rebase-merge`, `rebase-apply` or `CHERRY_PICK_HEAD`.
  - The commit is `git add -A -- <files>`, then `git commit -m <subject> -m <trailers> -- <files>`, run through `execFile` with a 15 s timeout. Hooks and signing stay as the repo has them.
  - `reason` is `git commit failed: <first line of stderr>`.
  - Subjects:
    - `Turn on OmniCodeSpace catch-up and orders`
    - `Turn off OmniCodeSpace`
  - Trailers:
    - Turn on: `Agent: OmniCodeSpace` / `Why: Keeps this repo's agents caught up and able to take orders`
    - Turn off: `Agent: OmniCodeSpace` / `Why: The owner chose to leave this repo out`
  - Reasons, exact copy:
    - `AGENTS.md or CLAUDE.md already had uncommitted changes of yours`
    - `HEAD is detached`
    - `a merge, rebase or cherry-pick is in progress`
- [ ] **Step 4: Run** `node --test test/everywhere.test.ts test/hook.test.ts`. Expected: PASS.

### Task 3: The session check and `omni auto`

**Files:**
- Modify: `server/everywhere.ts`, `server/cli.ts`
- Test: `test/everywhere.test.ts`

**Interfaces:**
- Consumes: `readState`, `turnOn`.
- Produces:
  - `export const LOGIN: RegExp` (the pattern in Global constraints).
  - `export async function check(folder: string, agent: string, owner: string): Promise<string>` returns the one line, or `''`.
  - CLI: `omni auto --agent <name> --owner <login>`.
    - For `claude-code`, it reads the hook's stdin JSON for `cwd`, like `hook` does, and prints `{"systemMessage": line, "hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": line}}`. It prints nothing when the line is empty.
    - For any other agent, it prints the line on stdout.
    - It always exits 0.

Copy for the lines (exact):

- Turned on and committed: `Turned on OmniCodeSpace here (catch-up and orders) and committed its notes. Undo: Turn off in the app, or omni disable.`
- Turned on, not committed: `Turned on OmniCodeSpace here (catch-up and orders). Its notes in AGENTS.md and CLAUDE.md are uncommitted, because <reason>. Undo: Turn off in the app, or omni disable.`
- Someone else's repo: `This repo isn't in OmniCodeSpace, and it was cloned from someone else, so it wasn't turned on. Turn on with orders in the app adds it, and Not this one stops this note.`
- Codex, own repo that is off: `This repo isn't in OmniCodeSpace yet. Turn on with orders in the app adds it (Codex's sandbox can't), and Not this one stops this note.`
- `enable` threw: `Couldn't turn on OmniCodeSpace here: <message>. Turn on with orders in the app does it from outside this session.`

- [ ] **Step 1: Write the failing tests.**
  - `the check is quiet when on, skipped, in a linked worktree, or outside a repo`
    - Expect `''` for each of: an on repo; a skipped repo; a `git worktree add` folder of an off repo; a plain temp folder.
    - The linked-worktree case also asserts that `readState` of the main repo is still `off`.
  - `the check turns on an own repo from a subfolder and says so`
    - Line matches `/^Turned on OmniCodeSpace here .* committed its notes/`.
    - `readState` is `on`.
  - `the check only notes a repo cloned from someone else`
    - Set-up: `origin` is `git@github.com:Loamasa/x.git`, with owner `FSopelsa`.
    - Line matches `/cloned from someone else/`.
    - `readState` is still `off`.
    - `git status --porcelain` is unchanged.
  - `the check only reminds in Codex`
    - Agent `codex`: line matches `/Codex's sandbox can't/`, and the state is still `off`.
  - `omni auto prints hook JSON and never blocks a session`
    - `spawnSync` the CLI with stdin `{"cwd": <off own repo>}`: exit status `0`, and the parsed stdout's `systemMessage` matches `/^Turned on/`.
    - With stdin `not json`: status `0`.
- [ ] **Step 2: Run them.** Expected: FAIL, because `check` isn't exported and `auto` is unknown to the CLI.
- [ ] **Step 3: Implement.**
  - **Repo and linked worktree:** one call, `git rev-parse --path-format=absolute --show-toplevel --git-dir --git-common-dir`. Its first line is the repo. When the last two lines differ, the folder is a linked worktree, so return `''`. A failing call means it isn't a repo, so return `''`.
  - **Owner:** an owner that fails `LOGIN` counts as `''`, so every remote repo is someone else's.
  - **CLI:**
    - Add `owner: { type: 'string' }` to `parseArgs`.
    - Add `'auto'` to the commands that need `--agent`.
    - Extend the final `catch` so `auto` exits 0, as `hook` does.
    - Add the usage line `omni auto --agent <name> --owner <login>   Turn this repo on if it's yours and off (for session-start hooks)`.
- [ ] **Step 4: Run** `node --test test/everywhere.test.ts test/hook.test.ts`. Expected: PASS.

### Task 4: Per-PC setup and `omni setup`

**Files:**
- Modify: `server/everywhere.ts`, `server/cli.ts`
- Test: `test/everywhere.test.ts`

**Interfaces:**
- Consumes: `CLI` from `server/enable.ts`, and `LOGIN`.
- Produces:
  - `export async function install(owner: string, home = homedir()): Promise<{ changed: string[] }>`
    - It throws `That isn't a GitHub login.` when `owner` fails `LOGIN`.
    - `changed` lists `~/.claude/settings.json` and/or `~/.codex/AGENTS.md`.
  - `export function installedOwner(home = homedir()): string` reads the `--owner` value back out of the hook command in `<home>/.claude/settings.json`. It returns `''` if the file or hook is missing.
  - `export async function guessLogin(): Promise<string>` runs `gh api user --jq .login` with a 5 s timeout. It returns the login if that passes `LOGIN`, and `''` otherwise. No test, since it needs a signed-in `gh`.
  - CLI: `omni setup --owner <login>` prints which files it changed, or `Already set up for <login>.`

- [ ] **Step 1: Write the failing tests.** They use a temp `home`.
  - `setup adds the hook and the Codex note once, keeping what was there`
    - Set-up: `settings.json` holds `{ "theme": "dark", "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "mine" }] }] } }`. A CRLF `.codex/AGENTS.md` holds `# Mine\r\n`.
    - First `install('FSopelsa', home)`: `changed` has 2 entries.
    - Second call: `changed` is `[]`.
    - `theme` and the `mine` hook are kept, and there is exactly one command containing `auto --agent claude-code --owner FSopelsa`.
    - The Codex file starts `# Mine\r\n`, has no bare `\n` outside `\r\n`, and contains `auto --agent codex --owner FSopelsa` exactly once.
    - `installedOwner(home)` is `'FSopelsa'`.
  - `setup with another login replaces the old one, and refuses a bad login`
    - `install('Other', home)`: `installedOwner` is `'Other'`, and the old owner appears nowhere in either file.
    - `install('bad login; rm', home)` rejects with `/GitHub login/`.
- [ ] **Step 2: Run them.** Expected: FAIL, because `install` isn't exported.
- [ ] **Step 3: Implement.**
  - **The hook command:** `node "<CLI>" auto --agent claude-code --owner <login>`, with `timeout: 30`, merged into `hooks.SessionStart` the way `addClaudeHook` in `enable.ts` does it.
  - **Replacing a hook:** an existing hook whose command contains ` auto --agent claude-code` is replaced, not added again.
  - **CLI:** `setup` joins `enable` and `disable` as a command that needs no `--agent`. It needs `--owner`. Add the usage line `omni setup --owner <login>        Turn your repos on by default when a session opens (once per PC)`.
  - **A broken settings file:** throw ``${file} isn't valid JSON, so it was left alone. Fix it and run this again.``
  - **The Codex note:** keep the file's newline style, as `removeNotes` in `enable.ts` does. A line containing ` auto --agent codex` is replaced in place. Otherwise append:

    ```
    ## OmniCodeSpace

    At the start of a session, run `node "<CLI>" auto --agent codex --owner <login>` once. If it prints a line, tell the owner. If it fails, carry on.
    ```
- [ ] **Step 4: Run** `node --test test/everywhere.test.ts`. Expected: PASS.

### Task 5: App routes, buttons and docs

**Files:**
- Modify: `server/api.ts`, `src/App.tsx`, `README.md`, `TODO.md`
- Test: `test/everywhere.test.ts` (route-level behaviour is covered by Tasks 2 to 4); browser check below.

**Interfaces:**
- Consumes: `readState`, `turnOn`, `turnOff`, `skip`, `install`, `installedOwner`, `guessLogin`.
- Produces:
  - `/repos` items and the `/repo` response gain `state: State`. In `src/App.tsx`, the `Summary` and `Detail` types gain `state: 'on' | 'off' | 'skipped'`.
  - `GET /everywhere` returns `{ owner: string; guess: string }`. `guess` is computed only when `owner` is `''`.
  - POST `/everywhere/on` with `{repo}` returns `Done`.
  - POST `/everywhere/skip` with `{repo}` returns `{}`.
  - POST `/everywhere/off` with `{repo}` returns `Done & { kept }`.
  - POST `/everywhere/setup` with `{owner}` returns `{ changed }`.
  - All four POST routes sit inside `write()`, and every `repo` passes `knownRepo()`.

- [ ] **Step 1: Server.**
  - In `/repos`, map each repo to `{ ...await repoSummary(r), state: (await readState(r)).state }`.
  - Add `state` to `/repo`.
  - Add the routes above.
- [ ] **Step 2: The This PC list.** After a repo's name, a muted `off` or `skipped` in text, not colour alone. Nothing is shown for `on`.
- [ ] **Step 3: The setup panel under the This PC heading.**
  - **Not set up:** it reads `New repos don't turn on by themselves on this PC yet.`, then a `Your GitHub login` input prefilled from `guess`, then a **Set up on this PC** button.
  - **Set up:** `Your repos (<owner>) turn on when a Claude Code session opens in them.`
- [ ] **Step 4: The RepoView header.**
  - **Off:** `Not in OmniCodeSpace.`, then **Turn on with orders** and **Not this one**.
  - **Skipped:** `Left out of OmniCodeSpace on this PC.`, then **Turn on with orders**.
  - **On:** a small **Turn off** button.
  - **After a click:** the result appears as text beside the buttons:
    - turned on: `Turned on, and committed its notes.`, or `Turned on. Its notes are uncommitted, because <reason>.`;
    - turned off: the same two forms, starting with `Turned off`;
    - errors as text.
- [ ] **Step 5: Docs.**
  - In `README.md`, under the section on turning catch-up on, describe the default turn-on, the cloned-repo rule, the three buttons, and `omni setup` / Set up on this PC. Keep it general, with no PC-specific wording.
  - In `TODO.md`, add `- [ ] Codex: turn repos on from Codex sessions too, if its sandbox ever allows .git writes`.
- [ ] **Step 6: Verify.**
  - Run `npm run check`. Expected: no errors.
  - Run `npm test`. Expected: all pass.
  - Start the dev server with `OMNI_ROOTS` set to a scratch folder holding one off repo with no remote and one with `origin` `git@github.com:Loamasa/x.git`. In the browser:
    - both show `off`;
    - **Turn on with orders** on the first shows the committed text, and its `off` marker disappears;
    - **Not this one** on the second shows `skipped`;
    - **Turn off** on the first shows `skipped`;
    - **Set up on this PC** with a temp `HOME`/`USERPROFILE` shows the set-up line.
