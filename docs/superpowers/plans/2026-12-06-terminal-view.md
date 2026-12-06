# Terminal View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start an Interactive run from the Start dialog and use its terminal in the Roster's run panel: watch, type, reload and see the same screen.

**Architecture:** The server starts `claude` or `codex` (no `-p`/`exec`) in a pty from `node-pty`, loaded only when an interactive run starts. An `@xterm/headless` copy of the screen lives on the server, so a new tab or reload gets the screen from its serialize addon, then live output over a second SSE stream. Keys go back by token-guarded POST. Run status, push gate, Stop and records reuse the existing `startRun` path.

**Tech Stack:** Node 24, TypeScript run directly (`node --test`), React 19, `node-pty`, `@xterm/headless` + `@xterm/addon-serialize` (server), `@xterm/xterm` + `@xterm/addon-fit` (page).

**Spec:** `docs/PLAN.md`, section "Terminal view in the page" (no separate design doc). Where this plan differs from that section, it says so as **my call**.

## Global Constraints

- Server listens only on `127.0.0.1`; every write needs the page token (`x-omni-token`), as in `server/api.ts` `write()`.
- Headless runs behave exactly as today. Omni must start and work when `node-pty` is missing or fails to load.
- Interactive Claude Code keeps the push gate (`server/gate.ts`). Interactive Codex keeps the network off (`sandbox_workspace_write.network_access=false`).
- The run ends when Omni's server stops; its branch and folder stay (existing `loadRuns` marks it `stopped`).
- No SSH, no other agents, no lasting terminals.
- Imports use the `.ts` extension. Checks: `npm test` and `npm run check`.
- New dependencies are the five named above, all MIT. Add nothing else.
- Work stays uncommitted for review in IntelliJ (user rule). Ask before creating a branch; name `fel/terminal-view`.

## Review Focus

- `node-pty` fails to load: the run must not leave a worktree or a "running" record behind. Checked by hand in Task 5.
- Typing or resizing a run that has ended or never was interactive: clear error, server stays up. Test in Task 4.
- Resize with `0`, `NaN`, or `100000`: rejected or clamped, never passed to the pty. Test in Task 2.
- Reload mid-run: the screen written so far comes back exactly. Test in Task 2.
- Typing with no or a wrong token: 403, nothing reaches the pty. Test in Task 4.
- Task text starting with `-` must not be read as a flag. Test in Task 3.
- Stop on Windows kills the whole process tree and the run ends `stopped`. Test in Task 3.
- Interactive combined with an order or `readOnly`: refused. Test in Task 3.

---

### Task 1: Gate check, dependencies, and two spikes

Decides whether the plan can go ahead. Stop and tell the user if any check fails.

**Files:**
- Modify: `package.json` (dependencies)
- Modify: `docs/PLAN.md` (the "Windows" bullet of the section: record the result)

**Interfaces:**
- Produces: `node-pty`, `@xterm/headless`, `@xterm/addon-serialize`, `@xterm/xterm`, `@xterm/addon-fit` installed.

- [ ] **Step 1: Install**

