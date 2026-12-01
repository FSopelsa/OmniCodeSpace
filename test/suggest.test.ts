import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Fields, Version } from '../server/agents.ts'
import type { AaModel, Candidate } from '../server/benchmarks.ts'
import type { Rating } from '../server/ratings.ts'
import { applyPick, defaultWeights, rank, readWeights, saveWeights, type Weights, type WeightsEntry } from '../server/suggest.ts'

const quality: Weights = { quality: 1, cost: 0, speed: 0, focus: ['general'] }
const date = '2026-11-30T00:00:00.000Z'
const older = '2026-11-17T00:00:00.000Z'
const version: Version = {
  tool: 'Claude Code', file: 'example.md', stamp: 'original', readable: true,
  description: 'Example agent', model: 'sonnet', effort: 'low', tools: ['Read'], instructions: 'Review the code.',
}
const pick = { model: 'claude-opus-5-5', effort: 'high', dataAsOf: older }

test('apply writes only model and effort', async (t) => {
  const save = t.mock.fn(async (_fields: Fields) => {})
  const record = t.mock.fn(async (_applied: NonNullable<WeightsEntry['applied']>) => assert.equal(save.mock.callCount(), 1))
  await applyPick(save, record, version, pick, date)
  assert.deepEqual(save.mock.calls[0].arguments, [{
    description: version.description, tools: version.tools, instructions: version.instructions,
    model: pick.model, effort: pick.effort,
  }])
  assert.deepEqual(record.mock.calls.map((call) => call.arguments), [[{
    tool: version.tool, model: pick.model, effort: pick.effort, at: date, dataAsOf: older,
  }]])
})

test('apply with a stale stamp records nothing', async (t) => {
  const stale = Object.assign(new Error('example.md changed on disk.'), { status: 409 })
  const record = t.mock.fn(async () => {})
  await assert.rejects(applyPick(async () => { throw stale }, record, version, pick, date), stale)
  assert.equal(record.mock.callCount(), 0)
})

function candidate(model: string, values: Partial<AaModel> = {}): Candidate {
  return {
    tool: 'Codex', model, effort: 'high', evals: [], arena: [],
    aa: {
      slug: model, name: model, creator: 'OpenAI', released: date,
      intelligence: 30, engineering: null, costPerTask: null, outputSpeed: null,
      priceIn: null, priceOut: null, ...values,
    },
  }
}

function rating(model: string, stars: number, at: string, fields: Partial<Rating> = {}): Rating {
  return {
    stars, at, project: 'example', agent: 'user/implementer', tool: 'Codex', model,
    effort: 'high', tokens: null, status: 'finished', started: older, ended: older, ...fields,
  }
}

async function weightsPath(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'omni-weights-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return join(dir, 'weights.json')
}

test('scales each metric between the lowest and highest candidate', () => {
  const candidates = [30, 45, 60].map((intelligence) => candidate(String(intelligence), { intelligence }))
  assert.deepEqual(rank(candidates, quality, [], []).map(({ model, score }) => [model, score]), [
    ['60', 1], ['45', 0.5], ['30', 0],
  ])
})

test('cost is on a log scale and cheaper is better', () => {
  const candidates = [1, 10, 100].map((costPerTask) => candidate(String(costPerTask), { costPerTask }))
  assert.deepEqual(rank(candidates, { ...quality, quality: 0, cost: 1 }, [], []).map(({ model, score }) => [model, score]), [
    ['1', 1], ['10', 0.5], ['100', 0],
  ])
})

test('a missing metric is scored on the rest and marked partial', () => {
  const candidates = [
    candidate('complete', { costPerTask: 10, outputSpeed: 10 }),
    candidate('partial', { intelligence: 60, outputSpeed: 20 }),
  ]
  const [row] = rank(candidates, { ...quality, cost: 2, speed: 3 }, [], [])
  assert.equal(row.model, 'partial')
  assert.equal(row.score, 1)
  assert.deepEqual(row.partial, ['cost'])
})

