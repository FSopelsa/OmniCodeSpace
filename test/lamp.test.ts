import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session } from '../server/sessions.ts'
import { sessionLamp } from '../src/lamp.ts'

const chat = (minutesAgo: number, over: Partial<Session> = {}): Session => ({
  tool: 'Claude Code', id: 'a', log: 'a.jsonl', title: '', model: '', effort: '', cwd: '', branch: '', last: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  spans: [], tokens: { input: 0, cached: 0, output: 0 }, agent: '', parent: '', turnOver: false, ...over,
})

test('a lamp is green while the agent works and amber once it hands the turn back', () => {
  assert.equal(sessionLamp(chat(1)), 'run')
  assert.equal(sessionLamp(chat(1, { turnOver: true })), 'wait')
})

test('lamps go dark after 10 quiet minutes, except a chat waiting on a prompt', () => {
  assert.equal(sessionLamp(chat(11)), 'off')
  assert.equal(sessionLamp(chat(11, { turnOver: true })), 'off')
  assert.equal(sessionLamp(chat(90, { turnOver: true, asking: true })), 'wait')
})