Run: `npm install node-pty @xterm/headless @xterm/addon-serialize @xterm/xterm @xterm/addon-fit`
Expected: exits 0 with no `node-gyp` build step on Windows. If it needs Visual Studio build tools, stop and ask the user (the plan's "Windows" hurdle).

- [ ] **Step 2: Check `node-pty` runs on Node 24 here**

Run: `node -e "import('node-pty').then(p=>{const t=p.spawn('cmd.exe',['/c','echo hi'],{});t.onData(d=>process.stdout.write(d));t.onExit(e=>process.exit(e.exitCode))})"`
Expected: prints `hi` and exits 0.

- [ ] **Step 3: Spike A — `--settings` with a file works for interactive Claude Code**

My call: pass the push gate as `--settings <file>` instead of writing `.claude/settings.local.json` into the worktree, so no file lands in the user's folder and no git exclude is needed. In a scratch repo, write a settings file holding the gate hook from `command()` in `server/runs.ts`, start `claude --settings <file>` in a pty, ask it to run `git push`, and confirm the hook fires (the `/runs/ask` request shows). If it does not fire, fall back to `settings.local.json` plus a `.git/info/exclude` entry (found with `git rev-parse --git-path info/exclude`) and tell the user.

- [ ] **Step 4: Spike B — a leading `--` protects the task**

In a scratch repo, run `claude -- "-hello"` and `codex -- "-hello"` in a pty. Expected: both take it as the prompt. If one does not, the plan's Task 3 types the task into the pty after start instead.

- [ ] **Step 5: Record the result**

Replace the "Windows" bullet in the section with what happened (version of `node-pty`, prebuilt or built, Spike A and B results). Leave the diff for review.

---

### Task 2: `server/terminal.ts`, a pty with a server-side screen

**Files:**
- Create: `server/terminal.ts`
- Test: `test/terminal.test.ts`

**Interfaces:**
- Consumes: `node-pty`, `@xterm/headless`, `@xterm/addon-serialize`.
- Produces:
  ```ts
  export type Term = {
    pid: number
    write(data: string): void
    resize(cols: number, rows: number): void   // throws Error('Bad size.') outside 1..500 cols, 1..200 rows, or non-integers
    kill(): void                                // whole process tree; taskkill /T /F on Windows
    snapshot(): Promise<string>                 // escape sequences that redraw the screen, after all output so far is applied
    onData(fn: (chunk: string) => void): () => void   // returns unsubscribe
    onExit(fn: (code: number) => void): void
  }
  export async function openTerminal(bin: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; cols?: number; rows?: number }): Promise<Term>
  ```
  `openTerminal` imports `node-pty` with `await import()` so a missing module only fails here, with the message `Interactive runs need node-pty, which didn't load: <reason>`. Defaults 100x30. Screen scrollback 2000 lines. Output reaches `onData` listeners and the headless screen in the same order.

- [ ] **Step 1: Write the failing tests**

In `test/terminal.test.ts`, using `process.execPath` as the program and small inline scripts (`['-e', '...']`):
- `test('snapshot redraws what was printed')`: script prints `hello\r\n` then waits on stdin; after output arrives, a fresh `snapshot()` contains `hello`.
- `test('typed input reaches the program')`: script echoes stdin back; `write('abc\r')`, expect `onData` text to contain `abc`.
- `test('onExit gives the exit code')`: script `process.exit(3)`; expect `3`.
- `test('resize rejects 0, NaN, 100000 and 1.5')`: each `assert.throws(() => t.resize(...), /Bad size/)`; `resize(80, 24)` does not throw.
- `test('kill ends the program')`: script waits forever; `kill()`, then `onExit` fires.
- `test('a missing node-pty is a clear error')`: call with an exported test hook only if one is needed; otherwise skip this test and cover it in Task 3 with `cmd`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test test/terminal.test.ts`
Expected: FAIL, `Cannot find module '../server/terminal.ts'`.

- [ ] **Step 3: Implement `openTerminal` in `server/terminal.ts`**

Spawn with `node-pty`'s `spawn(bin, args, { name: 'xterm-256color', cols, rows, cwd, env })`. Feed every `onData` chunk to `new Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true })` from `@xterm/headless` and to the listener set. Keep a promise chain so `snapshot()` awaits the last `write(data, callback)` before calling `SerializeAddon.serialize()`. On `kill()` use `taskkill /pid <pid> /T /F` on `win32` (same as `stopRun`), else `process.kill(-pid)` falls back to `pty.kill()`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test test/terminal.test.ts`
Expected: PASS.

---

### Task 3: Interactive runs in `startRun`

**Files:**
- Modify: `server/runs.ts` (`Run`, `Live`, `StartOptions`, `command`, `startRun`, `stopRun`, `removeRun`, new `getTerm`)
- Test: `test/runs.test.ts`

**Interfaces:**
- Consumes: `openTerminal`, `Term` from Task 2.
- Produces:
  - `Run.interactive?: true`
  - `StartOptions.interactive?: boolean`
  - `export function interactiveCommand(tool: Tool, model: string, task: string, extra: AgentArgs & { settingsFile?: string }): [string, string[]]`
  - `export function getTerm(id: unknown): Term` — throws `Error('That run has no terminal.')` (status 404) when not interactive or after a server restart.

Behaviour, all inside the existing `startRun` so validation, worktree, agent file, `after`, records and `onEnd` stay shared:

- `interactiveCommand` for Claude Code: `[claude, ['--permission-mode','acceptEdits','--allowedTools',...commits,'--settings',<file>,...agent flags,...model,'--',task]]`. The settings file is the same gate hook object as `command()` builds, written to `.git/omni/runs/<id>-settings.json` (my call, see Task 1 Spike A; remove it in `removeRun` beside `-agent.json`). Extract the gate object from `command()` so both use one copy. For Codex: `[codexBin(), ['-s','workspace-write','-c','sandbox_workspace_write.network_access=false',...effort,...model,'--',task]]`. Use a final `--` only if Spike B passed; otherwise start without the task and type it in once the pty prints its first output.
- Refuse `interactive` with `order` or `readOnly`: `Error('An interactive run can't carry an order or only read.')`.
- Load the pty module **before** creating the worktree (`await import('./terminal.ts')` inside try). On failure throw its message, so no folder or record is left.
- Replace the `spawn` and `createInterface` block with `openTerminal(...)` when interactive. Store the `Term` on `Live.term`. `onData` only updates `quietSince`/`warned`. Add the note line `Interactive run: type in the terminal. Its output isn't kept in this log.`
- Move the body of `child.on('close', …)` into `async function finish(live, code, stderr)` so the pty's `onExit` and the child's `close` both call it. `stopRun` uses `live.term?.kill()` when there is one. The bill note stays.
- `Live.term` stays after the run ends so a reload shows the last screen; `removeRun` and server restart drop it.

