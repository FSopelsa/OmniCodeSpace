import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeStreamLimits, type Limits, type Session } from '../server/sessions.ts'
import { claudePlanUsage, codexPlanUsage, findUsed, mapActivity, runSessions } from '../server/used.ts'
import type { Run } from '../server/runs.ts'

const run: Parameters<typeof findUsed>[0] = {
  tool: 'Claude Code', model: 'sonnet', effort: 'medium', repo: 'C:/Work/Shop', worktree: 'C:/Work/Shop.worktrees/task',
  started: '2026-11-01T10:00:05Z', ended: '2026-11-01T10:05:00Z',
}
const session: Session = {
  tool: 'Claude Code', id: 'session', log: 'session.jsonl', title: '', model: 'claude-sonnet-5-5', effort: 'high',
  cwd: process.platform === 'win32' ? 'c:\\work\\shop.worktrees\\task\\' : run.worktree, branch: '', last: run.ended,
  spans: [['2026-11-01T10:00:00Z', run.ended]], tokens: { input: 20, cached: 30, output: 7 }, agent: '', parent: '', turnOver: true,
}
const logged = { model: session.model, effort: session.effort, tokens: session.tokens, from: 'log' }
const asked = { model: run.model, effort: run.effort, tokens: null, from: 'asked' }

test('Map activity uses the deepest checkout, current run status and one entry per live run', () => {
  const trees = [{ path: run.repo, branch: 'main' }, { path: run.worktree, branch: 'side' }]
  const now = new Date().toISOString()
  const app = { ...run, id: 'app', agent: 'project/qa', task: 'Review', status: 'waiting', started: now, ended: '' } as Run
  const chat: Session = { ...session, last: now, spans: [[now, now]], turnOver: false }
  const sub = { ...chat, log: 'sub', parent: chat.id, agent: 'helper', cwd: run.repo + '/src', branch: 'old' }
  const idle = { ...session, log: 'old', last: new Date(Date.now() - 3_600_000).toISOString() }
  const items = mapActivity(trees, [chat, sub, idle, { ...sub, log: 'batch', headless: true }], [app])
  assert.deepEqual(items.map((a) => [a.agent, a.state, a.path]), [
    ['helper', 'run', run.repo], ['qa', 'wait', run.worktree],
  ])
  assert.equal(mapActivity(trees, [], [{ ...app, check: true }])[0].path, run.repo)
  assert.equal(mapActivity(trees, [{ ...sub, cwd: run.repo + '.worktrees/removed' }], [])[0].path, undefined)
  assert.deepEqual(mapActivity(trees, [], [{ ...app, status: 'finished' }]), [])
})

test('one matching session gives model, effort and tokens from the log', () => {
  assert.deepEqual(findUsed(run, [session]), logged)
  assert.deepEqual(findUsed(run, [{ ...session, spans: [[run.ended, run.ended]] }]), logged)
})

test('a check matches sessions in the repo folder', () => {
  assert.deepEqual(findUsed({ ...run, check: true }, [session, { ...session, cwd: run.repo }]), logged)
})

test('no session falls back to what was asked', () => {
  assert.deepEqual(findUsed(run, []), asked)
})

test('several matching sessions fall back to what was asked', () => {
  assert.deepEqual(findUsed(run, [session, { ...session, id: 'other', model: 'other-model' }]), asked)
})

test('a subagent session never matches', () => {
  assert.deepEqual(findUsed(run, [{ ...session, parent: 'parent' }]), asked)
})

test('sessions in another tool or folder never match', () => {
  assert.deepEqual(findUsed(run, [{ ...session, tool: 'Codex' }, { ...session, cwd: `${run.worktree}/src` }]), asked)
})

test('a session that started more than 5 seconds before the run does not match', () => {
  assert.deepEqual(findUsed(run, [{ ...session, spans: [['2026-11-01T09:59:59.999Z', run.ended], [run.started, run.ended]] }]), asked)
})

test('a session without a start or starting after the run ended does not match', () => {
  assert.deepEqual(findUsed(run, [{ ...session, spans: [] }, { ...session, spans: [['2026-11-01T10:05:00.001Z', '2026-11-01T10:06:00Z']] }]), asked)
})

