# On everywhere: turn OmniCodeSpace on in every repo by default

## Intent

The owner wants every repo on their PCs to be in OmniCodeSpace, with catch-up and orders, without having to remember `omni enable --orders`. On 2026-11-14 only 1 of 23 repos on the laptop was on. The answer to "do you want this repo in?" is yes about 99% of the time, so being on should be the default. Saying no should take one click.

## Goals

- **Sessions.** A Claude Code or Codex session that opens in one of the owner's own repos that is off turns the repo on with orders and commits the notes. It then says so in one line in the chat, with how to undo it. No question is asked.
- **Repos cloned from someone else** are never turned on automatically (the owner, 2026-11-14). A session there prints one line instead, saying the repo isn't in OmniCodeSpace and that Turn on with orders in the app adds it. "Not this one" silences that line. *(Builder's call: a note rather than nothing, so the owner still gets reminded.)*
- **App.** Every repo the app lists shows whether it is on, off or skipped:
  - Off or skipped: **Turn on with orders**. It runs the same enable-and-commit as a session, and clears any skip.
  - Off: **Not this one**. It marks the repo as skipped, so neither sessions nor the app turn it on.
  - On: **Turn off**. It runs `omni disable` and marks the repo as skipped, so the next session doesn't turn it straight back on. It commits the removed notes with the same commit step. *(Builder's call: that is a small doc change, too.)*
- **Per-PC setup.** A one-time setup adds the session check to `~/.claude/settings.json` and `~/.codex/AGENTS.md`. It can be started from an app button or a CLI command. The app shows whether this PC is set up.

## Non-goals

- No Windows notifications. One line in the chat is enough.
- The app never turns repos on by itself, for example while it scans for repos. *(Builder's call: that would put 22 commits into repos nobody is working in, including lecture demos and a nested duplicate. Sessions and buttons cover the rest.)*
- No bulk "turn on all" button.
- Nothing is pushed. Pushing stays the owner's step.
- One PC can't set up another. Each PC runs the setup once.

## Anti-goals

These would make it a failure even if it technically works:

- A session fails or stalls to start because of this check. The check exits 0 on any error, and it is a no-op outside git repos.
- The owner's own uncommitted edits to `AGENTS.md` or `CLAUDE.md` get swept into the commit.
- A skipped repo gets turned on again.
- A commit lands on an app run's branch. Runs open sessions in linked worktrees.

## Constraints

- `enable(folder, { orders })` and `disable(folder)` in `server/enable.ts` already do the setup and the undo. This work reuses them; it doesn't copy them.
- **Commit policy** (the owner, 2026-11-14): small changes and doc changes may be committed without asking. Big code changes wait for review. The notes `enable` writes are small doc changes.
- **Per machine:** the path to `server/cli.ts` is different on each PC. Only untracked, per-PC places may hold it: the user-wide Claude settings, `~/.codex/AGENTS.md`, and local git config.
- **Speed:** the check runs at every session start in every folder. It must cost about one git call when the repo is already on or skipped.
- **Codex sandbox:** Codex sessions run with `.git` read-only, so enabling or committing from inside Codex may fail. The check then says in its one line that it couldn't turn the repo on from Codex's sandbox and that the app's button can.
- **Platform:** Windows first, with git and Node as elsewhere in the project.

## Approaches

1. **Ask first.** The session asks in the chat, and the app has buttons. Its trade-off is that every repo needs a yes.
2. **Automatic.** A session turns the repo on by itself and commits. It never asks, but nothing covers repos no session opens, and there's no one-click no.
3. **Hybrid (chosen):** option 2 for sessions in the owner's own repos, plus the app's buttons for skipping, turning off, repos cloned from someone else, and repos no session has opened. The owner picked it on 2026-11-14, after saying that small doc commits are fine without review.

## Decided behaviour

### On, off and skipped

- **On:** local git config `alias.omni` is set, as `enable` does today.
- **Skipped:** local git config `omni.skip=true`. It is per PC and untracked, like `omni.orders`.
- **Off:** neither of the above.

### Whose repo it is

- **The owner's own:** the repo has no remotes, or the owner of its `origin` URL (the `<owner>` in `github.com/<owner>/<name>`, over HTTPS or SSH) is the owner's GitHub login.
- **Someone else's:** any other `origin`, including one that isn't on GitHub.
- The per-PC setup records the login. Its source is the builder's call, for example `gh api user` when `gh` is signed in, or else asking. The app shows the recorded login.
- On the laptop on 2026-11-14, with the login `FSopelsa`, this rule makes 22 repos the owner's. The one exception is `US-socmed/us-mobile`, whose origin is `Loamasa/us-mobile`.
- A fork under the owner's account counts as the owner's.

### The session check

This is a new CLI command, run by the user-wide hook (Claude Code) and the user-wide note (Codex).

1. If the folder isn't a git repo, or isn't its repo's main working tree (that is, it's a linked worktree), print nothing.
2. If the repo is on or skipped, print nothing.
3. If it's someone else's, print the one-line note from Goals and stop.
4. Otherwise run `enable(repo, { orders: true })`, then the commit step below.
5. Print one line. For Claude Code, the line goes out as the hook's `systemMessage` plus `additionalContext`, the way the `hook` command does it. For example:
   - "Turned on OmniCodeSpace here and committed its notes. Undo: Turn off in the app, or `omni disable`."
   - If the commit was skipped, the line says why.
   - If `enable` itself throws, for example because a settings file is broken, the line gives its message instead. The check still exits 0.
6. The repo's own catch-up hook starts working from the next session. *(Builder's call: a first visit has no news anyway.)*

### The commit step

This is shared by the session check and the app button.

1. Commit only `AGENTS.md` and `CLAUDE.md`, whichever `enable` changed. Use a short message with `Agent:` and `Why:` trailers.
2. Leave the changes uncommitted, and say why, when any of these holds:
   - either file had uncommitted changes before `enable` ran;
   - HEAD is detached;
   - a merge, rebase or cherry-pick is in progress;
   - `git commit` fails.
3. Never push.

### The per-PC setup

- Adds a `SessionStart` hook to `~/.claude/settings.json`. It merges with the hooks already there and does nothing if the hook is present.
- Appends a short section to `~/.codex/AGENTS.md`, only if it isn't there yet. The section tells Codex to run the check once at the start of a session and to carry on if it fails.
- The app shows this PC's status ("New repos turn on automatically" or a **Set up on this PC** button). The CLI has the same setup as a command.

### The app

- `/repos`, or the repo's summary, gains each repo's state: on, off or skipped.
- It gains three POST routes: turn on, not this one, and turn off. They use the existing `knownRepo` check, the same as other repo routes.
- The buttons sit with each repo in the This PC list. A button's result, including a skipped commit and its reason, is shown in words next to it.

## Left to the builder

- CLI command names, route paths, the exact wording of messages and buttons, and the commit message text.
- Where exactly the state and buttons sit in the This PC list.
- Whether the setup also offers to undo itself. Not required.
- Tests:
  - the check is a no-op when a repo is on, skipped, a linked worktree, or not a repo;
  - the check only prints the note, and changes nothing, in a repo whose origin belongs to someone else;
  - the owner is read correctly from HTTPS and SSH origin URLs;
  - the commit is skipped when the notes files are dirty, and it commits only the notes;
  - a skip survives Turn off;
  - the setup is idempotent for both files.
