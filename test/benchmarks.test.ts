import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { candidates, orModel, readBench, refresh, splitSlug, type AaModel, type Bench } from '../server/benchmarks.ts'

const now = Date.parse('2026-11-30T12:00:00Z')
const week = 7 * 86_400_000
const aaUrl = 'https://artificialanalysis.ai/api/v2/language/models/free'
const orUrl = 'https://openrouter.ai/api/v1/benchmarks'
const aaKey = 'test-aa-secret'
const orKey = 'test-or-secret'
const model: AaModel = {
  slug: 'claude-opus-5-5', name: 'Claude Opus 5.5 (Max, Default Fallback)', creator: 'Anthropic', released: '2026-09-21',
  intelligence: 52, engineering: 54, costPerTask: 0.34, outputSpeed: 123, priceIn: 5, priceOut: null,
}
const rawModel = {
  slug: model.slug, name: model.name, model_creator: { name: model.creator }, release_date: model.released,
  evaluations: { artificial_analysis_intelligence_index: 52, artificial_analysis_engineering_index: 54 },
  artificial_analysis_intelligence_index_cost: { cost_per_task: { total_cost: 0.34 } },
  performance: { median_output_tokens_per_second: 123 },
  pricing: { price_1m_input_tokens: 5, price_1m_output_tokens: null },
}
const evalItem = {
  source: 'openrouter', model_permaslug: 'anthropic/claude-opus-5.5-20260921',
  benchmark_type: 'tau_bench_verified_airline', accuracy: 0.75, avg_cost_per_task: 0.34,
}
const evalDate = '2026-11-17T00:00:00Z'
const evals = [{ model: 'claude-opus-5-5', type: 'tau_bench_verified_airline', accuracy: 0.75, costPerTask: 0.34, asOf: evalDate }]
const arena = [{ model: 'claude-opus-5-5', category: 'website', elo: 1280 }]

function aaPage(data: unknown[], has_more = false) {
  return Response.json({ data, pagination: { has_more } })
}

function routerResponse(input: RequestInfo | URL) {
  if (String(input) === `${orUrl}?source=openrouter`) {
    return Response.json({ meta: { as_of: evalDate }, data: [
      evalItem, { ...evalItem, benchmark_type: 'search_qa' }, { ...evalItem, source: 'artificial-analysis' },
    ] })
  }
  assert.equal(String(input), `${orUrl}?source=design-arena`)
  return Response.json({ meta: { as_of: '2026-11-20T00:00:00Z' }, data: [
    { source: 'design-arena', model_permaslug: evalItem.model_permaslug, category: 'website', elo: 1280 },
  ] })
}

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'omni-benchmarks-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  t.mock.method(globalThis, 'fetch', () => assert.fail('Benchmark tests must inject a fetcher'))
  for (const [name, value] of [['OMNI_AA_KEY', aaKey], ['OMNI_OPENROUTER_KEY', orKey], ['OMNI_BENCHMARKS', join(dir, 'benchmarks.json')]]) {
    const previous = process.env[name]
    process.env[name] = value
    t.after(() => {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    })
  }
  return join(dir, 'benchmarks.json')
}

test('splitSlug maps supported efforts and rejects other variants', () => {
  assert.deepEqual(splitSlug('gpt-6-2-sol-xhigh', ''), { model: 'gpt-6-2-sol', effort: 'xhigh' })
  assert.deepEqual(splitSlug('claude-opus-5-5-high', ''), { model: 'claude-opus-5-5', effort: 'high' })
  assert.deepEqual(splitSlug(model.slug, model.name), { model: model.slug, effort: 'max' })
  assert.equal(splitSlug('gpt-6-sol-non-reasoning', ''), null)
  assert.equal(splitSlug('claude-opus-4-6-adaptive', ''), null)
  assert.equal(splitSlug('gpt-6-sol-daybreak-blue', 'GPT-6 Sol (Daybreak Blue, max)'), null)
  assert.equal(splitSlug('claude-sonnet-4-6', '(Non-reasoning, High)'), null)
})