test('a run with no end time uses the fallback', () => {
  assert.deepEqual(findUsed({ ...run, ended: '' }, [session]), asked)
})

test('nothing asked and nothing found is from none', () => {
  assert.deepEqual(findUsed({ ...run, model: '', effort: undefined }, []), { model: '', effort: '', tokens: null, from: 'none' })
})

const reading = (time: string, short: number, week: number, resetChanged = false): Limits => ({
  at: `2026-11-01T${time}Z`,
  windows: [
    { minutes: 300, used: short, resets: Date.parse(resetChanged ? '2026-11-01T19:00:00Z' : '2026-11-01T14:00:00Z') / 1000 },
    { minutes: 10080, used: week, resets: Date.parse('2026-11-06T10:00:00Z') / 1000 },
  ],
})

test('Codex plan usage comes from two readings in the matched run and compares each window separately', () => {
  const codex = { ...run, tool: 'Codex' as const }
  const firstLimits = reading('10:00:30', 20, 10.1)
  const limits = reading('10:04:59', 23, 10.2)
  const chat = { ...session, tool: codex.tool, firstLimits, limits }
  assert.deepEqual(codexPlanUsage(codex, [chat]), { fiveHour: 3, week: 0.1 })
  assert.deepEqual(codexPlanUsage(codex, [{ ...chat, limits: reading('10:04:59', 1, 10.1, true) }]), { week: 0 })
  assert.equal(codexPlanUsage(codex, [chat, { ...chat, id: 'other' }]), null)
  assert.equal(codexPlanUsage(codex, [{ ...chat, firstLimits: limits }]), null)
  assert.equal(codexPlanUsage(codex, [{ ...chat, limits: reading('10:10:00', 24, 11) }]), null)
})

test('Claude plan usage needs a fresh baseline and a later widget reading within the run', () => {
  const before = reading('09:58:00', 20, 10)
  const after = reading('10:04:50', 22, 10.5)
  assert.deepEqual(claudePlanUsage(run, before, after), { fiveHour: 2, week: 0.5 })
  assert.equal(claudePlanUsage(run, reading('09:45:00', 20, 10), after), null)
  assert.equal(claudePlanUsage(run, before, before), null)
  assert.equal(claudePlanUsage(run, before, reading('10:05:01', 22, 10.5)), null)
  assert.equal(claudePlanUsage(run, before, reading('10:04:50', 19, 9.5)), null)
})

test('Claude headless quota events can provide both windows without the widget', () => {
  const first = reading('10:00:30', 20, 10)
  const windows = (short: number, week: number) => ({
    five_hour: { utilization: short, resetsAt: first.windows[0].resets },
    seven_day: { utilization: week, resetsAt: first.windows[1].resets },
    seven_day_overage_included: { utilization: 0.9, resetsAt: first.windows[1].resets },
  })
  const event = (rate_limit_info: object, at: string) => claudeStreamLimits(JSON.stringify({ type: 'rate_limit_event', rate_limit_info }), at)!
  assert.deepEqual(event({ unifiedWindows: windows(0.2, 0.1) }, first.at), first)
  const last = event({ unifiedWindows: windows(0.235, 0.12) }, '2026-11-01T10:04:00Z')
  assert.deepEqual(claudePlanUsage(run, null, null, [first, last]), { fiveHour: 3.5, week: 2 })
  const singleWeek = event({ rateLimitType: 'seven_day', utilization: 0.12, resetsAt: first.windows[1].resets }, last.at)
  assert.deepEqual(claudePlanUsage(run, null, null, [first, singleWeek]), { week: 2 })
  assert.equal(claudeStreamLimits('{"type":"rate_limit_event","rate_limit_info":{"rateLimitType":"overage","utilization":0.2}}', first.at), null)
})

test("runSessions finds a run's own chat, also while the run is still going", () => {
  const other = { ...session, cwd: '/elsewhere' }
  assert.deepEqual([...runSessions([run], [session, other])], [session])
  assert.deepEqual([...runSessions([{ ...run, ended: '' }], [session, other])], [session])
})
