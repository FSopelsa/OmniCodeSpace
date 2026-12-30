import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { allSessions, applyEvent, claudeLimits, codexLimits, editedFiles, lastScan, projectOf, readClaude, readCodex, readEvents, sessionsIn, worktreeFor, type Session } from '../server/sessions.ts'
import type { Event } from '../server/event.ts'
import { git } from '../server/git.ts'
import { mcpRows } from '../server/mcp.ts'
import { mcpTotals, midnight } from '../src/datasets.ts'

const home = mkdtempSync(join(tmpdir(), 'omni-home-'))
after(() => rmSync(home, { recursive: true, force: true }))

const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'

test('MCP usage counts completed calls once by day, without arguments or results', async () => {
  const timestamp = '2026-11-02T10:00:00Z'
  const day = midnight(Date.parse(timestamp))
  const claude = join(home, 'mcp-claude.jsonl')
  const codex = join(home, 'mcp-codex.jsonl')
  const call = { type: 'tool_use', id: 'a', name: 'mcp__docs__read', input: { secret: true } }
  const result = { type: 'tool_result', tool_use_id: 'a', is_error: true, content: 'private' }
  writeFileSync(claude, jsonl([
    { type: 'assistant', timestamp, message: { content: [call, { ...call, id: 'b' }, { ...call, id: 'c', name: 'Read' }] } },
    { type: 'user', timestamp: '2026-11-02T10:00:02Z', message: { content: [result, result, { ...result, tool_use_id: 'c' }] } },
  ]))
  const item = { type: 'McpToolCall', id: 'x', server: 'docs', tool: 'read', status: 'completed', duration: { secs: 1, nanos: 250000000 } }
  const event = (fields: object) => ({ type: 'event_msg', timestamp, payload: { type: 'item_completed', item: { ...item, ...fields } } })
  writeFileSync(codex, jsonl([
    event({}), event({}), event({ id: 'y', result: { isError: true, content: 'private' } }),
    event({ id: 'z', status: 'failed', duration: null, error: 'private' }),
    event({ id: 'pending', status: 'in_progress' }), event({ id: 'bad', server: null }),
    { ...event({ id: 'old', tool: 'search' }), timestamp: '2026-10-01T10:00:00Z' },
  ]))
  const sessions = [await readClaude(claude), await readCodex(codex)]
  const rows = mcpRows(sessions, day)
  assert.deepEqual(rows, [
    { day, client: 'Claude Code', server: 'docs', tool: 'read', calls: 1, failures: 1, ms: 2000, timed: 1 },
    { day, client: 'Codex', server: 'docs', tool: 'read', calls: 3, failures: 2, ms: 2500, timed: 2 },
  ])
  assert.equal(mcpRows(sessions).length, 3)
  assert.equal(mcpRows([sessions[0]]).length, 1)
  assert.deepEqual(mcpTotals(rows, 'server'), [{ server: 'docs', tool: '', calls: 4, failures: 3, ms: 4500, timed: 3 }])
  assert.equal(mcpTotals(mcpRows(sessions), 'tool').length, 2)
  writeFileSync(claude, '')
  assert.deepEqual(mcpRows([await readClaude(claude)]), [])
})
const reply = (id: string, timestamp: string) => ({
  type: 'assistant', sessionId: 'claude-1', cwd: 'C:\\Work\\Shop', gitBranch: 'impl/auth', timestamp,
  message: { id, model: 'claude-test', usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 20 } },
})