test('orModel removes provider and date and normalizes dots', () => {
  assert.equal(orModel('anthropic/claude-opus-5.5-20260921'), 'claude-opus-5-5')
  assert.equal(orModel('openai/gpt-6.1-sol-20260929'), 'gpt-6-1-sol')
})

test('Codex candidates use cached Codex spelling and only efforts in AA data', () => {
  const models = ['low', 'medium', 'high', 'xhigh', 'max'].map((effort) => ({
    ...model, slug: effort === 'max' ? 'gpt-6-2-sol' : `gpt-6-2-sol-${effort}`, name: 'GPT-6.2 Sol (Max)', creator: 'OpenAI',
  }))
  const rows = candidates({ aa: { asOf: '', fetchedAt: '', models } }, 'Codex', ['gpt-6.2-sol', 'gpt-reserve'], now)
  assert.deepEqual(rows.map(({ model, effort }) => [model, effort]), [
    ['gpt-6.2-sol', 'low'], ['gpt-6.2-sol', 'medium'], ['gpt-6.2-sol', 'high'], ['gpt-6.2-sol', 'xhigh'], ['gpt-6.2-sol', 'max'],
  ])
})

test('Claude candidates require a recent Anthropic model and share OpenRouter data across efforts', () => {
  const models = [
    model, { ...model, slug: `${model.slug}-high` }, { ...model, slug: 'claude-haiku-5-5', creator: 'Other' },
    { ...model, slug: 'claude-opus-4-5', released: '2025-11-29' }, { ...model, slug: 'claude-unknown-5-5' },
  ]
  const rows = candidates({ aa: { asOf: '', fetchedAt: '', models }, openrouter: { asOf: evalDate, fetchedAt: '', evals, arena } }, 'Claude Code', [], now)
  assert.deepEqual(rows.map(({ model, effort, evals, arena }) => ({ model, effort, evals, arena })), [
    { model: 'claude-opus-5-5', effort: 'max', evals, arena }, { model: 'claude-opus-5-5', effort: 'high', evals, arena },
  ])
})

test('pages AA until has_more false and counts skipped slugs', async (t) => {
  await setup(t)
  delete process.env.OMNI_OPENROUTER_KEY
  const requests: string[] = []
  const result = await refresh({ now, fetcher: async (input, init) => {
    requests.push(String(input))
    assert.equal(new Headers(init?.headers).get('x-api-key'), aaKey)
    assert.equal(init?.redirect, 'error')
    return requests.length === 1 ? aaPage([rawModel], true) : aaPage([{ ...rawModel, slug: 'gpt-6-sol-non-reasoning', name: 'GPT-6 Sol (Non-reasoning)' }])
  } })
  assert.deepEqual(requests, [`${aaUrl}?page=1`, `${aaUrl}?page=2`])
  assert.deepEqual(result.aa, {
    fetchedAt: '2026-11-30T12:00:00.000Z', asOf: '2026-11-30T12:00:00.000Z', skipped: 1,
    models: [model, { ...model, slug: 'gpt-6-sol-non-reasoning', name: 'GPT-6 Sol (Non-reasoning)' }],
  })
  assert.deepEqual(await readBench(), result)
})

test('fetches only sources 7 or more days old', async (t) => {
  const file = await setup(t)
  const previous: Bench = {
    aa: { fetchedAt: new Date(now - week).toISOString(), asOf: '', models: [model] },
    openrouter: { fetchedAt: new Date(now - week + 1).toISOString(), asOf: evalDate, evals, arena },
  }
  await writeFile(file, JSON.stringify(previous))
  const requests: string[] = []
  const result = await refresh({ now, file, fetcher: async (input) => {
    requests.push(String(input))
    return aaPage([rawModel])
  } })
  assert.deepEqual(requests, [`${aaUrl}?page=1`])
  assert.deepEqual(result.openrouter, previous.openrouter)
})