test('quality counts a missing focus value as the lowest score and reports it', () => {
  const candidates = [
    candidate('general', { intelligence: 60 }),
    candidate('both', { intelligence: 45, engineering: 700 }),
    candidate('engineering', { engineering: 900 }),
  ]
  const rows = rank(candidates, { ...quality, focus: ['general', 'engineering'] }, [], [])
  assert.deepEqual(rows.map(({ model, score, partial }) => [model, score, partial]), [
    ['general', 0.5, ['engineering']], ['engineering', 0.5, []], ['both', 0.25, []],
  ])
})

test('a model with only τ-bench does not outrank a model with full data', () => {
  const candidates = [
    candidate('old', { intelligence: null }),
    candidate('new', { intelligence: 60 }),
    candidate('low', { intelligence: 30 }),
  ]
  candidates.forEach((cand, i) => cand.evals.push({ model: cand.model, type: 'tau_bench_verified_airline', accuracy: [0.9, 0.8, 0.7][i], costPerTask: 0.1, asOf: older }))
  const rows = rank(candidates, { ...quality, focus: ['general', 'tooluse'] }, [], [])
  assert.deepEqual(rows.map(({ model, score }) => [model, Math.round(score * 100) / 100]), [['new', 0.75], ['old', 0.5], ['low', 0]])
})

test('leaves out a candidate with no quality metric', () => {
  const candidates = [candidate('unrated', { intelligence: null, costPerTask: 1 }), candidate('rated')]
  assert.deepEqual(rank(candidates, { ...quality, quality: 0, cost: 1 }, [], []).map(({ model, score }) => [model, score]), [['rated', 0]])
})

test('cost comes only from AA, τ-bench cost is shown but not scored', () => {
  const candidates = [candidate('tau-only'), candidate('aa', { costPerTask: 10 }), candidate('aa-cheap', { costPerTask: 1 })]
  for (const cand of candidates) {
    cand.evals.push({ model: cand.model, type: 'tau_bench_verified_airline', accuracy: 0.8, costPerTask: 0.01, asOf: older })
  }
  const rows = rank(candidates, { ...quality, quality: 0, cost: 1, focus: ['tooluse'] }, [], [])
  assert.deepEqual(Object.fromEntries(rows.map(({ model, score }) => [model, score])), { 'aa-cheap': 1, aa: 0, 'tau-only': 0 })
  const tauOnly = rows.find(({ model }) => model === 'tau-only')
  assert.deepEqual(tauOnly?.partial, ['cost'])
  assert.ok(tauOnly?.numbers.some((entry) => entry.source === 'openrouter' && entry.value === 0.01 && entry.asOf === older && entry.allEfforts))
})

test('design uses only the three named categories and preserves source dates', () => {
  const candidates = [candidate('a'), candidate('b')]
  const categories = ['codecategories', 'website', 'uicomponent', 'other']
  for (const [index, cand] of candidates.entries()) {
    cand.arena = categories.map((category, i) => ({ model: cand.model, category, elo: (index ? [900, 1300, 1300, 0] : [1100, 1100, 1100, 10000])[i] }))
  }
  const sources = {
    aa: { asOf: date, fetchedAt: date, models: [] },
    openrouter: { asOf: older, fetchedAt: date, evals: [], arena: [] },
  }
  const rows = rank(candidates, { ...quality, focus: ['design'] }, [], [], sources)
  assert.deepEqual(rows.map(({ model, score }) => [model, score]), [['b', 1], ['a', 0]])
  assert.ok(rows[0].numbers.some((entry) => entry.source === 'aa' && entry.value === 30 && entry.asOf === date))
  assert.ok(rows[0].numbers.some((entry) => entry.source === 'openrouter' && entry.value === 1300 && entry.asOf === older && entry.allEfforts))
})

test('stars never change the score', () => {
  const candidates = [candidate('lower'), candidate('higher', { intelligence: 60 })]
  const scores = (ratings: Rating[]) => rank(candidates, quality, ratings, []).map(({ model, score }) => [model, score])
  assert.deepEqual(scores([rating('lower', 5, date), rating('higher', 1, date)]), scores([]))
})