test('reads both tools and survives odd lines', async () => {
  assert.deepEqual(await allSessions(join(home, 'nobody')), [])

  const claude = join(home, '.claude', 'projects', 'shop')
  mkdirSync(join(claude, 'subagents'), { recursive: true })
  writeFileSync(
    join(claude, 'a.jsonl'),
    jsonl([{ type: 'custom-title', customTitle: 'Auth work', sessionId: 'claude-1' }, { type: 'agent-setting', agentSetting: 'builder', sessionId: 'claude-1' }, reply('m1', '2026-11-01T10:00:00Z'), reply('m1', '2026-11-01T10:00:01Z'), reply('m2', '2026-11-01T10:05:00Z')]) + 'not json\n',
  )
  writeFileSync(join(claude, 'subagents', 'agent-a1.jsonl'), jsonl([reply('s', '2026-11-01T11:00:00Z')]))
  writeFileSync(join(claude, 'subagents', 'agent-a1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Find the auth code' }))

  const codex = join(home, '.codex', 'sessions', '2026', '11', '02')
  mkdirSync(codex, { recursive: true })
  writeFileSync(join(home, '.codex', 'session_index.jsonl'), jsonl([{ id: 'codex-1', thread_name: 'Review', updated_at: 'x' }]))
  writeFileSync(
    join(codex, 'rollout.jsonl'),
    jsonl([
      { type: 'session_meta', timestamp: '2026-11-02T09:00:00Z', payload: { id: 'codex-1', cwd: 'C:/Work/Other', git: { branch: 'main' } } },
      { type: 'turn_context', timestamp: '2026-11-02T09:00:01Z', payload: { model: 'gpt-test', cwd: 'C:/Work/Other' } },
      { type: 'event_msg', timestamp: '2026-11-02T09:01:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 50, cached_input_tokens: 30, output_tokens: 7 } } } },
      { type: 'turn_context', timestamp: '2026-11-02T09:30:00Z', payload: { model: 'gpt-test', effort: 'high', cwd: 'C:/Work/Other' } },
    ]),
  )
  writeFileSync(
    join(codex, 'spawned.jsonl'),
    jsonl([{ type: 'session_meta', timestamp: '2026-11-02T08:00:00Z', payload: { id: 'codex-2', cwd: 'C:/Work/Other', source: { subagent: { thread_spawn: { parent_thread_id: 'codex-1', agent_role: 'reviewer' } } } } }]),
  )

  const sessions = await allSessions(home)
  assert.deepEqual(sessions.map((s) => s.id), ['codex-1', 'codex-2', 'agent-a1', 'claude-1'])

  const [codexSession, spawned, subagent, claudeSession] = sessions
  assert.deepEqual([claudeSession.agent, claudeSession.parent], ['builder', ''])
  assert.deepEqual([subagent.agent, subagent.parent, subagent.title, subagent.cwd], ['Explore', 'claude-1', 'Find the auth code', 'C:\\Work\\Shop'])
  assert.deepEqual([spawned.agent, spawned.parent], ['reviewer', 'codex-1'])
  assert.deepEqual([codexSession.agent, codexSession.parent], ['', ''])
  assert.equal(claudeSession.title, 'Auth work')
  assert.equal(claudeSession.branch, 'impl/auth')
  assert.equal(claudeSession.last, '2026-11-01T10:05:00Z')
  assert.deepEqual(claudeSession.spans, [['2026-11-01T10:00:00Z', '2026-11-01T10:05:00Z']])
  // m1 appears twice in the log and only counts once.
  assert.deepEqual(claudeSession.tokens, { input: 30, cached: 200, output: 40 })

  assert.equal(codexSession.title, 'Review')
  assert.equal(codexSession.model, 'gpt-test')
  assert.equal(codexSession.effort, 'high')
  // A pause of over 15 minutes starts a new stretch of work.
  assert.deepEqual(codexSession.spans, [['2026-11-02T09:00:00Z', '2026-11-02T09:01:00Z'], ['2026-11-02T09:30:00Z', '2026-11-02T09:30:00Z']])
  assert.deepEqual(codexSession.tokens, { input: 20, cached: 30, output: 7 })
})

