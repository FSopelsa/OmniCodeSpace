import test from 'node:test'
import assert from 'node:assert/strict'
import { evidence, query } from '../server/observability/grafana.ts'
import { mapping } from '../server/observability/index.ts'
import { compare, defaults } from '../server/observability/metrics.ts'
import { measured, windows } from '../server/observability/changes.ts'
import type { Run } from '../server/runs.ts'
import { evidenceFor } from '../server/observability/investigations.ts'
import { approvedRule, eligible } from '../server/observability/automation.ts'

const auth = { endpoint: 'https://prometheus.example.grafana.net/api/prom', instance: '42', token: 'test-only' }
test('Grafana queries stay read-only and never echo credentials or upstream errors', async () => {
  const result = await query('up', 12000, auth, async (url, init) => {
    assert.equal(url, auth.endpoint + '/api/v1/query')
    assert.equal(init?.redirect, 'error')
    assert.equal(String(init?.body), 'query=up&time=12')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Basic ' + Buffer.from('42:test-only').toString('base64'))
    return Response.json({ status: 'success', data: { resultType: 'vector', result: [] } })
  })
  assert.deepEqual(result, [])
  await assert.rejects(query('up', 1, { ...auth, endpoint: 'https://evil.example' }), /Configure/)
  await assert.rejects(query('up', 1, auth, async () => new Response(auth.token, { status: 403 })), /^Error: Grafana returned HTTP 403\.$/)
  await assert.rejects(query('up', 1, auth, async () => { throw new DOMException(auth.token, 'TimeoutError') }), /^Error: Grafana timed out\.$/)
  await assert.rejects(query('up', 1, auth, async () => { throw new Error(auth.token) }), /^Error: Grafana is unavailable\.$/)
})
test('dashboard range replaces stale dates and mappings exclude arbitrary inputs', () => {
  const row = { service: 'api', environment: 'dev', dashboard: 'https://example.grafana.net/d/a?from=now&var-x=b' }
  assert.equal(evidence(row.dashboard, 5, 10), 'https://example.grafana.net/d/a?from=5&var-x=b&to=10')
  assert.deepEqual(mapping({ ...row, ...auth }), { ...row, names: defaults })
  assert.throws(() => mapping({ ...row, dashboard: 'javascript:alert(1)' }))
  assert.throws(() => mapping({ ...row, service: 'x"}' }))
})

test('equal adjacent windows, missing telemetry, zero traffic and approved metrics only', async () => {
  const times: number[] = []
  const row = mapping({ environment: 'prod', service: 'cart', dashboard: '' })
  const result = await compare(row, 100000, 160000, async (expr, t) => {
    assert.match(expr, /job="cart",environment="prod"/)
    assert.match(expr, /\[60s\]/)
    times.push(t)
    return t === 100000 ? [] : ['rps', 'p95', 'secret'].map(key => ({ metric: { key }, value: [1, key === 'p95' ? 'NaN' : '0'] as [number, string] }))
  })
  assert.deepEqual(times, [100000, 160000])
  assert.deepEqual(result.before, {})
  assert.deepEqual(result.after, { rps: 0 })
  assert.throws(() => mapping({ ...row, names: { ...defaults, job: 'job=~".*"' } }))
})

test('deployment intervals exclude unrelated, late and read-only runs, and isolate overlaps', async () => {
  const m = { environment: 'prod', service: 'api', dashboard: '' }
  const d = { id: 'one', environment: 'prod', revision: 'abc', at: 120000, category: 'feature' }
  const r = { repo: 'app', status: 'finished', result: 'abc', ended: new Date(50000).toISOString(), id: 'a' } as Run
  const [row] = windows('app', m, [d, { ...d, at: 210000 }], [r, { ...r, repo: 'else' }, { ...r, check: true }, { ...r, ended: new Date(200000).toISOString() }, { ...r, result: 'xyz' }], 0, 200000)
  assert.deepEqual(row.contributors.map(c => c.id), ['a'])
  assert.deepEqual(row.warnings, ['Missing model'])
  assert.equal(row.duration, 80000)
  const evidence = evidenceFor({ ...row, comparison: { from: 1, to: 2, before: { p95: 10, rps: 10 }, after: { p95: 15, rps: 8 }, link: 'secret' } }, [])
  assert.deepEqual(evidence.get_regressions, ['p95', 'rps'])
  assert.ok(!JSON.stringify(evidence).includes('secret'))
  assert.equal(evidence.get_related_runs.length, 1)
  const [overlap] = windows('app', m, [{ ...d, until: 190000 }, { ...d, at: 180000 }], [r, r], 0, 300000)
  assert.ok(overlap.warnings.includes('Ambiguous attribution'))
  assert.ok(overlap.overlap)
  assert.equal(await measured(m, overlap, async () => assert.fail()), overlap)
})

test('automation denies missing approval, exhausted budgets, duplicates, cooldown and excess concurrency', () => {
  const input = { model: 'test', threshold: 10, limit: 1, remaining: 2, budget: 2, cooldown: 5 }
  assert.throws(() => approvedRule(input, 'dev'))
  assert.throws(() => approvedRule({ ...input, approved: true, budget: 0 }, 'dev'))
  const rule = approvedRule({ ...input, approved: true }, 'dev')
  const incident = { id: '1', environment: 'dev', deployment: 'a', at: 10000, automatic: true, revision: 'abc', state: 'Stopped' }
  assert.ok(!eligible(rule, [], 'b', 1, 20000))
  assert.ok(!eligible(rule, [incident], 'a', 0, 400000))
  assert.ok(!eligible(rule, [incident], 'b', 0, 300000))
  assert.ok(eligible(rule, [incident], 'b', 0, 400000))
  assert.ok(!eligible({ ...rule, remaining: 0 }, [], 'b', 0, 400000))
})
