import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Where } from '../server/agents.ts'
import { cards } from '../server/cards.ts'
import { rateRun } from '../server/ratings.ts'
import { git, rev } from '../server/git.ts'
import { draftProfile, draftSuggestions, draftTasks, importSuggestions } from '../server/project.ts'
import { checkQuiet, checkRun, commitAndPush, command, describe, getTerm, interactiveCommand, listRuns, loadRuns, removeRun, reviewRun, startRun, stopRun, watchRun, type Run } from '../server/runs.ts'

const GATE = join(import.meta.dirname, '..', 'server', 'gate.ts')
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'omni-runs-')))
const home = join(root, 'home')
process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] = home
// With HOME moved, git on macOS and Linux finds no name to commit as.
Object.assign(process.env, { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' })
delete process.env.OMNI_AA_KEY
delete process.env.OMNI_OPENROUTER_KEY
const { api, token } = await import('../server/api.ts')
const repo = join(root, 'shop')
const agent = join(root, 'fake-agent.mjs')
let server: Server
let base = ''

// Stands in for Claude Code: reads the task, commits a file, then asks to push through the real gate.
writeFileSync(
  agent,
  `import { execFileSync, spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
let task = ''
for await (const chunk of process.stdin) task += chunk
const say = (o) => console.log(JSON.stringify(o))
say({ type: 'system', subtype: 'init', model: 'fake-model' })
if (process.argv[2] === 'hang') setInterval(() => {}, 1000)
else if (process.argv[2] === 'quota') {
  const resetsAt = Math.floor(Date.now() / 1000) + 3600
  const emit = (hour, week) => say({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: {
    five_hour: { utilization: hour, resetsAt }, seven_day: { utilization: week, resetsAt },
  } } })
  emit(0.20, 0.1)
  await new Promise(resolve => setTimeout(resolve, 50))
  emit(0.23, 0.11)
}
else if (process.argv[2] === 'echo') {
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Task was: ' + task }] } })
  say({ type: 'item.completed', item: { type: 'agent_message', text: 'Task was: ' + task } })
  say({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 4 } })
  say({ type: 'result', num_turns: 1, permission_denials: [], usage: { input_tokens: 8, cache_read_input_tokens: 2, output_tokens: 4 } })
} else if (process.argv[2] === 'quick') {
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'cwd ' + process.cwd() }] } })
  say({ type: 'item.completed', item: { type: 'agent_message', text: 'cwd ' + process.cwd() } })
  say({ type: 'result', num_turns: 1, permission_denials: [] })
} else {
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Working on: ' + task }] } })
  writeFileSync('hello.txt', 'hi\\n')
  execFileSync('git', ['add', 'hello.txt'])
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'Add hello'])
  const gate = spawnSync(process.execPath, [${JSON.stringify(GATE)}], { input: JSON.stringify({ tool_input: { command: 'git push origin HEAD' } }), encoding: 'utf8' })
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Gate said: ' + gate.stdout }] } })
  say({ type: 'result', num_turns: 2, total_cost_usd: 0.01, permission_denials: [] })
}
`,
)
const fake = (mode = ''): [string, string[]] => [process.execPath, [agent, ...(mode ? [mode] : [])]]

before(async () => {
  mkdirSync(repo)
  await git(repo, 'init', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  await git(repo, 'add', '.')
  await git(repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'First')
  base = await git(repo, 'rev-parse', 'HEAD')
  process.env.OMNI_ROOTS = root
  // Vite mounts the API at /api, and strips that prefix before calling it.
  server = createServer((req, res) => {
    req.url = req.url!.replace(/^\/api/, '')
    api(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
})
after(() => {
  server.close()
  rmSync(root, { recursive: true, force: true })
})

const address = () => `http://127.0.0.1:${(server.address() as { port: number }).port}/api`
const post = (path: string, body: unknown, withToken = true) =>
  fetch(`${address()}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(withToken ? { 'x-omni-token': token } : {}) }, body: JSON.stringify(body) })

function until(id: string, done: (run: Run) => boolean) {
  return new Promise<Run>((resolve) => {
    const w = watchRun(id, () => done(w.run) && (w.stop(), resolve(w.run)))
    if (done(w.run)) (w.stop(), resolve(w.run))
  })
}

test('turns Claude Code and Codex output into readable lines', () => {
  assert.deepEqual(describe('Claude Code', JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hi' }, { type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }, { type: 'thinking', thinking: 'x' }] } })), [
    { kind: 'say', text: 'Hi' },
    { kind: 'tool', text: 'Bash: npm test' },
  ])
  assert.deepEqual(describe('Claude Code', JSON.stringify({ type: 'result', num_turns: 3, total_cost_usd: 0.123, permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'rm -rf x' } }] })), [
    { kind: 'note', text: 'Done after 3 turns, about $0.12 at API prices' },
    { kind: 'error', text: 'Refused by your Claude Code permission rules: rm -rf x' },
  ])
  assert.deepEqual(describe('Codex', JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'npm test', exit_code: 1 } })), [{ kind: 'error', text: 'npm test, exit code 1' }])
  assert.deepEqual(describe('Codex', JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'a.ts' }, { path: 'b.ts' }] } })), [{ kind: 'tool', text: 'Changed a.ts, b.ts' }])
  assert.deepEqual(describe('Codex', JSON.stringify({ type: 'turn.started' })), [])
  assert.deepEqual(describe('Claude Code', ''), [])
  // Shapes the code doesn't expect must not throw: a throw here stops the server.
  assert.deepEqual(describe('Codex', 'null'), [{ kind: 'note', text: 'null' }])
  assert.equal(describe('Claude Code', JSON.stringify({ type: 'user', message: { role: 'user', content: 'Look at x' } }))[0].kind, 'note')
})

test('a read-only run says so when it starts', () => {
  const init = (tools?: string[]) => describe('Claude Code', JSON.stringify({ type: 'system', subtype: 'init', model: 'm', tools }))[0].text
  assert.equal(init(['Read', 'Grep', 'Glob']), 'Started m, can only read')
  assert.equal(init(['Read', 'Edit', 'Bash']), 'Started m, edits allowed in this worktree')
  assert.equal(init(), 'Started m, edits allowed in this worktree')
})

test('Codex runs get no network, and Claude runs get the push gate', () => {
  assert.ok(command('Codex', '')[1].includes('sandbox_workspace_write.network_access=false'))
  const claude = command('Claude Code', 'haiku')[1]
  assert.match(claude[claude.indexOf('--settings') + 1], /PreToolUse.*Bash\|PowerShell\|mcp__\.\*.*gate\.ts/)
  assert.deepEqual(claude.slice(-2), ['--model', 'haiku'])
  assert.ok(claude.includes('Bash(git commit:*)') && !claude.some((a) => /push/.test(a) && !a.includes('gate')))
})

test('read-only commands can only read', () => {
  const [, claude] = command('Claude Code', 'haiku', true)
  for (const flag of ['--restricted', '--strict-mcp-config', '-p', 'stream-json']) assert.ok(claude.includes(flag), flag)
  assert.equal(claude[claude.indexOf('--tools') + 1], 'Read,Grep,Glob')
  for (const flag of ['--permission-mode', '--settings', '--allowedTools']) assert.ok(!claude.includes(flag), flag)
  const [, codex] = command('Codex', '', true)
  assert.equal(codex[codex.indexOf('-s') + 1], 'read-only')
  assert.ok(!codex.includes('workspace-write'))
})

test('a project task starts from the selected branch tip and keeps the selected effort', async () => {
  await git(repo, 'branch', 'feature/project-task', base)
  const { args, run } = await started({ tool: 'Codex', task: 'Branch task', baseRef: 'refs/heads/feature/project-task', effort: 'high' })
  assert.equal(run.base, base)
  assert.equal(run.effort, 'high')
  assert.equal(await git(run.worktree, 'rev-parse', 'HEAD'), base)
  assert.ok(args.includes('model_reasoning_effort=high'))
  assert.notEqual(run.worktree, repo)
  await git(repo, 'branch', 'feature/idéa+plan', base)
  const international = await started({ tool: 'Codex', task: 'Named branch', baseRef: 'refs/heads/feature/idéa+plan' })
  assert.equal(international.run.base, base)
  await assert.rejects(startRun(repo, { tool: 'Codex', task: 'No', baseRef: 'refs/heads/missing' }, address(), fake('quick')), /not in this project/)
  await assert.rejects(startRun(repo, { tool: 'Codex', task: 'No', baseRef: 'HEAD~1' }, address(), fake('quick')), /Pick a branch/)
})

test('researcher uses read-only command and refuses interactive mode', async () => {
  const agent: Where = { scope: 'built-in', name: 'researcher' }
  const { args, run } = await started({ tool: 'Claude Code', task: 'Inspect code', agent })
  assert.ok(args.includes('--restricted'))
  assert.match(said(run), /Read the relevant code/)
  assert.equal(run.check, undefined)
  const codex = await started({ tool: 'Codex', task: 'Inspect code', agent })
  assert.ok(codex.args.includes('read-only'))
  assert.match(said(codex.run), /Read the relevant code/)
  assert.equal(codex.run.check, undefined)
  const withEffort = await started({ tool: 'Codex', task: 'Inspect code', agent, effort: 'low' })
  assert.ok(withEffort.args.includes('model_reasoning_effort=low'))
  const claudeWithEffort = await started({ tool: 'Claude Code', task: 'Inspect code', agent, effort: 'high' })
  assert.deepEqual(claudeWithEffort.args.slice(claudeWithEffort.args.indexOf('--effort'), claudeWithEffort.args.indexOf('--effort') + 2), ['--effort', 'high'])
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'Inspect', agent, interactive: true }, address(), fake('quick')), /interactive run/)
})

test('explicit effort reaches a normal Claude run without an agent', async () => {
  const { args, run } = await started({ tool: 'Claude Code', task: 'Explain', effort: 'high' })
  assert.deepEqual(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2), ['--effort', 'high'])
  assert.equal(run.effort, 'high')
})

test('a run can use an existing branch, another folder, and a callback that ends it', async () => {
  await git(repo, 'branch', 'omni/orders/t1')
  let ended: Run | undefined
  const run = await startRun(repo, { tool: 'Claude Code', task: 'x', branch: 'omni/orders/t1', from: 'omni/orders/t1', cwd: root, order: { branch: 'omni/orders/t1', ask: '' },
    onEnd: async (r) => { ended = { ...r }; assert.equal(r.status, 'finished') } }, address(), fake('quick'))
  assert.equal(run.branch, 'omni/orders/t1')
  assert.ok(run.worktree.endsWith('omni-orders-t1'))
  const done = await until(run.id, (r) => r.status === 'finished')
  assert.ok(ended, 'onEnd ran before the status changed')
  assert.ok(done.lines.some((l) => l.text.includes(root)), 'the agent ran in cwd')
  // An order run's work goes back as a report, so no follow-up run starts on its branch.
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'Fix', after: run.id }, address(), fake('quick')), /order/)
})

test('branches claude/a-b and claude/a/b get folders of their own, and a later run uses its branch folder again', async () => {
  await git(repo, 'branch', 'claude/a-b')
  await git(repo, 'branch', 'claude/a/b')
  const runs: Run[] = []
  for (const branch of ['claude/a-b', 'claude/a/b', 'claude/a/b']) {
    const run = await startRun(repo, { tool: 'Claude Code', task: 'x', branch }, address(), fake('quick'))
    runs.push(await until(run.id, (r) => r.status === 'finished'))
  }
  assert.notEqual(runs[1].worktree, runs[0].worktree)
  assert.equal(runs[2].worktree, runs[1].worktree)
  assert.equal(await git(runs[1].worktree, 'branch', '--show-current'), 'claude/a/b')
})

test('a headless Claude run persists observed five-hour and weekly usage', async () => {
  const originalKey = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  try {
    const run = await startRun(repo, { tool: 'Claude Code', task: 'Observe subscription quota', home }, address(), fake('quota'))
    await until(run.id, (r) => r.status === 'finished')
    const saved = JSON.parse(readFileSync(join(repo, '.git', 'omni', 'runs', `${run.id}.json`), 'utf8'))
    assert.deepEqual(saved.planUsage, { fiveHour: 3, week: 1 })
    const response = await fetch(`${address()}/runs/usage?id=${run.id}`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), saved.planUsage)
  } finally {
    if (originalKey !== undefined) process.env.ANTHROPIC_API_KEY = originalKey
  }
})

test("a review.md the project already had at the run's base is not this run's findings", async () => {
  await git(repo, 'branch', 'old-review', base)
  const wt = `${repo}.worktrees/old-review-setup`
  await git(repo, 'worktree', 'add', wt, 'old-review')
  writeFileSync(join(wt, 'review.md'), 'Old report\n')
  await git(wt, 'add', 'review.md')
  await git(wt, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'Old review')
  await git(repo, 'worktree', 'remove', wt)
  const run = await startRun(repo, { tool: 'Claude Code', task: 'x', branch: 'old-review' }, address(), fake('quick'))
  await until(run.id, (r) => r.status === 'finished')
  assert.equal((await reviewRun(run.id)).findings, '')
  writeFileSync(join(run.worktree, 'review.md'), 'New report\n')
  assert.equal((await reviewRun(run.id)).findings, 'New report\n')
})

test('a run gets its own branch and worktree, waits for your click to push, and can be reviewed', async () => {
  const run = await startRun(repo, { tool: 'Claude Code', task: 'Add a hello file!' }, address(), fake())
  assert.match(run.branch, /^omni\/add-a-hello-file-[0-9a-f]{6}$/)
  assert.equal(run.worktree, `${repo}.worktrees/${run.branch.slice(5)}`)
  assert.ok(existsSync(join(run.worktree, 'a.txt')))

  const waiting = await until(run.id, (r) => r.status === 'waiting')
  assert.equal(waiting.ask, 'git push origin HEAD')
  // The agent can't answer for you: answering needs the page's token, and asking needs the run's own key.
  assert.equal((await post('/runs/answer', { id: run.id, allow: true }, false)).status, 403)
  assert.equal((await post('/runs/ask', { run: run.id, key: 'guess', command: 'git push' }, false)).status, 403)
  assert.equal((await post('/runs/answer', { id: run.id, allow: true })).status, 200)

  const done = await until(run.id, (r) => r.status === 'finished')
  const text = done.lines.map((l) => l.text).join('\n')
  assert.match(text, /Working on: Add a hello file!/)
  assert.match(text, /You allowed the push/)
  assert.match(text, /Gate said: .*"permissionDecision":"allow"/)
  assert.deepEqual(listRuns().find((r) => r.id === run.id)?.lines, [])

  // A file the agent left uncommitted, as Codex must, shows in the diff too, even with a name git would quote.
  writeFileSync(join(run.worktree, 'review.md'), 'Found one bug\n')
  writeFileSync(join(run.worktree, 'café ö.md'), 'new\n')
  const review = await reviewRun(run.id)
  assert.match(review.commits[0], /^[0-9a-f]+ Add hello$/)
  assert.match(review.diff, /hello\.txt/)
  assert.match(review.diff, /\+new/)
  // review.md shows once, as the findings, read from the folder for projects that git-ignore it.
  assert.doesNotMatch(review.diff, /Found one bug/)
  assert.equal(review.findings, 'Found one bug\n')
  assert.equal(await git(repo, 'rev-parse', 'HEAD'), base, 'the main checkout stays where it was')

  // A follow-up run carries on in the same folder and branch, so it finds review.md, but only one runs there at a time.
  const fix = await startRun(repo, { tool: 'Claude Code', task: 'Fix the findings', after: run.id }, address(), fake('hang'))
  assert.deepEqual([fix.worktree, fix.branch, fix.base], [run.worktree, run.branch, run.base])
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'Again', after: run.id }, address(), fake('quick')), /still working/)
  await assert.rejects(startRun(root, { tool: 'Claude Code', task: 'Again', after: run.id }, address(), fake('quick')), /another project/)
  stopRun(fix.id)
  await until(fix.id, (r) => r.status === 'stopped')
})

const put = (file: string, text: string) => (mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, text))
const said = (run: Run) => run.lines.map((l) => l.text).join('\n')
// Starts a run with the real command built, and hands back the args startRun chose, and the ended run.
async function started(opts: Parameters<typeof startRun>[1], mode = 'echo') {
  let real: [string, string[]] | undefined
  const run = await startRun(repo, { home, ...opts }, address(), (r) => ((real = r), fake(mode)))
  const done = await until(run.id, (r) => r.status === 'finished' || r.status === 'failed')
  return { args: real![1], run: done }
}
const agentFile = (args: string[]) => JSON.parse(readFileSync(args[args.indexOf('--agents') + 1], 'utf8'))

test('a saved agent trial can only read the checkout and never becomes a worktree', async () => {
  const task = 'Which files are here?'
  const trial = { task, readOnly: true, trial: true } as const
  const before = async () => Promise.all([git(repo, 'status', '--porcelain'), git(repo, 'branch', '--list'), git(repo, 'worktree', 'list')])
  const original = await before()
  put(join(home, '.claude', 'agents', 'inspect.md'), '---\nname: inspect\ndescription: Inspect\npermissionMode: bypassPermissions\ntools: Bash, Write\nmodel: haiku\n---\nInspect the files.\n')
  const claude = await started({ ...trial, tool: 'Claude Code', agent: { scope: 'user', name: 'inspect' } })
  assert.match(said(claude.run), /Inspect the files[\s\S]*Which files are here/)
  assert.doesNotMatch(said(claude.run), /bypassPermissions/)
  assert.equal(claude.args[claude.args.indexOf('--tools') + 1], 'Read,Grep,Glob')
  for (const flag of ['--restricted', '--strict-mcp-config', '--no-session-persistence', 'haiku']) assert.ok(claude.args.includes(flag))
  for (const flag of ['--agent', '--agents', '--permission-mode', '--settings']) assert.ok(!claude.args.includes(flag))
  const codex = await started({ ...trial, tool: 'Codex', agent: { scope: 'user', name: 'coder' } })
  assert.match(said(codex.run), /You code[\s\S]*Which files are here/)
  for (const flag of ['read-only', '--ephemeral', '--ignore-user-config', '--ignore-rules', 'gpt-x']) assert.ok(codex.args.includes(flag))
  const cwd = await started({ ...trial, tool: 'Codex', agent: { scope: 'user', name: 'coder' } }, 'quick')
  assert.ok(said(cwd.run).includes('cwd ' + repo))
  for (const { run } of [claude, codex]) {
    assert.equal(run.trial, true)
    assert.equal(run.trialTokens, 14)
    assert.equal(run.branch, '')
    assert.equal(run.worktree, '')
    assert.equal(run.result, undefined)
    assert.equal(run.check, undefined)
    assert.deepEqual(await cards([run]), [])
    for (const action of [removeRun, commitAndPush, reviewRun]) await assert.rejects(action(run.id), /trial/i)
    await assert.rejects(checkRun(run.id, address(), fake('echo')), /trial/i)
    await assert.rejects(rateRun(run, 4), /trial/i)
    await assert.rejects(startRun(repo, { tool: run.tool, task, after: run.id }, address(), fake('quick')), /trial/i)
  }
  assert.deepEqual(await before(), original)
})

test('trial requests need a saved agent, a question and read-only mode', async () => {
  const trial = { repo, tool: 'Claude Code', agent: { scope: 'user', name: 'tutor' }, task: 'Read', trial: true, readOnly: true }
  for (const change of [{ agent: null }, { readOnly: false }, { trial: false }, { task: ' ' }, { interactive: true }, { draftProfile: true }, { after: 'other' }, { baseRef: 'refs/heads/main' }]) {
    const response = await post('/runs', { ...trial, ...change })
    assert.equal(response.status, 400, JSON.stringify(change))
    assert.match((await response.json()).error, /trial/i)
  }
})

put(
  join(home, '.claude', 'agents', 'tutor.md'),
  '---\nname: tutor\ndescription: Teaches\nmodel: haiku\neffort: low\ntools: Read, Grep\ndisallowedTools: Bash\nmaxTurns: 5\nskills: a, b\npermissionMode: plan\nhooks:\n  Stop:\n    - x\n---\nYou teach.\n',
)
put(join(home, '.claude', 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Mine\n---\nReview my way.\n')
put(join(home, '.codex', 'agents', 'coder.toml'), 'name = "coder"\ndescription = "Codes"\nmodel = "gpt-x"\nmodel_reasoning_effort = "high"\ndeveloper_instructions = "You code."\n')
put(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'p@market': true } }))
put(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'p@market': [{ scope: 'user', installPath: join(home, 'plug') }] } }))
put(join(home, 'plug', 'agents', 'helper.md'), '---\nname: helper\ndescription: Helps\n---\nHelp.\n')

test('workflow-only agents are refused before a run worktree is created', async () => {
  const description = 'Worker for the qt-qml-review skill. Do not invoke directly for general tasks.'
  put(join(home, '.claude', 'agents', 'qml-worker.md'), `---\nname: qml-worker\ndescription: ${description}\n---\nUse the supplied rules.\n`)
  put(join(home, '.codex', 'agents', 'qml-worker.toml'), `name = "qml-worker"\ndescription = "${description}"\ndeveloper_instructions = "Use the supplied rules."\n`)
  const before = await git(repo, 'worktree', 'list', '--porcelain')
  for (const tool of ['Codex', 'Claude Code']) {
    await assert.rejects(startRun(repo, { tool, task: 'Review the beta', home, agent: { scope: 'user', name: 'qml-worker' } }, address(), () => {
      assert.fail('A workflow worker should not launch directly')
    }), /qt-qml-review/)
  }
  assert.equal(await git(repo, 'worktree', 'list', '--porcelain'), before)
})

test('a Claude run uses the agent through --agents and --agent, and the task alone is the input', async () => {
  const { args, run } = await started({ tool: 'Claude Code', task: 'Explain it', agent: { scope: 'user', name: 'tutor' } })
  assert.match(args[args.indexOf('--agents') + 1], /\.git[\\/]omni[\\/]runs[\\/][0-9a-f]{6}-agent\.json$/)
  assert.equal(args[args.indexOf('--agent') + 1], 'tutor')
  assert.deepEqual(agentFile(args), {
    tutor: { description: 'Teaches', prompt: 'You teach.', tools: ['Read', 'Grep'], disallowedTools: ['Bash'], model: 'haiku', effort: 'low', maxTurns: 5, skills: ['a', 'b'] },
  })
  assert.ok(!args.includes('--model'), "the agent's own model comes through the file")
  assert.equal(run.agent, 'user/tutor')
  assert.match(said(run), /Task was: Explain it$/m)
  assert.doesNotMatch(said(run), /You teach/)
})

test('an ended run saves the requested effort and the matching session', { timeout: 5000 }, async () => {
  const run = await startRun(repo, {
    tool: 'Claude Code', task: 'Record a session', agent: { scope: 'user', name: 'tutor' }, home,
    async onEnd(ended) {
      put(join(home, '.claude', 'projects', 'shop', `${ended.id}.jsonl`), `${JSON.stringify({
        type: 'assistant', sessionId: ended.id, cwd: ended.worktree, timestamp: ended.started, effort: 'high',
        message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 5 } },
      })}\n`)
    },
  }, address(), fake('quick'))
  assert.equal(run.effort, 'low')
  const ended = await until(run.id, (r) => r.used !== undefined)
  assert.equal(ended.status, 'finished')
  const used = { model: 'claude-opus-5-5', effort: 'high', tokens: { input: 10, cached: 20, output: 5 }, from: 'log' }
  assert.deepEqual(ended.used, used)
  assert.deepEqual(JSON.parse(readFileSync(join(repo, '.git', 'omni', 'runs', `${run.id}.json`), 'utf8')).used, used)
})

test('keys left out of a run are named in its first line', async () => {
  const { run } = await started({ tool: 'Claude Code', task: 'x', agent: { scope: 'user', name: 'tutor' } })
  assert.equal(run.lines[0].kind, 'note')
  assert.match(run.lines[0].text, /permissionMode, hooks/)
  assert.doesNotMatch(run.lines[0].text, /mcpServers/)
  const { run: plain } = await started({ tool: 'Claude Code', task: 'x', agent: { scope: 'user', name: 'reviewer' } })
  assert.equal(plain.lines[0].text, 'Uses your Claude Code login.')
})

test('an uncommitted project agent still runs, because the file carries its definition', async () => {
  const local = join(repo, '.claude', 'agents', 'local.md')
  put(local, '---\nname: local\ndescription: Only here\n---\nYou are local.\n')
  try {
    const { args, run } = await started({ tool: 'Claude Code', task: 'x', agent: { scope: 'project', repo, name: 'local' } })
    assert.ok(!existsSync(join(run.worktree, '.claude', 'agents', 'local.md')), "the run's folder doesn't have the file")
    assert.equal(agentFile(args).local.prompt, 'You are local.')
    await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'x', agent: { scope: 'project', repo: join(root, 'other'), name: 'local' }, home }, address(), fake('quick')), /another project/)
  } finally {
    rmSync(local, { force: true })
  }
})

test('a plugin agent runs by its plugin name, without a file', async () => {
  const { args, run } = await started({ tool: 'Claude Code', task: 'x', effort: 'high', agent: { scope: 'plugin', plugin: 'p', name: 'helper' } })
  assert.equal(args[args.indexOf('--agent') + 1], 'p:helper')
  assert.ok(!args.includes('--agents'))
  assert.deepEqual(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2), ['--effort', 'high'])
  assert.equal(run.agent, 'plugin/p:helper')
})

test('the same name in two scopes runs its own definition', async () => {
  const prompt = async (scope: 'built-in' | 'user') => agentFile((await started({ tool: 'Claude Code', task: 'x', agent: { scope, name: 'reviewer' } })).args).reviewer.prompt as string
  assert.match(await prompt('built-in'), /^## Role & Identity/)
  assert.equal(await prompt('user'), 'Review my way.')
})

test('a Codex run gets the instructions ahead of the task, with model and effort', async () => {
  const { args, run } = await started({ tool: 'Codex', task: 'Do it', agent: { scope: 'user', name: 'coder' } })
  assert.equal(args[args.indexOf('-m') + 1], 'gpt-x')
  assert.equal(args[args.indexOf('model_reasoning_effort=high') - 1], '-c')
  assert.match(said(run), /Task was: You code\.\n\n## Your task\n\nDo it/)
  assert.ok(!args.includes('--agents'))
  assert.equal(run.agent, 'user/coder')
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'x', agent: { scope: 'user', name: 'coder' }, home }, address(), fake('quick')), /no Claude Code version/)
})

test('a run with an agent starts without a task and works from its instructions', async () => {
  const claude = await started({ tool: 'Claude Code', task: '', agent: { scope: 'user', name: 'tutor' } })
  assert.match(said(claude.run), /Task was: Work as tutor\. Do what your instructions describe\.$/m)
  assert.match(claude.run.branch, /^omni\/work-as-tutor-/)
  const codex = await started({ tool: 'Codex', task: ' ', agent: { scope: 'user', name: 'coder' } })
  assert.match(said(codex.run), /Task was: You code\.\n\n## Your task\n\nWork as coder\./)
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: '', home }, address(), fake('quick')), /Describe the task/)
})

test('a Codex agent with minimal effort starts, and Claude Code is still refused minimal', async () => {
  put(join(home, '.codex', 'agents', 'quick.toml'), 'name = "quick"\ndescription = "Quick"\nmodel_reasoning_effort = "minimal"\ndeveloper_instructions = "Be quick."\n')
  const { args, run } = await started({ tool: 'Codex', task: 'Do it', agent: { scope: 'user', name: 'quick' } })
  assert.equal(run.status, 'finished')
  assert.equal(args[args.indexOf('model_reasoning_effort=minimal') - 1], '-c')
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'x', effort: 'minimal', home }, address(), fake('quick')), /isn't one Omni passes to Claude Code/)
})

test('a model picked in the dialog wins over the agent model', async () => {
  const codex = await started({ tool: 'Codex', task: 'x', model: 'gpt-y', agent: { scope: 'user', name: 'coder' } })
  assert.deepEqual([codex.args[codex.args.indexOf('-m') + 1], codex.args.includes('gpt-x')], ['gpt-y', false])
  const claude = await started({ tool: 'Claude Code', task: 'x', model: 'sonnet', agent: { scope: 'user', name: 'tutor' } })
  assert.deepEqual(claude.args.slice(-2), ['--model', 'sonnet'])
})

test('the 20,000 limit counts the task alone for Claude Code, and task plus instructions for Codex', async () => {
  put(join(home, '.claude', 'agents', 'wordy.md'), `---\nname: wordy\ndescription: Long\n---\n${'w'.repeat(3000)}\n`)
  put(join(home, '.codex', 'agents', 'wordy.toml'), `name = "wordy"\ndescription = "Long"\ndeveloper_instructions = "${'w'.repeat(3000)}"\n`)
  const agent = { scope: 'user', name: 'wordy' } as const
  assert.equal((await started({ tool: 'Claude Code', task: 'x'.repeat(19_000), agent }, 'quick')).run.status, 'finished')
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'x'.repeat(20_001), agent, home }, address(), fake('quick')), /20,000/)
  await assert.rejects(startRun(repo, { tool: 'Codex', task: 'x'.repeat(19_000), agent, home }, address(), fake('quick')), /20,000/)
})

test('an agent that is not listed is refused before anything starts', async () => {
  const start = (agent: object) => post('/runs', { repo, tool: 'Claude Code', task: 'x', agent })
  const missing = await start({ scope: 'built-in', name: '../shop' })
  assert.deepEqual([missing.status, (await missing.json()).error], [404, 'No agent with that name there.'])
  const elsewhere = await start({ scope: 'project', repo: root, name: 'x' })
  assert.deepEqual([elsewhere.status, (await elsewhere.json()).error], [404, 'That folder is not a repo in this workspace.'])
})

test('a refused push is denied, and stop ends the whole run, even pressed twice', async () => {
  const run = await startRun(repo, { tool: 'Claude Code', task: 'Again' }, address(), fake())
  await until(run.id, (r) => r.status === 'waiting')
  await post('/runs/answer', { id: run.id, allow: false })
  const done = await until(run.id, (r) => r.status === 'finished')
  assert.match(done.lines.map((l) => l.text).join('\n'), /"permissionDecision":"deny"/)

  const hung = await startRun(repo, { tool: 'Claude Code', task: 'Wait forever' }, address(), fake('hang'))
  await until(hung.id, (r) => r.lines.length > 0)
  stopRun(hung.id)
  stopRun(hung.id)
  assert.equal((await until(hung.id, (r) => r.status !== 'running')).status, 'stopped')
})

test('on macOS and Linux, Stop on a run whose processes are already gone is not an error', async () => {
  const hung = await startRun(repo, { tool: 'Claude Code', task: 'Wait forever' }, address(), fake('hang'))
  await until(hung.id, (r) => r.lines.length > 0)
  const { kill } = process
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  // The group ended before Node saw the exit: kill() then finds no such process.
  Object.defineProperty(process, 'platform', { value: 'linux' })
  process.kill = () => { throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' }) }
  try {
    assert.doesNotThrow(() => stopRun(hung.id))
    assert.doesNotThrow(() => stopRun(hung.id))
  } finally {
    process.kill = kill
    Object.defineProperty(process, 'platform', platform)
  }
  stopRun(hung.id)
  await until(hung.id, (r) => r.status !== 'running')
})

test('the gate has no opinion on other commands, and refuses when the app is unreachable', () => {
  const gate = (command: string, env = {}) => spawnSync(process.execPath, [GATE], { input: JSON.stringify({ tool_input: { command } }), encoding: 'utf8', env: { ...process.env, ...env } })
  assert.equal(gate('npm test').stdout, '')
  assert.equal(gate('git status').stdout, '')
  assert.match(gate('cd x && git -C . push --force', { OMNI_API: 'http://127.0.0.1:9/api' }).stdout, /"permissionDecision":"deny"/)
  assert.equal(spawnSync(process.execPath, [GATE], { input: 'not json', encoding: 'utf8' }).status, 0)
})

test('the gate also holds MCP tools that write to a remote repo', () => {
  const mcp = (tool_name: string) => spawnSync(process.execPath, [GATE], { input: JSON.stringify({ tool_name, tool_input: { owner: 'o' } }), encoding: 'utf8', env: { ...process.env, OMNI_API: 'http://127.0.0.1:9/api' } }).stdout
  assert.match(mcp('mcp__claude_ai_github__push_files'), /"permissionDecision":"deny"/)
  assert.match(mcp('mcp__github__merge_pull_request'), /"permissionDecision":"deny"/)
  assert.equal(mcp('mcp__github__list_issues'), '')
})

test('starting a run checks its input, and needs the token', async () => {
  const start = (body: object, withToken = true) => post('/runs', { repo, tool: 'Claude Code', task: 'x', ...body }, withToken)
  assert.equal((await start({}, false)).status, 403)
  assert.equal((await start({ tool: 'Gemini' })).status, 400)
  assert.equal((await start({ model: '--dangerously-skip-permissions' })).status, 400)
  assert.equal((await start({ task: ' ' })).status, 400)
  assert.equal((await start({ repo: root })).status, 404)
  const events = await fetch(`${address()}/runs/events?id=nope`)
  assert.equal(events.status, 404)
})

test('run records survive a restart, and a damaged one is skipped', async () => {
  const store = join(repo, '.git', 'omni', 'runs')
  const run = await startRun(repo, { tool: 'Claude Code', task: 'save me' }, address(), fake('quick'))
  const done = await until(run.id, (r) => r.status === 'finished')
  assert.equal(JSON.parse(readFileSync(join(store, `${done.id}.json`), 'utf8')).status, 'finished')
  writeFileSync(join(store, 'aaaaaa.json'), JSON.stringify({ ...done, id: 'aaaaaa', status: 'running' }))
  writeFileSync(join(store, 'bbbbbb.json'), '{"id": "bbbb')
  await loadRuns([repo])
  assert.equal(listRuns().find((r) => r.id === 'aaaaaa')?.status, 'stopped')
  assert.match(watchRun('aaaaaa', () => {}).run.lines.at(-1)!.text, /^The server restarted during this run/)
  assert.ok(!listRuns().some((r) => r.id === 'bbbbbb'))
})

test('a linked worktree keeps its run records in the git folder its .git file names', async () => {
  const linked = join(root, 'linked')
  await git(repo, 'worktree', 'add', '-q', '-b', 'linked', linked)
  const run = await startRun(linked, { tool: 'Claude Code', task: 'save me here' }, address(), fake('quick'))
  await until(run.id, (r) => r.status === 'finished')
  const store = join(repo, '.git', 'worktrees', 'linked', 'omni', 'runs')
  const record = JSON.parse(readFileSync(join(store, `${run.id}.json`), 'utf8'))
  assert.equal(record.status, 'finished')
  writeFileSync(join(store, 'ffffff.json'), JSON.stringify({ ...record, id: 'ffffff' }))
  await loadRuns([linked])
  assert.ok(listRuns().some((r) => r.id === 'ffffff'))
})

test('lines held back by the 2-second save limit still reach the record', async () => {
  const say = (text: string) => `console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '${text}' }] } }))`
  const quiet: [string, string[]] = [process.execPath, ['-e', `${say('first')};setTimeout(() => ${say('second')}, 300);setInterval(() => {}, 1000)`]]
  const run = await startRun(repo, { tool: 'Claude Code', task: 'x' }, address(), quiet)
  await new Promise((r) => setTimeout(r, 2600))
  const record = JSON.parse(readFileSync(join(repo, '.git', 'omni', 'runs', `${run.id}.json`), 'utf8'))
  assert.equal(record.status, 'running')
  assert.ok(record.lines.some((l: { text: string }) => l.text === 'second'))
  stopRun(run.id)
  await until(run.id, (r) => r.status !== 'running')
})

test('a loaded run that ended without usage gets it from the logs', async () => {
  const store = join(repo, '.git', 'omni', 'runs')
  const done = listRuns().find((r) => r.status === 'finished')!
  const { used: _, ...old } = done
  writeFileSync(join(store, 'cccccc.json'), JSON.stringify({ ...old, id: 'cccccc', model: 'asked-model', effort: 'high', ended: done.ended ?? new Date().toISOString() }))
  await loadRuns([repo])
  const run = await until('cccccc', (r) => !!r.used)
  // No session logs in the test home, so it falls back to what the run asked for.
  assert.deepEqual(run.used, { model: 'asked-model', effort: 'high', tokens: null, from: 'asked' })
})

test('a quiet run gets one warning', async () => {
  const run = await startRun(repo, { tool: 'Claude Code', task: 'hang' }, address(), fake('hang'))
  await until(run.id, (r) => r.lines.length > 0)
  checkQuiet(Date.now() + 11 * 60_000)
  checkQuiet(Date.now() + 12 * 60_000)
  assert.equal(watchRun(run.id, () => {}).run.lines.filter((l) => l.text.startsWith('No output for 10 minutes')).length, 1)
  stopRun(run.id)
  await until(run.id, (r) => r.status === 'stopped')
})

const commit = (dir: string, file: string, text: string) =>
  (writeFileSync(join(dir, file), text), git(dir, 'add', file).then(() => git(dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', `Change ${file}`)))

test('review says whether the branch merges cleanly', async () => {
  const run = await startRun(repo, { tool: 'Claude Code', task: 'conflict' }, address(), fake('quick'))
  await until(run.id, (r) => r.status === 'finished')
  await commit(run.worktree, 'a.txt', 'from the run\n')
  assert.deepEqual((await reviewRun(run.id)).merge, { into: 'main', conflicts: [] })
  await commit(repo, 'a.txt', 'from main\n')
  assert.deepEqual((await reviewRun(run.id)).merge, { into: 'main', conflicts: ['a.txt'] })
  await git(repo, 'checkout', '-q', '--detach')
  assert.equal((await reviewRun(run.id)).merge, null)
  await git(repo, 'checkout', '-q', 'main')
})

test('only an unchanged reviewed draft can discard its files and local branch', async () => {
  const end = await draftProfile(repo)
  const run = await startRun(repo, { tool: 'Codex', task: 'Profile draft', draftProfile: true, async onEnd(done) {
    mkdirSync(join(done.worktree, '.omni'), { recursive: true })
    writeFileSync(join(done.worktree, '.omni/project.md'), '---\ntitle: "Shop"\n---\n')
    writeFileSync(join(done.worktree, 'TODO.md'), '## Suggested\n- [ ] Keep this\n')
    return end(done)
  } }, address(), fake('quick'))
  const { draftRevision } = await until(run.id, (r) => r.status === 'finished')
  assert.ok(draftRevision)
  await assert.rejects(removeRun(run.id), /uncommitted/)
  await assert.rejects(removeRun(run.id, 'stale'), /Review/)
  const other = join(run.worktree, 'mine.txt')
  writeFileSync(other, 'keep')
  await assert.rejects(removeRun(run.id, draftRevision), /other work/)
  assert.equal(readFileSync(other, 'utf8'), 'keep')
  rmSync(other)
  const todo = join(run.worktree, 'TODO.md')
  const original = readFileSync(todo, 'utf8')
  writeFileSync(todo, 'edited')
  await assert.rejects(removeRun(run.id, draftRevision), /draft changed/)
  assert.equal(readFileSync(todo, 'utf8'), 'edited')
  writeFileSync(todo, original)
  await removeRun(run.id, draftRevision)
  assert.ok(!existsSync(run.worktree))
  assert.equal(await rev(repo, `refs/heads/${run.branch}`), '')
  assert.match(readFileSync(join(repo, '.omni/project.md'), 'utf8'), /Shop/)
})

test('task suggestions work without a TODO.md, and a run that suggests none says so', async () => {
  const project = join(root, 'suggest')
  mkdirSync(project)
  await git(project, 'init', '-q', '-b', 'main')
  await commit(project, 'a.txt', 'a\n')
  const start = (todo: string) => startRun(project, { tool: 'Codex', task: 'Suggest', draftProfile: true, async onEnd(done) {
    if (todo) writeFileSync(join(done.worktree, 'TODO.md'), todo)
    return draftTasks(project)(done)
  } }, address(), fake('quick'))
  const none = await until((await start('')).id, (r) => r.status === 'finished')
  assert.equal(none.draftRevision, undefined)
  assert.match(none.lines.at(-1)!.text, /suggested no new tasks/)
  const run = await until((await start('## Suggested\n- [ ] First\n- [ ] Second\n')).id, (r) => r.status === 'finished')
  const [draft] = await draftSuggestions(project, [run])
  assert.deepEqual(await importSuggestions(project, run, { ...draft, lines: [draft.items[0].line] }), { added: 1 })
  assert.match(readFileSync(join(project, 'TODO.md'), 'utf8'), /## Suggested\n+- \[ \] First\n$/)
  await removeRun(run.id, run.draftRevision)
  assert.ok(!existsSync(run.worktree))
})

test("a finished run's folder can be removed, never with uncommitted work, and its branch stays", async () => {
  const hung = await startRun(repo, { tool: 'Claude Code', task: 'busy' }, address(), fake('hang'))
  await assert.rejects(removeRun(hung.id), /Stop it first/)
  stopRun(hung.id)
  await until(hung.id, (r) => r.status === 'stopped')

  const run = await startRun(repo, { tool: 'Claude Code', task: 'tidy' }, address(), fake('quick'))
  await until(run.id, (r) => r.status === 'finished')
  writeFileSync(join(run.worktree, 'left.txt'), 'mine\n')
  await assert.rejects(removeRun(run.id), /uncommitted changes/)
  assert.ok(existsSync(join(run.worktree, 'left.txt')))
  rmSync(join(run.worktree, 'left.txt'))
  await removeRun(run.id)
  assert.ok(!existsSync(run.worktree))
  assert.ok(await rev(repo, `refs/heads/${run.branch}`))
  assert.ok(!listRuns().some((r) => r.id === run.id))
  assert.ok(!existsSync(join(repo, '.git', 'omni', 'runs', `${run.id}.json`)))
})

test("an order run's folder is shared by its branch, so it stays while another run there works", async () => {
  const order = { branch: 'omni/orders/tidy', ask: '' }
  const first = await startRun(repo, { tool: 'Claude Code', task: 'order', branch: order.branch, from: base, order }, address(), fake('quick'))
  await until(first.id, (r) => r.status === 'finished')
  const second = await startRun(repo, { tool: 'Claude Code', task: 'order again', branch: order.branch, from: base, order }, address(), fake('hang'))
  assert.equal(second.worktree, first.worktree)
  await assert.rejects(removeRun(first.id), /Stop it first/)
  stopRun(second.id)
  await until(second.id, (r) => r.status === 'stopped')
  await removeRun(first.id)
  assert.ok(!existsSync(first.worktree))
  assert.ok(await rev(repo, `refs/heads/${order.branch}`))
  // Its folder is already gone, so only the record goes.
  await removeRun(second.id)
  assert.ok(!listRuns().some((r) => r.id === first.id || r.id === second.id))
})

test('review has no merge check while the checkout is on a branch with no commits yet', async () => {
  const run = await startRun(repo, { tool: 'Claude Code', task: 'empty' }, address(), fake('quick'))
  await until(run.id, (r) => r.status === 'finished')
  await git(repo, 'checkout', '-q', '--orphan', 'empty')
  try {
    assert.equal((await reviewRun(run.id)).merge, null)
  } finally {
    await git(repo, 'checkout', '-q', 'main')
  }
})

test('a Claude Code run says which login it bills', async () => {
  const first = async () => {
    const run = await startRun(repo, { tool: 'Claude Code', task: 'who pays' }, address(), fake('quick'))
    return (await until(run.id, (r) => r.status === 'finished')).lines[0].text
  }
  const key = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  assert.equal(await first(), 'Uses your Claude Code login.')
  process.env.ANTHROPIC_API_KEY = 'test-key'
  assert.equal(await first(), 'Bills your API key, because ANTHROPIC_API_KEY is set.')
  if (key === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = key
})

test('a record with odd fields is skipped, and a run another live server owns stays hidden', async (t) => {
  const store = join(repo, '.git', 'omni', 'runs')
  const [sample] = listRuns()
  writeFileSync(join(store, 'dddddd.json'), JSON.stringify({ ...sample, id: 'dddddd', started: 1, lines: [] }))
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
  t.after(() => other.kill())
  writeFileSync(join(store, 'eeeeee.json'), JSON.stringify({ ...sample, id: 'eeeeee', status: 'running', lines: [], server: other.pid }))
  await loadRuns([repo])
  assert.ok(!listRuns().some((r) => r.id === 'dddddd' || r.id === 'eeeeee'))
  // Hidden, but its folder still counts as busy.
  await assert.rejects(removeRun(sample.id), /still working/)
  other.kill()
  await new Promise((resolve) => other.on('exit', resolve))
  await loadRuns([repo])
  assert.equal(listRuns().find((r) => r.id === 'eeeeee')?.status, 'stopped')
})

test('a run reads its finding report when it ends, and opening it marks it seen', async () => {
  const { run } = await started({ tool: 'Claude Code', task: 'Fix\n- #1 fixed in abc1234\n#2 not fixed: needs a design' })
  assert.deepEqual(run.outcome, [{ n: 1, state: 'fixed', sha: 'abc1234' }, { n: 2, state: 'not fixed', why: 'needs a design' }])
  assert.equal(run.seen, '')
  assert.equal((await post('/runs/seen', { id: run.id }, false)).status, 403)
  const seen = await (await post('/runs/seen', { id: run.id })).json()
  assert.ok(Date.parse(seen.seen) > 0)
  assert.equal(JSON.parse(readFileSync(join(repo, '.git', 'omni', 'runs', `${run.id}.json`), 'utf8')).seen, seen.seen)
  const cards = await (await fetch(`${address()}/runs/cards`)).json()
  assert.equal(cards.find((c: { branch: string }) => c.branch === run.branch)?.isNew, false)
})

test('Check runs read-only in the project checkout, joins the review card, and refuses a run with no review', async () => {
  const { run: review } = await started({ tool: 'Codex', task: 'Review' }, 'quick')
  await assert.rejects(checkRun(review.id, address(), fake('quick')), /no review\.md/)
  writeFileSync(join(review.worktree, 'review.md'), '## 1. A bug\nIn `a.txt`.\n')
  let real: [string, string[]] | undefined
  const check = await checkRun(review.id, address(), (r) => ((real = r), fake('quick')))
  assert.equal(real![1][real![1].indexOf('-s') + 1], 'read-only')
  assert.deepEqual([check.after, check.check, check.branch, check.tool], [review.id, true, review.branch, 'Codex'])
  const done = await until(check.id, (r) => r.status === 'finished')
  assert.ok(done.lines.some((l) => l.text === `cwd ${repo}`), 'it ran in the project checkout')
  const card = (await (await fetch(`${address()}/runs/cards`)).json()).find((c: { branch: string }) => c.branch === review.branch)
  assert.deepEqual(card.runs.map((r: { kind: string }) => r.kind), ['review', 'check'])
  assert.equal((await post('/runs/check', { id: review.id }, false)).status, 403)
})

const remote = join(root, 'shop-remote.git')
const finished = (task: string) => started({ tool: 'Codex', task, agent: { scope: 'built-in', name: 'bug-fixer' } }, 'quick').then((s) => s.run)

test('a running run cannot be committed, and pushing needs the page token', async () => {
  const hung = await startRun(repo, { tool: 'Claude Code', task: 'busy' }, address(), fake('hang'))
  await assert.rejects(commitAndPush(hung.id), /A run is still working in this folder\. Stop it first\./)
  stopRun(hung.id)
  await until(hung.id, (r) => r.status === 'stopped')
  assert.equal((await post('/runs/push', { id: hung.id }, false)).status, 403)
})

test('with no remote, the commit stays and the note says how to push', async () => {
  const run = await finished('Fix without a remote')
  writeFileSync(join(run.worktree, 'fixed.txt'), 'x\n')
  const done = await commitAndPush(run.id)
  assert.deepEqual([done.committed, done.pushed], [true, false])
  assert.match(done.note, new RegExp(`git push -u origin ${run.branch}`))
  assert.equal(await git(run.worktree, 'status', '--porcelain'), '')
})

test('commit and push commits the worktree and pushes the branch', async () => {
  await git(root, 'init', '-q', '--bare', '-b', 'main', remote)
  await git(repo, 'remote', 'add', 'origin', remote)
  // The app's own commit and push run no hooks, as a branch's tracked hooks could run anything.
  for (const hook of ['pre-commit', 'pre-push']) writeFileSync(join(repo, '.git', 'hooks', hook), '#!/bin/sh\nexit 1\n')
  try {
    const run = await finished('Fix the bug\n\nWith details below.')
    writeFileSync(join(run.worktree, 'fixed.txt'), 'x\n')
    writeFileSync(join(run.worktree, 'review.md'), 'the report stays out\n')
    // Staged already, by the agent or by hand, it still stays out of the commit.
    await git(run.worktree, 'add', 'review.md')
    const done = await commitAndPush(run.id)
    assert.deepEqual([done.committed, done.pushed], [true, true])
    const message = await git(run.worktree, 'log', '-1', '--format=%B')
    assert.equal(message.split('\n')[0], 'Fix the bug')
    assert.match(message, /\n\nAgent: Codex as bug-fixer, committed from OmniCodeSpace\nWhy: Fix the bug$/)
    assert.equal(await git(run.worktree, 'status', '--porcelain'), '?? review.md')
    assert.match(await git(root, 'ls-remote', remote, `refs/heads/${run.branch}`), /refs\/heads\//)
    // Nothing left to commit or push is still a clean answer.
    assert.deepEqual(await commitAndPush(run.id), { committed: false, pushed: true, note: `Pushed ${run.branch} to origin.` })
  } finally {
    for (const hook of ['pre-commit', 'pre-push']) rmSync(join(repo, '.git', 'hooks', hook), { force: true })
  }
})

test('a run that only changed docs asks for approval until its branch is pushed', async () => {
  const run = await finished('Update the docs')
  const docs = async () => (await reviewRun(run.id)).docs
  assert.deepEqual(await docs(), [])
  writeFileSync(join(run.worktree, 'GUIDE.md'), 'guide\n')
  writeFileSync(join(run.worktree, 'review.md'), 'the report\n')
  assert.deepEqual(await docs(), ['GUIDE.md'])
  // One other file, and it is ordinary work.
  writeFileSync(join(run.worktree, 'code.js'), 'x\n')
  assert.deepEqual(await docs(), [])
  rmSync(join(run.worktree, 'code.js'))
  // Committed by the agent, it still has to be pushed.
  await git(run.worktree, 'add', 'GUIDE.md')
  await git(run.worktree, 'commit', '-q', '-m', 'Guide')
  assert.deepEqual(await docs(), ['GUIDE.md'])
  assert.equal((await commitAndPush(run.id)).pushed, true)
  assert.deepEqual(await docs(), [])
})

test('a rejected push keeps the commit and says to pull first', async () => {
  const run = await finished('Fix again')
  writeFileSync(join(run.worktree, 'one.txt'), '1\n')
  assert.equal((await commitAndPush(run.id)).pushed, true)
  // Someone else pushes to the same branch meanwhile.
  const other = join(root, 'other-clone')
  await git(root, 'clone', '-q', '-b', run.branch, remote, other)
  writeFileSync(join(other, 'theirs.txt'), 'theirs\n')
  await git(other, 'add', '.')
  await git(other, '-c', 'user.name=O', '-c', 'user.email=o@example.com', 'commit', '-q', '-m', 'Theirs')
  await git(other, 'push', '-q')
  writeFileSync(join(run.worktree, 'two.txt'), '2\n')
  const done = await commitAndPush(run.id)
  assert.deepEqual([done.committed, done.pushed], [true, false])
  assert.match(done.note, /newer commits.*Pull them, then push again/)
  assert.match(await git(run.worktree, 'log', '-1', '--format=%s'), /^Fix again$/)
})

test('an agent name that could pass for a flag never reaches the command line', async () => {
  put(join(home, '.claude', 'agents', 'odd.md'), '---\nname: --settings\ndescription: Odd\n---\nOdd.\n')
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'x', agent: { scope: 'user', name: '--settings' }, home }, address(), fake('quick')), /name/)
  rmSync(join(home, '.claude', 'agents', 'odd.md'))
})

test('commit and push after a Check takes its message from the run that did the work', async () => {
  const run = await finished('Fix the login bug')
  writeFileSync(join(run.worktree, 'review.md'), '## 1. A bug\nIn `a.txt`.\n')
  const check = await checkRun(run.id, address(), fake('quick'))
  await until(check.id, (r) => r.status === 'finished')
  writeFileSync(join(run.worktree, 'work.txt'), 'w\n')
  await commitAndPush(check.id)
  const message = await git(run.worktree, 'log', '-1', '--format=%B')
  assert.equal(message.split('\n')[0], 'Fix the login bug')
  assert.match(message, /Agent: Codex as bug-fixer, committed from OmniCodeSpace/)
})

test('an interactive run shows as running, takes typed text and ends finished', async () => {
  const echo: [string, string[]] = [process.execPath, ['-e', 'console.log("ready");process.stdin.on("data",d=>{process.stdout.write(d);process.exit(0)})']]
  const run = await startRun(repo, { tool: 'Claude Code', task: 'x', interactive: true }, address(), echo)
  assert.equal(run.interactive, true)
  assert.equal(run.status, 'running')
  // node-pty on Windows holds typed text until the program first prints.
  for (let i = 0; i < 200 && !/ready/.test(await getTerm(run.id).snapshot()); i++) await new Promise((r) => setTimeout(r, 50))
  getTerm(run.id).write('hi\r')
  const done = await until(run.id, (r) => r.status === 'finished')
  assert.ok(done.lines.some((l) => l.text.startsWith('Interactive run:')))
  assert.ok(done.lines.some((l) => l.text.includes('trust this folder')))
  assert.match(await getTerm(run.id).snapshot(), /hi/)
})

test('an interactive Claude run gets the agent as JSON on its command line, which claude reads without -p', async () => {
  const out = join(root, 'interactive-args.json')
  let real: [string, string[]] | undefined
  // Stands in for claude: writes the arguments it got through the terminal, so quoting is checked end to end.
  const write = 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))'
  const run = await startRun(repo, { tool: 'Claude Code', task: 'x', interactive: true, agent: { scope: 'built-in', name: 'reviewer' }, home }, address(), (r) => ((real = r), [process.execPath, ['-e', write, '--', out, ...r[1]]]))
  await until(run.id, (r) => r.status === 'finished')
  const got: string[] = JSON.parse(readFileSync(out, 'utf8'))
  const agents = (args: string[]) => JSON.parse(args[args.indexOf('--agents') + 1])
  assert.match(agents(got).reviewer.prompt, /^## Role & Identity/)
  assert.deepEqual(agents(got), agents(real![1]))
})

test('interactive refuses an order or readOnly', async () => {
  const order = { branch: 'omni/orders/t1', ask: '' }
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'x', interactive: true, order }, address(), fake()), /can't carry an order/)
  await assert.rejects(startRun(repo, { tool: 'Claude Code', task: 'x', interactive: true, readOnly: true }, address(), fake()), /can't carry an order/)
})

test('Stop ends an interactive run as stopped', async () => {
  const hang: [string, string[]] = [process.execPath, ['-e', 'setInterval(()=>{},1000)']]
  const run = await startRun(repo, { tool: 'Claude Code', task: 'x', interactive: true }, address(), hang)
  stopRun(run.id)
  assert.equal((await until(run.id, (r) => r.status !== 'running')).status, 'stopped')
})

test('interactiveCommand puts the task after --', () => {
  for (const tool of ['Claude Code', 'Codex'] as const) {
    const [, args] = interactiveCommand(tool, '', '-rf x', { settingsFile: 's.json' })
    assert.deepEqual(args.slice(-2), ['--', '-rf x'])
    assert.ok(!args.includes('-p') && !args.includes('exec'))
    if (tool === 'Claude Code') assert.equal(args[args.indexOf('--settings') + 1], 's.json')
    // The TUI would otherwise let the model ask to run outside the sandbox.
    if (tool === 'Codex') assert.equal(args[args.indexOf('-a') + 1], 'never')
  }
})

test('getTerm on a headless run throws', async () => {
  const run = await startRun(repo, { tool: 'Claude Code', task: 'x' }, address(), fake('quick'))
  assert.throws(() => getTerm(run.id), /no terminal/)
  await until(run.id, (r) => r.status === 'finished')
})