test('readClaude reads the effort an assistant entry logs', async () => {
  const file = join(home, 'effort.jsonl')
  writeFileSync(file, jsonl([
    { type: 'assistant', effort: 'high', timestamp: '2026-11-01T10:00:00Z', message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: 'user', effort: 'low' },
    { type: 'assistant', effort: 42 },
  ]))
  assert.equal((await readClaude(file)).effort, 'high')
})

test('readClaude marks a chat started with claude -p as headless', async () => {
  const file = join(home, 'headless.jsonl')
  writeFileSync(file, jsonl([{ type: 'user', entrypoint: 'sdk-cli', timestamp: '2026-11-01T10:00:00Z' }]))
  assert.equal((await readClaude(file)).headless, true)
  writeFileSync(file, jsonl([{ type: 'user', entrypoint: 'cli', timestamp: '2026-11-01T10:00:00Z' }]))
  assert.equal((await readClaude(file)).headless, undefined)
})

test('matches folders whatever the slash direction or case, and not by name prefix', async () => {
  const sessions = await allSessions(home)
  assert.deepEqual(sessionsIn(sessions, ['c:/work/shop']).map((s) => s.id), ['agent-a1', 'claude-1'])
  assert.deepEqual(sessionsIn(sessions, ['C:\\Work\\Shop\\']).map((s) => s.id), ['agent-a1', 'claude-1'])
  assert.deepEqual(sessionsIn(sessions, ['C:/Work/Sho']), [])
  // A worktree git no longer lists still counts for its repo.
  const gone = { ...sessions[0], cwd: 'C:\\Work\\Shop.worktrees\\gone' }
  assert.deepEqual(sessionsIn([gone], ['c:/work/shop']), [gone])
})

// basename only splits on backslashes on Windows, where these paths come from.
test('names the project a session belonged to, including worktrees this app starts beside it', { skip: process.platform !== 'win32' && 'Windows paths' }, () => {
  const repos = ['C:\\Work\\Shop', 'C:\\Work\\Shop-web']
  assert.equal(projectOf('c:/work/shop/src', repos), 'Shop')
  assert.equal(projectOf('C:\\Work\\Shop.worktrees\\add-login-3f2a', repos), 'Shop')
  assert.equal(projectOf('C:\\Work\\Shop-web', repos), 'Shop-web')
  assert.equal(projectOf('C:\\Elsewhere\\Tool', repos), 'Tool')
  // Removed worktrees of a copy outside the known projects.
  for (const dir of ['Tool.worktrees\\fix-3f2a', 'Tool\\.worktrees\\fix\\src', 'Tool\\.claude\\worktrees\\fix']) assert.equal(projectOf(`C:\\Elsewhere\\${dir}`, repos), 'Tool')
})

test('names the project of a worktree kept anywhere, from its .git file', () => {
  const tree = join(home, 'anywhere', 'fix-3f2a')
  mkdirSync(join(tree, 'src'), { recursive: true })
  writeFileSync(join(tree, '.git'), `gitdir: ${join(home, 'Tool').replaceAll('\\', '/')}/.git/worktrees/fix-3f2a\n`)
  assert.equal(projectOf(join(tree, 'src'), []), 'Tool')
})

test('matches session folders to the most specific known worktree', () => {
  const main = { path: 'C:/Work/Shop', branch: 'main' }
  const linked = { path: 'C:/Work/Shop/.worktrees/change', branch: 'feature/change' }
  assert.equal(worktreeFor('c:\\work\\shop\\.worktrees\\change\\src\\', [main, linked]), linked)
  assert.equal(worktreeFor('c:/work/shop/src', [main, linked]), main)
  assert.equal(worktreeFor('C:/Work/Shop.worktrees/removed', [main, linked]), undefined)
  assert.equal(worktreeFor('C:/Work/Shop-web', [main, linked]), undefined)
})