test('skips sources without keys even on force', async (t) => {
  const file = await setup(t)
  delete process.env.OMNI_AA_KEY
  delete process.env.OMNI_OPENROUTER_KEY
  const fetcher: typeof fetch = async () => assert.fail('Unexpected request')
  assert.deepEqual(await refresh({ force: true, now, file, fetcher }), {})
  await assert.rejects(readFile(file), { code: 'ENOENT' })
})

test('keeps last good data when response wrong shape and updates OpenRouter', async (t) => {
  const file = await setup(t)
  const previous: Bench = { aa: { fetchedAt: new Date(now - 1).toISOString(), asOf: '2026-11-29', models: [model] } }
  await writeFile(file, JSON.stringify(previous))
  const requests: string[] = []
  const result = await refresh({ force: true, now, file, fetcher: async (input, init) => {
    requests.push(String(input))
    if (String(input).startsWith(aaUrl)) return Response.json({ data: 'x' })
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('Authorization'), `Bearer ${orKey}`)
    assert.equal(headers.has('x-api-key'), false)
    assert.equal(init?.redirect, 'error')
    return routerResponse(input)
  } })
  assert.deepEqual(requests, [`${aaUrl}?page=1`, `${orUrl}?source=openrouter`, `${orUrl}?source=design-arena`])
  assert.deepEqual(result.aa?.models, [model])
  assert.equal(result.aa?.fetchedAt, previous.aa?.fetchedAt)
  assert.equal(result.aa?.asOf, previous.aa?.asOf)
  assert.equal(result.aa?.failedAt, '2026-11-30T12:00:00.000Z')
  assert.ok(result.aa?.error)
  assert.deepEqual(result.openrouter, { fetchedAt: '2026-11-30T12:00:00.000Z', asOf: evalDate, evals, arena })
  assert.deepEqual(await readBench(file), result)
})

test('an error never carries key text in the result or on disk', async (t) => {
  const file = await setup(t)
  delete process.env.OMNI_OPENROUTER_KEY
  const result = await refresh({ now, file, fetcher: async () => { throw new Error(`Request ${aaKey} failed ${'x'.repeat(220)}`) } })
  assert.match(result.aa?.error ?? '', /Request … failed/)
  assert.equal(result.aa?.error?.length, 200)
  assert.ok(!(await readFile(file, 'utf8')).includes(aaKey))
})

test('rejects renamed fields inside a source row', async (t) => {
  const file = await setup(t)
  delete process.env.OMNI_OPENROUTER_KEY
  const result = await refresh({ now, file, fetcher: async () => aaPage([{ ...rawModel, evaluations: { renamed_index: 52 } }]) })
  assert.ok(result.aa?.error)
  assert.deepEqual(result.aa?.models, [])
})

test('accepts AA rows with documented null creator, release date and cost', async (t) => {
  const file = await setup(t)
  delete process.env.OMNI_OPENROUTER_KEY
  const result = await refresh({ now, file, fetcher: async () => aaPage([{
    ...rawModel, model_creator: null, release_date: null, artificial_analysis_intelligence_index_cost: { cost_per_task: null },
  }]) })
  assert.deepEqual(result.aa?.models, [{ ...model, creator: '', released: '', costPerTask: null }])
})

test('refresh refuses to overwrite an unreadable cache', async (t) => {
  const file = await setup(t)
  await writeFile(file, '{"aa":{"models":[]}}')
  await assert.rejects(readBench(file))
  await assert.rejects(refresh({ force: true, now, file, fetcher: async () => assert.fail('Unexpected request') }))
  assert.equal(await readFile(file, 'utf8'), '{"aa":{"models":[]}}')
})

test('overlapping refreshes share one fetch', async (t) => {
  const file = await setup(t)
  delete process.env.OMNI_OPENROUTER_KEY
  let requests = 0
  const opts = { force: true, now, file, fetcher: async () => { requests++; return aaPage([rawModel]) } }
  const results = await Promise.all([refresh(opts), refresh(opts)])
  assert.equal(requests, 1)
  assert.deepEqual(results[0], results[1])
})
