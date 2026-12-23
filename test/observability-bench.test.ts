import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from '../server/git.ts'
import { startRun } from '../server/runs.ts'
import { benchmark, ended, order, sample, trial, trialOptions } from '../server/observability/benchmarks.ts'
import { cost } from '../server/observability/changes.ts'
import { efficiency, scores, stats } from '../src/runtime-models.ts'

test('explicit launch budget, same tool, different models, five alternating rounds', () => {
  const input = { models: ['alpha', 'beta'], task: 'Improve', tool: 'Codex', category: 'perf', budget: 2 }
  assert.throws(() => trialOptions(input), /Approve/)
  assert.throws(() => trialOptions({ ...input, approved: true, budget: 1 }), /two launches/)
  trialOptions({ ...input, approved: true })
  assert.deepEqual(order(2), [[0, 1], [1, 0], [0, 1], [1, 0], [0, 1]])
  assert.equal(cost('', 'actual'), undefined)
  assert.deepEqual(cost(0, 'estimated'), { usd: 0, kind: 'estimated' })
  assert.throws(() => cost(-1, 'estimated'))
})

test('failed acceptance tests never produce measurements', async () => {
  await assert.rejects(sample(process.cwd(), { harness: 'function test() {throw Error()}', script: '', controls: '' }), /Acceptance/)
})

test('real k6 loopback smoke test', { skip: !process.env.OMNI_K6 }, async () => {
  const harness = await readFile(new URL('fixtures/benchmark.mjs', import.meta.url), 'utf8')
  const script = await readFile(new URL('../server/observability/http.k6.js', import.meta.url), 'utf8')
  const data = await sample(process.cwd(), { harness, script, controls: '' })
  assert.ok(data.p95 >= 0 && data.rps > 0 && data.memory > 0)
})

test('model evidence separates variability, spend and efficiency', () => {
  assert.deepEqual(stats([1, 2, 3]), { n: 3, mean: 2, sd: 1 })
  assert.equal(efficiency(8, cost('0.8', 'actual')), 10)
  assert.equal(efficiency(8, cost(0, 'estimated')), undefined)
  assert.equal(efficiency(8), undefined)
  assert.equal(efficiency(undefined, cost(3, 'actual')), undefined)
})

test('pinned harness benchmarks a real isolated run and rejects control drift', { skip: !process.env.OMNI_K6, timeout: 90000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'omni-trial-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'demo')
  mkdirSync(join(repo, '.omni'), { recursive: true })
  copyFileSync(new URL('fixtures/benchmark.mjs', import.meta.url), join(repo, '.omni/benchmark.mjs'))
  await git(repo, 'init')
  await git(repo, 'add', '.')
  await git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'fixture')
  const base = await git(repo, 'rev-parse', 'HEAD')
  const input = { base, task: 'Improve', tool: 'Codex', category: 'perf', environment: 'dev', approved: true, budget: 2, models: ['alpha', 'beta'] }
  const b = await trial(repo, input)
  const controls = b.controls
  b.controls = 'different'
  await assert.rejects(benchmark(repo, b, () => {}), /environment changed/)
  b.controls = controls
  const run = await ended(await startRun(repo, { ...input, revision: base, model: 'alpha', home: root }, '', [process.execPath, ['-e', "require('fs').writeFileSync('.omni/benchmark.mjs','throw Error()')"]]))
  assert.match(run.result!, /^tree-/)
  Object.assign(b.candidates[1], { run: run.id, revision: run.result })
  b.candidates[2].failure = 'Tests failed'
  await benchmark(repo, b, () => {})
  b.finished = true
  const rows = scores(b)
  assert.equal(rows[1].samples.length, 5, rows[1].failure ?? 'Expected five measured rounds')
  assert.ok(rows[1].values)
  assert.equal(rows[1].value, undefined)
  assert.equal(rows[2].values, undefined)
})