test('reads Claude Code chats from CLAUDE_CONFIG_DIR when it is set', async () => {
  const config = mkdtempSync(join(tmpdir(), 'omni-config-'))
  after(() => rmSync(config, { recursive: true, force: true }))
  mkdirSync(join(config, 'projects', 'shop'), { recursive: true })
  writeFileSync(join(config, 'projects', 'shop', 'moved.jsonl'), jsonl([reply('m1', '2026-11-01T10:00:00Z')]))
  process.env.CLAUDE_CONFIG_DIR = config
  try {
    assert.deepEqual((await allSessions(join(home, 'nobody'))).map((s) => s.log), [join(config, 'projects', 'shop', 'moved.jsonl')])
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR
  }
})

test('reads plan usage from the newest Codex log and the Claude widget file', async () => {
  const plan = mkdtempSync(join(tmpdir(), 'omni-plan-'))
  after(() => rmSync(plan, { recursive: true, force: true }))
  delete process.env.CLAUDE_CONFIG_DIR
  const usage = (timestamp: string, limits: unknown) => ({ type: 'event_msg', timestamp, payload: { type: 'token_count', rate_limits: limits } })
  const dir = join(plan, '.codex', 'sessions')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'old.jsonl'), jsonl([
    { type: 'session_meta', timestamp: '2026-11-01T09:00:00Z', payload: { id: 'old', cwd: 'C:/Work' } },
    usage('2026-11-01T09:00:00Z', { limit_id: 'codex', primary: { used_percent: 90, window_minutes: 300, resets_at: 100 } }),
  ]))
  writeFileSync(join(dir, 'new.jsonl'), jsonl([
    { type: 'session_meta', timestamp: '2026-11-02T09:00:00Z', payload: { id: 'new', cwd: 'C:/Work' } },
    usage('2026-11-02T09:00:00Z', { primary: { used_percent: 18, window_minutes: 300, resets_at: 200 } }),
    usage('2026-11-02T09:00:01Z', { primary: { used_percent: 20, window_minutes: 300, resets_at: 200 }, secondary: { used_percent: 140 } }),
    // Another bucket and a reading with no usable windows leave the last good reading in place.
    usage('2026-11-02T09:05:00Z', { limit_id: 'other', primary: { used_percent: 5 } }),
    usage('2026-11-02T09:06:00Z', { primary: null }),
  ]))
  assert.deepEqual(codexLimits(await allSessions(plan)), { at: '2026-11-02T09:00:01Z', windows: [{ used: 20, minutes: 300, resets: 200 }] })

  const parsed = await readCodex(join(dir, 'new.jsonl'))
  assert.deepEqual(parsed.firstLimits, { at: '2026-11-02T09:00:00Z', windows: [{ used: 18, minutes: 300, resets: 200 }] })

  assert.equal(await claudeLimits(plan), null)
  mkdirSync(join(plan, '.claude', 'usage-widget'), { recursive: true })
  const file = join(plan, '.claude', 'usage-widget', 'usage.json')
  writeFileSync(file, JSON.stringify({ received_at: '2026-11-05T14:16:49.2960863+00:00', rate_limits: { five_hour: { used_percentage: 29, resets_at: 300 }, seven_day: { used_percentage: 50, resets_at: null } } }))
  assert.deepEqual(await claudeLimits(plan), { at: '2026-11-05T14:16:49.296Z', windows: [{ used: 29, minutes: 300, resets: 300 }, { used: 50, minutes: 10080, resets: 0 }] })
  writeFileSync(file, '{"received_at":')
  assert.equal(await claudeLimits(plan), null)
})