- [ ] **Step 1: Write the failing tests** (in `test/runs.test.ts`, following the file's existing `cmd`-override style, with `process.execPath` scripts as the "agent")
- `test('an interactive run shows as running, takes typed text and ends finished')`: `startRun(repo, { tool: 'Claude Code', task: 'x', interactive: true }, api, [process.execPath, ['-e', 'process.stdin.on("data",d=>{process.stdout.write(d);process.exit(0)})']])`; `getTerm(run.id).write('hi\r')`; wait for `status: 'finished'`; `run.interactive === true`.
- `test('interactive refuses an order or readOnly')`: both throw `/can't carry an order/`.
- `test('Stop ends an interactive run as stopped')`: script waits forever; `stopRun(id)`; status becomes `stopped`.
- `test('interactiveCommand puts the task after --')`: for both tools, the last two args are `--` and a task of `-rf x`; the Claude args include `--settings`.
- A pty that won't load has no automated test (it would need a test-only hook in the product). Check it by hand in Task 5, Step 5.8.
- `test('getTerm on a headless run throws')`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test test/runs.test.ts`
Expected: FAIL on the new tests only.

- [ ] **Step 3: Implement the changes above in `server/runs.ts`.**

- [ ] **Step 4: Run to verify they pass**

Run: `node --test test/runs.test.ts && npm run check`
Expected: PASS, no type errors. Existing headless tests still pass unchanged.

---

### Task 4: API — terminal stream, typing, resize

**Files:**
- Modify: `server/api.ts` (`api()`, `write()`)
- Test: `test/api.test.ts`

**Interfaces:**
- Consumes: `getTerm`, `Term` from Task 3 and 2.
- Produces:
  - `GET /api/runs/terminal?id=<id>` — SSE. First message `{"screen": "<serialized>"}`, then `{"out": "<chunk>"}` per chunk. Unsubscribes on request close. 404 JSON error when the run has no terminal.
  - `POST /api/runs/type` body `{ id, data }` — writes to the pty. `data` must be a string up to 10,000 characters, else 400. 400 `That run has ended.` unless `status` is `running` or `waiting`. Needs the token.
  - `POST /api/runs/resize` body `{ id, cols, rows }` — calls `Term.resize`; 400 `Bad size.` on bad values. Needs the token.
  - `POST /api/runs` also passes `interactive: body.interactive === true`.

- [ ] **Step 1: Write the failing tests** (in `test/api.test.ts`, in its existing style)
- `type without a token is 403`, with a token and a headless run id is 404 `That run has no terminal.`
- `type to an ended interactive run is 400 That run has ended.`
- `type with data over 10,000 characters is 400`
- `resize with cols 0 is 400 Bad size.`
- `the terminal stream starts with the screen, then output`: start an interactive run whose script prints `ready`, open the stream, expect the first event's `screen` to contain `ready` (read events with `fetch` and a stream reader; abort after the first two).
- `POST /api/runs with interactive true starts an interactive run`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test test/api.test.ts`
Expected: FAIL on the new tests only.

- [ ] **Step 3: Implement the routes**

Reuse the SSE headers and the `req.on('close', …)` pattern of `stream()`. The `/runs/terminal` branch sits beside `/runs/events` in `api()`. Writes go through the existing token check in `write()`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test test/api.test.ts && npm run check`
Expected: PASS.

---

### Task 5: Page — Interactive choice and the terminal panel

**Files:**
- Create: `src/Terminal.tsx`
- Modify: `src/Runs.tsx` (`StartDialog`, `RunPanel`), `src/index.css` (import `@xterm/xterm/css/xterm.css`, or import it in `Terminal.tsx`)
- Test: `test/run-actions.test.ts` is for logic only; keep component logic out of the page where a test can reach it (see Step 1).

**Interfaces:**
- Consumes: `/api/runs/terminal`, `/api/runs/type`, `/api/runs/resize` from Task 4; `post` from `src/ui.tsx`; the `Run` type, which gains `interactive?: true` (in `src/` types where `Run` is declared).
- Produces: `export function RunTerminal({ run }: { run: Run })`.

Behaviour:
- `StartDialog`: a checkbox **Interactive** (label: "Interactive: you type to the agent in a terminal"). Hidden when `order` or `after`'s read-only Check is in play (the dialog's own cases: show it for a plain start and for an agent start). Sent as `interactive` in the `/api/runs` body.
- `RunPanel`: when `run.interactive`, render `<RunTerminal run={run}/>` in place of the **Run log** `<details>`; keep the lamp, Stop, Allow push and the review/report sections. A run that ended keeps its last screen in the terminal, read-only.
- `RunTerminal`: creates an `@xterm/xterm` `Terminal` with the `FitAddon`, opens the SSE stream, writes `screen` then each `out`. Keys: `term.onData` → `post('/api/runs/type', {id, data})`, queued so keystrokes arrive in order (a promise chain). `ResizeObserver` → `fit()` then `post('/api/runs/resize')`, debounced 150 ms. Disposes the stream and terminal on unmount. When the stream gives a 404 (server restarted), show "This screen isn't kept after the server restarts. The branch and folder are still there." Colors come from the existing theme tokens (`--color-ink`, `--color-sheet`) read once at open. The terminal region has `aria-label="Agent terminal"`.

**Resizable panel (added by the user):** the run panel width is no longer fixed at 440px.
- `src/panel-width.ts`: `export const PANEL_MIN = 360`, `export function clampPanel(width: number, viewport: number): number` (rounds, keeps the width between `PANEL_MIN` and `viewport - 320`, and returns `PANEL_MIN` for a non-finite width), and `export function usePanelWidth(): [number, (w: number) => void]` which keeps the width in `localStorage` key `omni.runPanelWidth`, default 440.
- `src/Roster.tsx:104` and `src/Reports.tsx:89` replace the literal `440px` with the stored width, set as the inline style `gridTemplateColumns` at the `lg` (Roster) and `xl` (Reports) breakpoints, e.g. through a CSS variable `--run-w` on the grid and `lg:grid-cols-[minmax(0,1fr)_var(--run-w)]`.
- `RunPanel` gets a drag handle on its left edge: `role="separator"`, `aria-orientation="vertical"`, `aria-valuenow`, focusable; pointer drag (pointer capture) changes the width live; Left/Right arrows change it by 24px; double-click resets to 440. Hidden below the breakpoint where the panel is stacked under the list.
- The terminal refits after each width change (the existing `ResizeObserver` covers it).

- [ ] **Step 1: Write the failing tests for the two pieces of logic**

`test/panel-width.test.ts`: `test('clampPanel keeps the width inside the limits')` (`clampPanel(100, 1400) === 360`, `clampPanel(5000, 1400) === 1080`, `clampPanel(500.4, 1400) === 500`, `clampPanel(NaN, 1400) === 360`).

Put the key queue in `src/run-actions.ts` as `export function keyQueue(send: (data: string) => Promise<unknown>): (data: string) => void` that sends strictly in order, one at a time, and keeps going after a failed send. Test in `test/run-actions.test.ts`: `test('keys are sent in order even when an earlier send is slow')` and `test('a failed send does not stop later keys')`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test test/run-actions.test.ts`
Expected: FAIL, `keyQueue` not defined.

- [ ] **Step 3: Implement `keyQueue`, `RunTerminal`, and the two edits in `src/Runs.tsx`.**

- [ ] **Step 4: Run tests and the type check**

Run: `npm test && npm run check`
Expected: PASS.

- [ ] **Step 5: Check it in the browser (Playwright), against a scratch repo**

Run `npm run dev`, then in the page: start an interactive Claude Code run with the task "say hi and wait". Verify, with the browser tools:
1. The terminal shows Claude Code's screen; type a follow-up and see the reply.
2. Reload the page: the same screen returns.
3. Ask it to run `git push`: the run goes to waiting and **Allow push** appears; **Refuse** blocks it.
4. Stop ends the run as stopped; the terminal keeps the last screen.
5. Open a second tab on the same run: both show the output.
6. Start the same with Codex; confirm it cannot reach the network.
7. Panel at 390px and 768px: no horizontal scroll of the page. At 1400px: drag the handle wider and narrower, use the arrow keys, double-click to reset, reload to see the width kept, and confirm the terminal refits each time.
8. Rename `node_modules/node-pty` temporarily: Omni starts, headless runs work, and the Interactive start shows the clear error with no new worktree. Rename it back.

- [ ] **Step 6: Update the docs**

`docs/PLAN.md`: mark the section built, with what was checked. `TODO.md`: tick the terminal view line and add anything found. `README.md`: one line under features if it lists run options. Leave everything uncommitted for review.

---

## Self-review notes

- **Coverage:** Interactive choice (Task 5), terminal in panel (5), node-pty + headless screen (2), SSE out and POST in (4), reload redraw (2, 5), lamps unchanged (3), push gate (1, 3, 5), Codex network off (3), run ends with server (3), token (4), lazy load (2, 3, 5), done-when (5 Step 5).
- **Not covered, on purpose:** WebSocket (switch only if typing feels slow), terminal history after a restart, a wider panel for the terminal.
- **Types:** `Term`, `getTerm`, `interactiveCommand`, `keyQueue`, `RunTerminal` are named the same wherever used.
