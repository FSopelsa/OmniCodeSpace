import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Card } from '../server/cards.ts'
import type { Order } from '../server/orders.ts'
import type { Run } from '../server/runs.ts'
import type { RosterSession } from '../src/roster.ts'
import { cardAlerts, chatAlerts, fresh, orderAlerts, runAlerts, type Alert } from '../src/alerts.ts'

const SECRET = 'rm -rf secret.txt'
const now = () => new Date().toISOString()
const chat = (over: Partial<RosterSession>): RosterSession => ({
  tool: 'Claude Code', id: 'c1', log: 'c1.jsonl', title: SECRET, model: '', effort: '', cwd: 'C:/Work/Shop', branch: 'feat', last: now(), spans: [],
  tokens: { input: 0, cached: 0, output: 0 }, agent: '', parent: '', turnOver: true, project: 'Shop', ...over,
})
const run = (over: Partial<Run>): Run => ({
  id: 'r1', tool: 'Codex', repo: 'C:/Work/Shop', project: 'Shop', branch: 'omni/x', worktree: '', base: '', task: SECRET, model: '', status: 'running',
  started: now(), ended: '', ask: SECRET, lines: [{ kind: 'say', text: SECRET }], ...over,
} as Run)
const order = (over: Partial<Order>): Order => ({
  repo: 'C:/Work/Shop', project: 'Shop', branch: 'omni/orders/a', state: 'open', to: 'Claude Code', ask: '', title: SECRET, text: SECRET, author: 'Ann', date: now(), sha: 'abc', model: '', signed: '', ...over,
})
const card = (over: Partial<Card>): Card => ({
  key: 'k1', title: SECRET, project: 'Shop', branch: 'omni/x', state: 'needs you', reason: SECRET, isNew: false, fixed: 0, total: null, maybe: [], runs: [], dirty: false, unpushed: 0, worktree: '', ...over,
})
const keys = (alerts: Alert[]) => alerts.map((a) => a.key)

test('notifies only what changed since the last poll, and nothing on the first', () => {
  const a = { key: 'a', title: '', body: '', open: { view: 'roster' as const } }
  const b = { ...a, key: 'b' }
  assert.deepEqual(fresh(undefined, [a]), [])
  assert.deepEqual(keys(fresh(new Set(['a']), [a, b])), ['b'])
  assert.deepEqual(fresh(new Set(['a', 'b']), [a, b]), [])
  // A state that went away and came back is a new change.
  assert.deepEqual(keys(fresh(new Set(['b']), [a, b])), ['a'])
})

test('an amber Claude Code or Codex chat notifies, but not a working one or a headless run', () => {
  const alerts = chatAlerts([
    chat({}),
    chat({ log: 'working.jsonl', turnOver: false }),
    chat({ log: 'codex.jsonl', tool: 'Codex' }),
    chat({ log: 'run.jsonl', headless: true }),
  ])
  assert.deepEqual(alerts, [
    { key: 'chat:c1.jsonl', title: 'Shop', body: 'Claude Code is waiting for you', open: { view: 'roster', chat: 'c1.jsonl' } },
    { key: 'chat:codex.jsonl', title: 'Shop', body: 'Codex is waiting for you', open: { view: 'roster', chat: 'codex.jsonl' } },
  ])
  assert.equal(chatAlerts([chat({ agent: 'builder' })])[0].body, 'builder is waiting for you')
})

test('a run notifies when it waits for Allow push, finishes or fails', () => {
  const alerts = runAlerts([run({}), run({ id: 'w', status: 'waiting', agent: 'user/fixer' }), run({ id: 'f', status: 'finished' }), run({ id: 'x', status: 'failed' }), run({ id: 's', status: 'stopped' })])
  assert.deepEqual(alerts.map((a) => [a.key, a.body, a.open.run]), [
    ['run:w:waiting', 'fixer waits for Allow push', 'w'],
    ['run:f:finished', 'Codex finished', 'f'],
    ['run:x:failed', 'Codex failed', 'x'],
  ])
})

test('orders and reports under Needs you notify', () => {
  assert.deepEqual(keys(orderAlerts([order({}), order({ sha: 'def', state: 'ready' }), order({ sha: 'run', state: 'running' })])), ['order:C:/Work/Shop:omni/orders/a:abc:open', 'order:C:/Work/Shop:omni/orders/a:def:ready'])
  assert.deepEqual(keys(cardAlerts([card({}), card({ key: 'k2', state: 'done', isNew: true }), card({ key: 'k3', state: 'working' })])), ['card:k1', 'card:k2'])
  assert.equal(orderAlerts([order({ ask: 'Other' })])[0].body, 'A question for Claude Code waits for you')
})

test('no notification carries prompt text, commands, file names or order text', () => {
  const all = [
    ...chatAlerts([chat({})]),
    ...runAlerts([run({ status: 'waiting' })]),
    ...orderAlerts([order({})]),
    ...cardAlerts([card({})]),
  ]
  assert.equal(all.length, 4)
  assert.doesNotMatch(JSON.stringify(all.map((a) => [a.title, a.body])), /secret/i)
})