test('a session knows whose turn it is', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-turn-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  const log = (name: string, rows: unknown[]) => (writeFileSync(join(dir, name), jsonl(rows)), join(dir, name))
  const said = (stop_reason: string) => ({ type: 'assistant', sessionId: 'c', cwd: 'C:/Work', timestamp: '2026-11-05T10:00:00Z', message: { id: stop_reason, stop_reason, usage: {} } })
  const user = (content: unknown) => ({ type: 'user', sessionId: 'c', cwd: 'C:/Work', timestamp: '2026-11-05T10:00:01Z', message: { role: 'user', content } })
  const ended = log('ended.jsonl', [user('Hi'), said('tool_use'), user([{ type: 'tool_result', content: 'ok' }]), said('end_turn'), { type: 'last-prompt', sessionId: 'c' }])
  const working = log('working.jsonl', [user('Hi'), said('tool_use'), user([{ type: 'tool_result', content: 'ok' }])])
  const interrupted = log('interrupted.jsonl', [user('Hi'), said('tool_use'), user([{ type: 'text', text: '[Request interrupted by user]' }])])
  const local = log('local.jsonl', [user('Hi'), said('end_turn'), user('<command-name>/model</command-name>'), { type: 'system', subtype: 'local_command', sessionId: 'c', timestamp: '2026-11-05T10:00:02Z', content: '<local-command-stdout>Set model</local-command-stdout>' }])
  assert.deepEqual((await Promise.all([ended, working, interrupted, local].map(readClaude))).map((s) => s.turnOver), [true, false, true, true])

  const event = (type: string) => ({ type: 'event_msg', timestamp: '2026-11-05T10:00:00Z', payload: { type } })
  const meta = { type: 'session_meta', timestamp: '2026-11-05T10:00:00Z', payload: { id: 'x', cwd: 'C:/Work' } }
  const complete = log('complete.jsonl', [meta, event('task_started'), event('task_complete')])
  const started = log('started.jsonl', [meta, event('task_complete'), event('task_started')])
  assert.deepEqual((await Promise.all([complete, started].map((f) => readCodex(f)))).map((s) => s.turnOver), [true, false])
})

test('logs that give no session are counted', async () => {
  const other = mkdtempSync(join(tmpdir(), 'omni-scan-'))
  after(() => rmSync(other, { recursive: true, force: true }))
  const dir = join(other, '.claude', 'projects', 'shop')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'good.jsonl'), jsonl([reply('m1', '2026-11-01T10:00:00Z')]))
  writeFileSync(join(dir, 'new-format.jsonl'), jsonl([{ type: 'something-new' }]))
  await allSessions(other)
  assert.deepEqual(lastScan, { files: 2, unread: 1 })
})

test('Esc in Codex hands the turn back', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-abort-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'aborted.jsonl')
  const event = (type: string) => ({ type: 'event_msg', timestamp: '2026-11-05T10:00:00Z', payload: { type } })
  writeFileSync(file, jsonl([{ type: 'session_meta', timestamp: '2026-11-05T10:00:00Z', payload: { id: 'x', cwd: 'C:/Work' } }, event('task_started'), event('turn_aborted')]))
  assert.equal((await readCodex(file)).turnOver, true)
})

const base: Session = { tool: 'Claude Code', id: 's1', log: 'a.jsonl', title: '', model: '', effort: '', cwd: 'C:/Work', branch: '', last: '2026-11-30T10:00:00.000Z', spans: [], tokens: { input: 0, cached: 0, output: 0 }, agent: '', parent: '', turnOver: false }
const at = (event: string, time: string): Event => ({ time, session: 's1', event })

test('the newer of event and log decides the lamp', () => {
  const ask = applyEvent(base, at('PermissionRequest', '2026-11-30T10:00:05.000Z'))
  assert.deepEqual([ask.turnOver, ask.asking], [true, true])
  const same = applyEvent(base, at('Notification', base.last))
  assert.deepEqual([same.turnOver, same.asking], [true, true])
  // Answering the prompt logs the tool's result after the event, so the log decides again.
  assert.deepEqual(applyEvent(base, at('PermissionRequest', '2026-11-30T09:59:00.000Z')), base)
  const stop = applyEvent(base, at('Stop', '2026-11-30T10:00:05.000Z'))
  assert.deepEqual([stop.turnOver, !!stop.asking], [true, false])
  // An API error ends the turn with StopFailure instead of Stop.
  const failed = applyEvent(base, at('StopFailure', '2026-11-30T10:00:05.000Z'))
  assert.deepEqual([failed.turnOver, !!failed.asking], [true, false])
  assert.equal(applyEvent({ ...base, turnOver: true }, at('UserPromptSubmit', '2026-11-30T10:00:05.000Z')).turnOver, false)
  assert.deepEqual(applyEvent(base, undefined), base)
  assert.deepEqual(base, { ...base, turnOver: false }, 'applyEvent leaves its input alone')
  assert.equal(base.asking, undefined)
})

