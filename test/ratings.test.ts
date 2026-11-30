import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { agentKey, rateRun, readRatings } from '../server/ratings.ts'
import type { Run } from '../server/runs.ts'
import type { Session } from '../server/sessions.ts'

const run: Run = {
  id: 'run-1', tool: 'Codex', repo: 'C:/Work/Shop', project: 'Shop', branch: 'task',
  worktree: 'C:/Work/Shop.worktrees/task', base: 'main', task: 'Private task', model: 'asked-model',
  effort: 'medium', agent: 'project/implementer', status: 'finished',
  started: '2026-11-30T10:00:00Z', ended: '2026-11-30T10:05:00Z', ask: '', lines: [],
  used: { model: 'logged-model', effort: 'high', tokens: { input: 20, cached: 30, output: 7 }, from: 'log' },
}

async function ratingsPath(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'omni-ratings-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return join(dir, 'ratings.json')
}

test('saves the rating date and what really ran', async (t) => {
  const file = await ratingsPath(t)
  assert.deepEqual(await readRatings(file), {})
  const before = Date.now()
  const rating = await rateRun(run, 4, file)
  assert.ok(Date.parse(rating.at) >= before && Date.parse(rating.at) <= Date.now())
  assert.deepEqual(await readRatings(file), { [run.id]: {
    stars: 4, at: rating.at, project: 'Shop', agent: 'project/C:/Work/Shop/implementer', tool: 'Codex',
    model: 'logged-model', effort: 'high', tokens: { input: 20, cached: 30, output: 7 },
    status: 'finished', started: run.started, ended: run.ended,
  } })
})

test('rating again replaces stars and date', async (t) => {
  const file = await ratingsPath(t)
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T10:00:00Z') })
  const first = await rateRun(run, 1, file)
  t.mock.timers.tick(1000)
  const second = await rateRun(run, 5, file)
  assert.equal(first.at, '2026-12-01T10:00:00.000Z')
  assert.deepEqual(await readRatings(file), { [run.id]: { ...first, stars: 5, at: '2026-12-01T10:00:01.000Z' } })
  assert.equal(second.stars, 5)
})

test('refuses stars outside whole numbers 1 to 5', async (t) => {
  const file = await ratingsPath(t)
  for (const stars of [0, 6, 2.5, '3'] as number[]) {
    await assert.rejects(rateRun(run, stars, file), /whole number from 1 to 5/)
  }
  assert.deepEqual(await readRatings(file), {})
})

test('refuses a run still running or waiting', async (t) => {
  const file = await ratingsPath(t)
  for (const status of ['running', 'waiting'] as const) {
    await assert.rejects(rateRun({ ...run, status, ended: '' }, 3, file), /ended run/)
  }
  assert.deepEqual(await readRatings(file), {})
})

test('an unreadable file is never written over', async (t) => {
  const file = await ratingsPath(t)
  for (const text of ['{oops', 'null', '[]', '{"run-1":null}']) {
    await writeFile(file, text)
    const error = { message: `The ratings file couldn't be read, so left alone: ${file}` }
    await assert.rejects(readRatings(file), error)
    await assert.rejects(rateRun(run, 3, file), error)
    assert.equal(await readFile(file, 'utf8'), text)
  }
})

test('agentKey adds the repo to project agents and uses slashes for plugin agents', () => {
  assert.equal(agentKey(run), 'project/C:/Work/Shop/implementer')
  assert.equal(agentKey({ ...run, agent: 'plugin/tools:builder' }), 'plugin/tools/builder')
  assert.equal(agentKey({ ...run, agent: 'user/builder' }), 'user/builder')
  assert.equal(agentKey({ ...run, agent: 'built-in/implementer' }), 'built-in/implementer')
  assert.equal(agentKey({ ...run, agent: undefined }), '')
})

test('looks up a run saved before used existed when it is rated', async (t) => {
  const file = await ratingsPath(t)
  const session: Session = {
    id: 'session', tool: run.tool, cwd: run.worktree, model: 'old-log-model', effort: 'low', log: '',
    title: '', branch: run.branch, last: run.ended, spans: [[run.started, run.ended]],
    tokens: { input: 8, cached: 2, output: 3 }, agent: '', parent: '', turnOver: true,
  }
  const old = { ...run, used: undefined }
  const rating = await rateRun(old, 3, file, async () => [session])
  assert.deepEqual([rating.model, rating.effort, rating.tokens], [session.model, session.effort, session.tokens])
  const fallback = await rateRun(old, 3, file, async () => { throw new Error('Logs unavailable') })
  assert.deepEqual([fallback.model, fallback.effort, fallback.tokens], [run.model, run.effort, null])
})

test('rates a run lost on restart using what was asked', async (t) => {
  const file = await ratingsPath(t)
  const sessions = t.mock.fn(async () => [])
  const rating = await rateRun({ ...run, used: undefined, status: 'stopped', ended: '' }, 3, file, sessions)
  assert.equal(sessions.mock.callCount(), 0)
  assert.deepEqual([rating.model, rating.effort, rating.tokens], [run.model, run.effort, null])
})

test('leaves unsupported logged effort empty', async (t) => {
  const file = await ratingsPath(t)
  const rating = await rateRun({ ...run, used: { ...run.used!, effort: 'ultra' } }, 3, file)
  assert.deepEqual([rating.model, rating.effort], [run.used?.model, ''])
})

test('simultaneous ratings keep both entries', async (t) => {
  const file = await ratingsPath(t)
  const [first, second] = await Promise.all([rateRun(run, 2, file), rateRun({ ...run, id: 'run-2' }, 4, file)])
  assert.deepEqual(await readRatings(file), { [run.id]: first, 'run-2': second })
})
