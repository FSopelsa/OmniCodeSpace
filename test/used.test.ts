import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session } from '../server/sessions.ts'
import { findUsed } from '../server/used.ts'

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