test('readEvents keeps the newest event per session and survives a cut first line', async () => {
  const file = join(home, 'events', 'events.jsonl')
  mkdirSync(dirname(file), { recursive: true })
  const filler = jsonl(Array.from({ length: 900 }, (_, i) => ({ time: '2026-11-30T09:00:00.000Z', session: 'old', event: 'Stop', pad: 'x'.repeat(60 + (i % 7)) })))
  assert.ok(filler.length > 70_000)
  writeFileSync(
    file,
    filler +
      jsonl([
        { time: '2026-11-30T10:00:00.000Z', session: 's1', event: 'UserPromptSubmit' },
        { time: '2026-11-30T10:01:00.000Z', session: 's1', event: 'Stop' },
        { time: '2026-11-30T10:02:00.000Z', session: 's2', event: 'PermissionRequest' },
      ]) +
      'not json\n',
  )
  const events = await readEvents(file)
  assert.equal(events.get('s1')?.event, 'Stop')
  assert.equal(events.get('s2')?.event, 'PermissionRequest')
  assert.equal((await readEvents(join(home, 'events', 'missing.jsonl'))).size, 0)
})

test('allSessions applies events to recent chats, not subagents', async () => {
  const me = join(home, 'events-home')
  const repo = join(home, 'events-repo')
  mkdirSync(repo, { recursive: true })
  await git(repo, 'init', '-b', 'main')
  const project = join(me, '.claude', 'projects', 'repo')
  mkdirSync(join(project, 'subagents'), { recursive: true })
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  const entry = (timestamp: string) => ({ type: 'user', sessionId: 'live', cwd: repo, timestamp, message: { content: 'hi' } })
  writeFileSync(join(project, 'live.jsonl'), jsonl([entry(ago(60_000))]))
  const subLog = join(project, 'subagents', 'agent-a1.jsonl')
  writeFileSync(subLog, jsonl([entry(ago(40_000))]))
  mkdirSync(join(repo, '.git', 'omni'), { recursive: true })
  // A prompt inside subagent a1: the event carries the parent's session id and the subagent's id.
  writeFileSync(join(repo, '.git', 'omni', 'events.jsonl'), jsonl([{ time: ago(30_000), session: 'live', event: 'PermissionRequest', agent: 'a1' }]))

  const waiting = await allSessions(me)
  assert.equal(waiting.find((s) => s.id === 'live')?.asking, true)
  assert.ok(!waiting.find((s) => s.id === 'agent-a1')?.asking)

  // Allowing it logs the tool's result in the subagent's log only, while the parent waits for the subagent.
  appendFileSync(subLog, jsonl([entry(ago(10_000))]))
  assert.ok(!(await allSessions(me)).find((s) => s.id === 'live')?.asking)
})

test('hook output logged after a prompt does not count as the chat moving on', async () => {
  const file = join(home, 'events', 'hook-output.jsonl')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(
    file,
    jsonl([
      { type: 'user', sessionId: 's1', cwd: 'C:/Work', timestamp: '2026-11-30T10:00:00.000Z', message: { content: 'go' } },
      { type: 'assistant', sessionId: 's1', cwd: 'C:/Work', timestamp: '2026-11-30T10:00:01.000Z', message: { id: 'm', content: [{ type: 'tool_use' }] } },
      { type: 'attachment', sessionId: 's1', timestamp: '2026-11-30T10:00:10.000Z', attachment: { type: 'hook_success' } },
    ]),
  )
  const s = await readClaude(file)
  assert.equal(s.last, '2026-11-30T10:00:10.000Z')
  assert.equal(applyEvent(s, at('PermissionRequest', '2026-11-30T10:00:05.000Z')).asking, true)
})