test('stars group by tool, model and effort with average, count and latest date', () => {
  const candidateRow = candidate('example')
  const ratings = [
    rating('example', 3, date), rating('example', 4, older), rating('other', 5, date),
    rating('example', 1, date, { effort: 'medium' }), rating('example', 1, date, { tool: 'Claude Code' }),
  ]
  const [row] = rank([candidateRow], quality, ratings, [])
  assert.deepEqual(row.stars, { avg: 3.5, count: 2, latest: date })
  assert.equal(rank([candidateRow], quality, [], [])[0].stars, null)
})

test('usedHere matches seen models and rank returns only the top ten', () => {
  const candidates = Array.from({ length: 11 }, (_, i) => candidate(`model-${i}`, { intelligence: i }))
  const rows = rank(candidates, quality, [], ['model-10'])
  assert.equal(rows.length, 10)
  assert.equal(rows[0].model, 'model-10')
  assert.equal(rows[0].usedHere, true)
  assert.equal(rows[1].usedHere, false)
  assert.equal(rows.at(-1)?.model, 'model-1')
})

test('refuses weights that are all zero', async (t) => {
  const file = await weightsPath(t)
  await assert.rejects(saveWeights('user/example', { weights: { ...quality, quality: 0 } }, file), /zero/i)
  assert.deepEqual(await readWeights(file), {})
})

test('refuses a focus outside the four', async (t) => {
  const file = await weightsPath(t)
  for (const focus of [[], ['other']] as unknown as Weights['focus'][]) {
    await assert.rejects(saveWeights('user/example', { weights: { ...quality, focus } }, file), /focus/i)
  }
})

test('refuses sliders outside whole numbers 0 to 10', async (t) => {
  const file = await weightsPath(t)
  for (const cost of [-1, 11, 0.5]) {
    await assert.rejects(saveWeights('user/example', { weights: { ...quality, cost } }, file), /0 to 10/)
  }
})

test('default weights by name, other names get 6/5/3 General and Tool use', () => {
  const defaults = {
    implementer: [8, 5, 2, ['general', 'engineering', 'tooluse']],
    'bug-fixer': [8, 5, 2, ['general', 'engineering', 'tooluse']],
    reviewer: [9, 3, 1, ['general', 'engineering']],
    'test-writer': [6, 7, 2, ['engineering', 'tooluse']],
    'docs-writer': [5, 7, 4, ['general']],
    other: [6, 5, 3, ['general', 'tooluse']],
  }
  for (const [name, expected] of Object.entries(defaults)) {
    const { quality, cost, speed, focus } = defaultWeights(name)
    assert.deepEqual([quality, cost, speed, focus], expected)
  }
})

test('partial saves preserve weights, applied picks and other agents', async (t) => {
  const file = await weightsPath(t)
  const agent = 'project/C:/example/reviewer'
  const applied = { tool: 'Codex', model: 'example', effort: 'high', at: date, dataAsOf: older } as const
  const [pick, other] = await Promise.all([
    saveWeights(agent, { applied }, file),
    saveWeights('user/other', { weights: quality }, file),
  ])
  assert.deepEqual(pick.weights, defaultWeights('reviewer'))
  assert.ok(Number.isFinite(Date.parse(pick.savedAt)))
  const saved = await saveWeights(agent, { weights: quality }, file)
  assert.deepEqual(saved.applied, applied)
  assert.deepEqual(await readWeights(file), { [agent]: saved, 'user/other': other })
  await assert.rejects(saveWeights(agent, { applied: { ...applied, effort: 'ultra' } }, file), /effort/i)
})

test('an unreadable weights file is left alone', async (t) => {
  const file = await weightsPath(t)
  for (const contents of ['{broken', '{"user/example":{"weights":{}}}']) {
    await writeFile(file, contents)
    await assert.rejects(readWeights(file), /couldn't be read/)
    await assert.rejects(saveWeights('user/example', { weights: quality }, file), /couldn't be read/)
    assert.equal(await readFile(file, 'utf8'), contents)
  }
})
