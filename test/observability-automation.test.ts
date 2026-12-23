import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import childProcess from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { git } from '../server/git.ts'

test('opt-in regression investigation verifies a candidate, invalidates a changed review and never merges', { skip: !process.env.OMNI_K6, timeout: 100000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'omni-auto-'))
  const repo = join(root, 'fixture')
  const dir = join(repo, '.git', 'omni')
  const env = { ...process.env }
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    process.env = env
    rmSync(root, { recursive: true, force: true })
  })
  Object.assign(process.env, {
    OMNI_GRAFANA_ENDPOINT: 'https://fixture.grafana.net/api/prom', OMNI_GRAFANA_INSTANCE: '123',
    OMNI_GRAFANA_TOKEN: 'synthetic-only', OMNI_CLAUDE: 'omni-fixture-agent', HOME: root, USERPROFILE: root,
  })
  const { observe, read, observability } = await import('../server/observability/index.ts')
  const { getRun, runtimeTool, runReport, commitAndPush } = await import('../server/runs.ts')
  const { ruleFor } = await import('../server/observability/automation.ts')
  mkdirSync(join(repo, '.omni'), { recursive: true })
  writeFileSync(join(repo, '.omni/benchmark.mjs'), `
    import { createServer } from 'node:http'
    import { existsSync } from 'node:fs'
    import { once } from 'node:events'
    function test() { if (process.env.OMNI_GRAFANA_TOKEN) throw Error() }
    async function serve() {
      const ms = existsSync('candidate.txt') ? 1 : 35
      const server = createServer((req, res) => setTimeout(() => res.end('ok'), ms))
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      return server
    }`)
  await git(repo, 'init')
  await git(repo, 'add', '.')
  await git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'fixture')
  const base = await git(repo, 'rev-parse', 'HEAD')
  const at = Date.now() - 600000
  t.mock.method(globalThis, 'fetch', async (_: unknown, init: { body: URLSearchParams }) => Response.json({
    status: 'success', data: { resultType: 'vector', result: [{ metric: { key: 'p95' }, value: [1, Number(init.body.get('time')) * 1000 <= at ? '100' : '150'] }] },
  }))
  const spawn = childProcess.spawn
  const calls: string[][] = []
  t.mock.method(childProcess, 'spawn', (file: string, args: string[], opts: { env: NodeJS.ProcessEnv }) => {
    if (file !== 'omni-fixture-agent') return spawn(file, args, opts)
    calls.push(args)
    const { OMNI_RUN, OMNI_ASK_KEY } = opts.env
    assert.ok(!opts.env.OMNI_GRAFANA_TOKEN)
    assert.throws(() => runtimeTool(OMNI_RUN, 'wrong', 'get_runtime_metrics'))
    assert.throws(() => runtimeTool(OMNI_RUN, OMNI_ASK_KEY, 'arbitrary_query'))
    assert.deepEqual(runtimeTool(OMNI_RUN, OMNI_ASK_KEY, 'get_regressions'), ['p95'])
    runtimeTool(OMNI_RUN, OMNI_ASK_KEY, 'request_benchmark')
    const edit = calls.length === 2 ? "require('fs').writeFileSync('candidate.txt','faster');" : ''
    return spawn(process.execPath, ['-e', edit + "console.log(JSON.stringify({type:'result',total_cost_usd:0.1}))"], opts)
  })
  syncBuiltinESMExports()
  const send = (action: string, fields: object) => observe(repo, action, { environment: 'dev', ...fields }, '')
  await send('map', { service: 'app', dashboard: '' })
  await send('deploy', { revision: base, at, category: 'perf' })
  assert.equal(ruleFor(dir), undefined)
  const rule = { model: 'test', threshold: 10, limit: 1, remaining: 1, budget: 2, cooldown: 60, base }
  await assert.rejects(send('automate', rule), /Approve/)
  await send('automate', { ...rule, approved: true })
  try {
    for (let i = 0; i < 320; i++) {
      const item = read(dir).investigations?.[0]
      if (item?.verified || item?.failure || item?.state === 'Improvement not verified') break
      if (i > 15 && !item) assert.fail(ruleFor(dir)?.status)
      await wait(250)
    }
    const item = read(dir).investigations![0]
    assert.ok(item.verified, JSON.stringify(item))
    assert.equal(calls.length, 2)
    assert.ok(calls[0].includes('Read,Grep,Glob'))
    assert.ok(calls[1].includes('Read,Grep,Glob,Edit,Write'))
    assert.ok(calls.every(args => args[args.indexOf('--max-budget-usd') + 1] === '1'))
    assert.equal(ruleFor(dir)?.remaining, 0)
    assert.match((await runReport(item.candidate)).markdown, /P95 improved/)
    await send('cost', { id: item.benchmark, run: item.candidate, usd: 1.5, kind: 'actual' })
    assert.deepEqual(read(dir).benchmarks![0].candidates[1].cost, { usd: 1.5, kind: 'actual' })
    await assert.rejects(commitAndPush(item.candidate), /manually/)
    const approval = { id: item.id, revision: item.verified, approved: true }
    await send('approve', approval)
    assert.equal(read(dir).investigations![0].approved, item.verified)
    writeFileSync(join(getRun(item.candidate).worktree, 'candidate.txt'), 'changed')
    await assert.rejects(send('approve', approval), /expired/)
    const view = await observability(repo, new URLSearchParams({ tab: 'Investigations' }))
    assert.equal(view.investigations[0].approved, undefined)
    assert.ok(!JSON.stringify(view).includes('synthetic-only'))
    assert.equal(await git(repo, 'rev-parse', 'HEAD'), base)
    assert.equal(await git(repo, 'status', '--porcelain'), '')
  } finally { await send('automate', { enabled: false }) }
})