test('a Codex chat waiting on approval is asking until the tool result is logged', async () => {
  const me = join(home, 'codex-events-home')
  const repo = join(home, 'codex-events-repo')
  mkdirSync(repo, { recursive: true })
  await git(repo, 'init', '-b', 'main')
  const day = join(me, '.codex', 'sessions', '2026', '12', '12')
  mkdirSync(day, { recursive: true })
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  const log = join(day, 'rollout-cx.jsonl')
  writeFileSync(log, jsonl([
    { type: 'session_meta', timestamp: ago(60_000), payload: { id: 'cx', cwd: repo, source: 'cli' } },
    { type: 'event_msg', timestamp: ago(59_000), payload: { type: 'task_started' } },
    { type: 'response_item', timestamp: ago(50_000), payload: { type: 'function_call', name: 'exec' } },
    // Token counts go on being logged while the prompt waits.
    { type: 'event_msg', timestamp: ago(20_000), payload: { type: 'token_count' } },
  ]))
  mkdirSync(join(repo, '.git', 'omni'), { recursive: true })
  writeFileSync(join(repo, '.git', 'omni', 'events.jsonl'), jsonl([{ time: ago(40_000), session: 'cx', event: 'PermissionRequest' }]))
  const waiting = (await allSessions(me)).find((s) => s.id === 'cx')
  assert.equal(waiting?.asking, true)
  assert.equal(waiting?.turnOver, true)

  appendFileSync(log, jsonl([{ type: 'response_item', timestamp: ago(10_000), payload: { type: 'function_call_output' } }]))
  const working = (await allSessions(me)).find((s) => s.id === 'cx')
  assert.ok(!working?.asking)
  assert.equal(working?.turnOver, false)
})

test('logs say which files a chat edited, and codex exec is headless like claude -p', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-edits-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  const codex = join(dir, 'codex.jsonl')
  writeFileSync(codex, jsonl([
    { type: 'session_meta', timestamp: '2026-12-12T10:00:00Z', payload: { id: 'e', cwd: 'C:/Work', source: 'exec' } },
    { type: 'event_msg', timestamp: '2026-12-12T10:00:01Z', payload: { type: 'item_completed', item: { type: 'FileChange', changes: { 'C:\\Work\\a.ts': { type: 'update' }, 'C:\\Work\\b.ts': { type: 'add' } } } } },
    { type: 'event_msg', timestamp: '2026-12-12T10:00:02Z', payload: { type: 'item_completed', item: { type: 'CommandExecution' } } },
  ]))
  const c = await readCodex(codex)
  assert.equal(c.headless, true)
  assert.deepEqual([...editedFiles(c).keys()], ['C:\\Work\\a.ts', 'C:\\Work\\b.ts'])

  const claude = join(dir, 'claude.jsonl')
  const tools = [{ type: 'tool_use', name: 'Edit', input: { file_path: 'C:/Work/a.ts' } }, { type: 'tool_use', name: 'Read', input: { file_path: 'C:/Work/r.ts' } }, { type: 'tool_use', name: 'NotebookEdit', input: { notebook_path: 'C:/Work/n.ipynb' } }]
  writeFileSync(claude, jsonl([{ type: 'assistant', sessionId: 's', cwd: 'C:/Work', timestamp: '2026-12-12T10:00:00Z', message: { id: 'm', content: tools } }]))
  const cl = await readClaude(claude)
  assert.ok(!cl.headless)
  assert.deepEqual([...editedFiles(cl).keys()], ['C:/Work/a.ts', 'C:/Work/n.ipynb'])
})
