import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Bench } from '../server/benchmarks.ts'
import { git } from '../server/git.ts'
import type { Run } from '../server/runs.ts'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'omni-root-')))
mkdirSync(join(root, 'shop', '.git'), { recursive: true })
mkdirSync(join(root, 'plain'))
process.env.OMNI_ROOTS = root
const home = join(root, 'home')
process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] = home
const ratingsFile = join(root, 'ratings.json')
process.env.OMNI_RATINGS = ratingsFile
const benchFile = join(root, 'benchmarks.json')
const weightsFile = join(root, 'weights.json')
process.env.OMNI_BENCHMARKS = benchFile
process.env.OMNI_WEIGHTS = weightsFile
const aaKey = 'test-artificial-analysis-key'
process.env.OMNI_AA_KEY = aaKey
delete process.env.OMNI_OPENROUTER_KEY
const asOf = new Date(Date.now() - 3_600_000).toISOString()
const model = 'claude-opus-5-5'
const bench: Bench = {
  aa: { asOf, fetchedAt: asOf, skipped: 0, models: [{
    slug: `${model}-high`, name: 'Claude Opus 5.5 (High)', creator: 'Anthropic', released: asOf,
    intelligence: 52, engineering: 54, costPerTask: 0.34, outputSpeed: 123, priceIn: 5, priceOut: null,
  }] },
  openrouter: { asOf, fetchedAt: asOf, evals: [], arena: [] },
}
writeFileSync(benchFile, JSON.stringify(bench))
let benchmarkRequests = 0
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), 'https://artificialanalysis.ai/api/v2/language/models/free?page=1')
  assert.equal(new Headers(init?.headers).get('x-api-key'), aaKey)
  benchmarkRequests++
  return Response.json({ data: [], pagination: { has_more: false } })
}
const { api, token } = await import('../server/api.ts')
const { provider } = await import('../server/chat.ts')
const { getRun, getTerm, startRun, stopRun } = await import('../server/runs.ts')
after(() => { globalThis.fetch = realFetch })
after(() => rmSync(root, { recursive: true, force: true }))

// The headers of the last answer.
let answered: Record<string, string> = {}

function call(url: string, headers: Record<string, string> = { host: '127.0.0.1:5173' }, method = 'GET', text = '') {
  return new Promise<{ status: number; body: any }>((resolve) => {
    let status = 0
    const res = {
      writeHead: (code: number, headers: Record<string, string>) => { status = code; answered = headers },
      end: (text: string) => resolve({ status, body: JSON.parse(text) }),
    }
    // The body, read the way a real request is.
    const body = async function* () {
      if (text) yield text
    }
    api({ url, headers, method, [Symbol.asyncIterator]: body } as unknown as IncomingMessage, res as unknown as ServerResponse)
  })
}

test('observability requires a known project and protected writes', async () => {
  assert.equal((await call('/observability?path=unknown')).status, 404)
  for (const action of ['map', 'trial', 'investigate', 'automate', 'verify', 'approve']) {
    assert.equal((await call('/observability/' + action, undefined, 'POST', '{}')).status, 403)
  }
  assert.equal((await call('/observability/tool', undefined, 'POST', '{"run":"unknown"}')).status, 404)
})

test('refuses requests that did not come from this PC', async () => {
  assert.equal((await call('/repos', { host: 'evil.example' })).status, 403)
  assert.equal((await call('/repos', { host: '127.0.0.1.evil.example:5173' })).status, 403)
  assert.equal((await call('/repos', { host: '127.0.0.1:5173', origin: 'https://evil.example' })).status, 403)
})

test('writes need the page token, and other methods are refused', async () => {
  assert.equal((await call('/runs', undefined, 'POST')).status, 403)
  assert.equal((await call('/repos', undefined, 'PUT')).status, 405)
})

const send = (url: string, body: object) => call(url, { host: '127.0.0.1:5173', 'x-omni-token': token }, 'POST', JSON.stringify(body))

test('chat needs the page token, and no answer is cached', async (t) => {
  const refused = [
    [403, () => call('/chat', undefined, 'POST', '{"message":"hi"}')],
    [403, () => call('/chat', { host: 'evil.example', 'x-omni-token': token }, 'POST', '{"message":"hi"}')],
    [413, () => send('/chat', { message: 'x'.repeat(100_001) })],
    [400, () => send('/chat', { message: ' ' })],
    [404, () => send('/chat', { message: 'hi', conversationId: 'unknown' })],
    [503, () => send('/chat', { message: 'hi' })],
  ] as const
  for (const [status, request] of refused) {
    assert.equal((await request()).status, status)
    assert.equal(answered['cache-control'], 'no-store')
  }
  const ask = t.mock.method(provider, 'ask', async () => 'Hello.')
  const first = await send('/chat', { message: 'hi' })
  const { conversationId } = first.body
  assert.equal(first.status, 200)
  assert.equal(answered['cache-control'], 'no-store')
  assert.match(conversationId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(first.body, { conversationId, reply: 'Hello.' })
  assert.deepEqual((await send('/chat', { message: 'again', conversationId })).body, first.body)
  assert.equal((ask.mock.calls[1].arguments as unknown[][])[0].length, 2)
})

test('Projects reads and edits the selected repo through the local write token', async (t) => {
  const repo = join(root, 'project-api')
  await git(root, 'init', '-q', '-b', 'main', repo)
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  const path = `/project?${new URLSearchParams({ path: repo })}`
  const initial = await call(path)
  assert.equal(initial.status, 200)
  assert.equal(initial.body.title, 'project-api')
  const profile = { repo, revision: initial.body.revision, title: 'Shop', subtitle: '', status: 'Early', summary: 'A local shop.', usp: 'Open daily.' }
  assert.equal((await call('/project', undefined, 'POST', JSON.stringify(profile))).status, 403)
  assert.equal((await send('/project', { ...profile, repo: join(root, 'plain') })).status, 404)
  assert.equal((await send('/project', profile)).status, 200)
  assert.equal((await call(path)).body.title, 'Shop')
  assert.equal((await send('/project', profile)).status, 409)

  assert.ok(!('lists' in initial.body))
  const url = '/todo?' + new URLSearchParams({ path: repo })
  const { body: view } = await call(url)
  assert.ok(!('items' in view || 'exists' in view))
  const add = { repo, section: '', op: 'add', text: 'Open the shop' }
  assert.equal((await send('/todo', add)).status, 409)
  const saved = await send('/todo', { ...add, revision: view.lists[0].revision })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.lists[0].items[0].text, add.text)
  assert.deepEqual((await call(url)).body, saved.body)
})

test('Data and Map include MCP counters only for the selected project and only on local requests', async (t) => {
  const repo = join(root, 'mcp-api')
  const logs = join(home, '.codex', 'sessions', 'mcp-test')
  t.after(() => {
    for (const dir of [repo, logs]) rmSync(dir, { recursive: true, force: true })
  })
  await git(root, 'init', '-q', '-b', 'main', repo)
  await git(repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--allow-empty', '-qm', 'Initial')
  mkdirSync(logs, { recursive: true })
  for (const cwd of [repo, join(root, 'shop')]) {
    const id = cwd === repo ? 'local' : 'other'
    const item = { type: 'McpToolCall', id, server: 'docs', tool: 'read', status: 'failed', arguments: 'private-input', error: 'private-output' }
    writeFileSync(join(logs, id + '.jsonl'), [
      JSON.stringify({ type: 'session_meta', payload: { cwd, id } }),
      JSON.stringify({ type: 'event_msg', timestamp: asOf, payload: { type: 'item_completed', item } }),
      JSON.stringify({ type: 'event_msg', timestamp: '2020-01-01T10:00:00Z', payload: { type: 'item_completed', item: { ...item, id: 'old' } } }),
    ].join('\n'))
  }
  const query = '?' + new URLSearchParams({ path: repo })
  const files = join(home, '.omni', 'data')
  mkdirSync(files, { recursive: true })
  writeFileSync(join(files, 'local.csv'), 'group,n\nsample,7\n')
  for (const [view, flag, expected] of [['data', 'local', 2], ['repo', 'map', 1]] as const) {
    const plain = await call('/' + view + query)
    assert.equal(plain.status, 200)
    assert.equal(plain.body.mcp, undefined)
    assert.equal(plain.body.local, undefined)
    const live = await call('/' + view + query + '&' + flag + '=1')
    assert.equal(live.status, 200)
    assert.equal(live.body.mcp.length, expected)
    assert.equal(live.body.mcp[0].failures, 1)
    if (view === 'data') assert.equal(live.body.local.files['file:local.csv'].rows.length, 1)
    else assert.equal(live.body.local, undefined)
    assert.doesNotMatch(JSON.stringify(live.body), /private-input|private-output/)
  }
})

test('Projects imports only reviewed profile suggestions into the master checkout when main is absent', async (t) => {
  const repo = join(root, 'draft-project')
  const worktree = join(root, 'draft-run')
  const main = join(root, 'linked-main')
  t.after(() => {
    for (const path of [main, worktree, repo]) rmSync(path, { recursive: true, force: true })
  })
  const branch = 'omni/profile-draft'
  await git(root, 'init', '-q', '-b', 'master', repo)
  const todo = join(repo, 'TODO.md')
  writeFileSync(todo, '## Suggested\n- [ ] Old\n')
  await git(repo, 'add', 'TODO.md')
  await git(repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'Initial')
  const base = await git(repo, 'rev-parse', 'HEAD')
  await git(repo, 'worktree', 'add', '-q', '-b', branch, worktree)
  const dir = join(repo, '.git', 'omni', 'runs')
  mkdirSync(dir, { recursive: true })
  const run = { id: 'profile-draft', repo, worktree, branch, base, draftProfile: true, task: 'Profile', started: '2026-12-01', status: 'finished', lines: [] }
  writeFileSync(join(dir, run.id + '.json'), JSON.stringify(run))
  const source = join(worktree, 'TODO.md')
  const original = '- [ ] Outside\n## sUgGeStEd\n- [ ] Old\n- [ ] Done here\n- [x] Done there\n- [ ] A\n- [ ] B\n- [ ] A\n'
  writeFileSync(source, original)
  const before = '# To-do\r\n- [x] Done here\r\n##   SUGGESTED\r\n1. [ ] Mine\r\n## Later\r\nNotes\r\n'
  writeFileSync(todo, before)
  const url = '/project/drafts'
  const read = async () => (await call(url + '?' + new URLSearchParams({ path: repo }))).body
  const [draft] = await read()
  assert.deepEqual(draft.items, [{ line: 5, text: 'A' }, { line: 6, text: 'B' }])
  const shared = (await call('/todo?' + new URLSearchParams({ path: repo }))).body
  assert.equal(draft.home, 'master')
  assert.equal(shared.lists[0].label, 'master')
  assert.equal(shared.lists.length, 1)
  assert.deepEqual(shared.lists[0].targets, [])
  const body = { repo, ...draft, lines: [6] }
  assert.equal((await call(url, undefined, 'POST', JSON.stringify(body))).status, 403)
  assert.equal((await send(url, { ...body, lines: [0, 6] })).status, 409)
  assert.equal(readFileSync(todo, 'utf8'), before)
  writeFileSync(source, original.replace('] B', '] Changed'))
  assert.equal((await send(url, body)).status, 409)
  writeFileSync(source, original)
  writeFileSync(todo, before + 'Edited')
  assert.equal((await send(url, body)).status, 409)
  writeFileSync(todo, before)
  assert.deepEqual((await send(url, body)).body, { added: 1 })
  assert.equal(readFileSync(todo, 'utf8'), before.replace('## Later', '2. [ ] B\r\n## Later'))
  assert.equal(readFileSync(source, 'utf8'), original)
  assert.equal((await send(url, body)).status, 409)
  assert.deepEqual((await read())[0].items, [{ line: 5, text: 'A' }])

  await git(repo, 'switch', '-qc', 'feature')
  assert.equal((await read())[0].mainRevision, null)
  const readonly = (await call('/todo?' + new URLSearchParams({ path: repo }))).body
  assert.equal(readonly.lists[0].writable, false)
  assert.equal(readonly.share, null)
  assert.equal((await send('/todo/share', { repo })).status, 409)
  assert.equal((await send(url, body)).status, 409)
  await git(repo, 'worktree', 'add', '-q', main, 'master')
  rmSync(join(main, 'TODO.md'))
  assert.deepEqual((await send(url, { repo, ...(await read())[0], lines: [6, 5] })).body, { added: 2 })
  assert.equal(readFileSync(join(main, 'TODO.md'), 'utf8'), '# To-do\n\n## Suggested\n- [ ] A\n- [ ] B\n')
  // The completed copy only exists on feature now.
  assert.deepEqual((await read())[0].items, [{ line: 3, text: 'Done here' }])
  assert.equal(readFileSync(todo, 'utf8'), before.replace('## Later', '2. [ ] B\r\n## Later'))
})

test('GET /benchmarks never includes the key or raw benchmark rows', async () => {
  const result = await call('/benchmarks')
  assert.equal(result.status, 200)
  assert.ok(!JSON.stringify(result.body).includes(aaKey))
  assert.deepEqual(result.body, {
    aa: { asOf, fetchedAt: asOf, skipped: 0, hasKey: true },
    openrouter: { asOf, fetchedAt: asOf, hasKey: false },
  })
})

test('POST /weights needs the page token', async () => {
  const body = { agent: 'built-in/implementer', weights: { quality: 6, cost: 3, speed: 1, focus: ['general'] } }
  assert.equal((await call('/weights', undefined, 'POST', JSON.stringify(body))).status, 403)
  assert.ok(!existsSync(weightsFile))
  const saved = await send('/weights', body)
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.weights, body.weights)
})

test('GET /suggestions falls back to default weights by name', async (t) => {
  const repo = join(root, 'shop')
  const dir = join(repo, '.claude', 'agents')
  const agent = `project/${repo}/implementer`
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'implementer.md'), '---\nname: implementer\nmodel: sonnet\neffort: high\n---\nImplement.\n')
  const logs = join(home, '.claude', 'projects', 'test')
  mkdirSync(logs, { recursive: true })
  writeFileSync(join(logs, 'test.jsonl'), JSON.stringify({
    cwd: repo, type: 'assistant', timestamp: asOf, message: { id: 'm1', model, usage: { output_tokens: 1 } },
  }))
  const stars = {
    stars: 4, at: asOf, project: 'shop', agent, tool: 'Claude Code',
    model, effort: 'high', tokens: null, status: 'failed', started: asOf, ended: asOf,
  }
  writeFileSync(ratingsFile, JSON.stringify({ own: stars, other: { ...stars, agent: 'built-in/implementer', stars: 1 } }))
  t.after(() => rmSync(ratingsFile))
  const route = `/suggestions?${new URLSearchParams({ agent, tool: 'Claude Code' })}`
  const result = await call(route)
  assert.equal(result.status, 200)
  const models = (await call('/models')).body
  assert.ok(models['Claude Code'].includes('sonnet'))
  assert.deepEqual(models.seen, { 'Claude Code': [model], Codex: [] })
  assert.deepEqual(result.body.weights, { quality: 8, cost: 5, speed: 2, focus: ['general', 'engineering', 'tooluse'] })
  assert.equal(result.body.isDefault, true)
  assert.deepEqual(result.body.rows.map(({ model, effort, stars, usedHere }: any) => ({ model, effort, stars, usedHere })), [
    { model, effort: 'high', stars: { avg: 4, count: 1, latest: asOf }, usedHere: true },
  ])
  assert.deepEqual(result.body.current, { model: 'sonnet', effort: 'high' })
  assert.deepEqual(result.body.sources, (await call('/benchmarks')).body)
  const applied = { tool: 'Claude Code', model: 'sonnet', effort: 'high', at: asOf, dataAsOf: asOf }
  assert.equal((await send('/weights', { agent, applied })).status, 200)
  const listed = await call(route)
  assert.equal(listed.body.isDefault, false)
  assert.deepEqual(listed.body.applied, applied)
  assert.equal((await send('/weights', { agent: `project/${join(root, 'plain')}/implementer`, applied })).status, 404)
})

test('unreadable weights give defaults and stay untouched', async (t) => {
  writeFileSync(weightsFile, 'broken')
  t.after(() => rmSync(weightsFile))
  const agent = 'built-in/implementer'
  assert.equal((await call(`/suggestions?${new URLSearchParams({ agent, tool: 'Codex' })}`)).body.isDefault, true)
  const saved = await send('/weights', { agent, weights: { quality: 6, cost: 3, speed: 1, focus: ['general'] } })
  assert.equal(saved.status, 400)
  assert.equal(readFileSync(weightsFile, 'utf8'), 'broken')
})

test('refresh needs a token and is refused within 10 minutes', async () => {
  assert.equal((await call('/benchmarks/refresh', undefined, 'POST')).status, 403)
  assert.equal(benchmarkRequests, 0)
  const refreshed = await send('/benchmarks/refresh', {})
  assert.equal(refreshed.status, 200)
  assert.equal(benchmarkRequests, 1)
  assert.deepEqual(refreshed.body, (await call('/benchmarks')).body)
  assert.deepEqual(await send('/benchmarks/refresh', {}), {
    status: 400, body: { error: 'Refreshed less 10 minutes ago. Try again later.' },
  })
  assert.equal(benchmarkRequests, 1)
})

test('run ratings use the page token and can be read back', async () => {
  const repo = join(root, 'shop')
  const dir = join(repo, '.git', 'omni', 'runs')
  const run: Run = {
    id: 'rated', tool: 'Codex', repo, project: 'shop', branch: 'task', worktree: repo, base: 'main',
    task: 'Private task', model: 'asked-model', status: 'failed', started: '2026-11-30T10:00:00Z',
    ended: '2026-11-30T10:05:00Z', ask: '', lines: [],
    used: { model: 'logged-model', effort: 'high', tokens: null, from: 'log' },
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${run.id}.json`), JSON.stringify(run))
  assert.equal((await call('/runs')).status, 200)
  const request = { id: run.id, stars: 4 }
  assert.equal((await call('/runs/rate', undefined, 'POST', JSON.stringify(request))).status, 403)
  assert.deepEqual(await call('/ratings'), { status: 200, body: {} })
  assert.equal((await send('/runs/rate', { ...request, id: 'missing' })).status, 404)
  const rated = await send('/runs/rate', request)
  assert.equal(rated.status, 200)
  assert.deepEqual([rated.body.stars, rated.body.model], [4, 'logged-model'])
  assert.deepEqual(await call('/ratings'), { status: 200, body: { [run.id]: rated.body } })
})

test('completed run reports prefer their own review and retain the result of a follow-up', async () => {
  const repo = join(root, 'shop')
  const worktree = join(root, 'shop.worktrees', 'report-test')
  const dir = join(repo, '.git', 'omni', 'runs')
  mkdirSync(worktree, { recursive: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(worktree, 'review.md'), '## Summary\n\nOne finding.\n\n## 1. EACCES')
  const run: Run = {
    id: 'report-test', tool: 'Claude Code', repo, project: 'shop', branch: 'report-test', worktree, base: 'main',
    task: 'Review permissions', model: 'sonnet', status: 'finished', started: '2026-11-30T10:00:00Z',
    ended: '2026-11-30T10:05:00Z', ask: '', seen: '', planUsage: { fiveHour: 2, week: 0.1 },
    lines: [{ kind: 'say', text: 'Progress.' }, { kind: 'error', text: 'exit code 1' }, { kind: 'say', text: 'Final result.' }],
  }
  writeFileSync(join(dir, `${run.id}.json`), JSON.stringify(run))
  writeFileSync(join(dir, 'report-fix.json'), JSON.stringify({ ...run, id: 'report-fix', after: run.id }))
  assert.equal((await call('/runs')).status, 200)
  const { body: review } = await call('/runs/report?id=report-test')
  assert.equal(review.source, 'review.md')
  assert.match(review.markdown, /One finding/)
  assert.deepEqual(review.errors, ['exit code 1'])
  const { body: followup } = await call('/runs/report?id=report-fix')
  assert.equal(followup.source, 'Agent summary')
  assert.equal(followup.markdown, 'Final result.')
  assert.deepEqual(await call('/runs/usage?id=report-test'), { status: 200, body: { fiveHour: 2, week: 0.1 } })
  assert.equal((await call('/runs/report?id=missing')).status, 404)
})

test('historical Codex run usage comes from the matching session log', async () => {
  const repo = join(root, 'shop')
  const dir = join(repo, '.git', 'omni', 'runs')
  const logs = join(home, '.codex', 'sessions')
  mkdirSync(dir, { recursive: true })
  mkdirSync(logs, { recursive: true })
  const run: Run = {
    id: 'usage-codex', tool: 'Codex', repo, project: 'shop', branch: 'task', worktree: join(repo, 'usage-task'), base: 'main',
    task: 'Check the plan readings', model: 'asked-model', status: 'finished', started: '2026-10-15T10:00:00Z',
    ended: '2026-10-15T10:05:00Z', ask: '', lines: [],
  }
  const entry = (timestamp: string, short: number, week: number) => ({
    type: 'event_msg', timestamp, payload: { type: 'token_count', rate_limits: {
      primary: { used_percent: short, window_minutes: 300, resets_at: Date.parse('2026-10-15T14:00:00Z') / 1000 },
      secondary: { used_percent: week, window_minutes: 10080, resets_at: Date.parse('2026-10-18T14:00:00Z') / 1000 },
    } },
  })
  writeFileSync(join(dir, `${run.id}.json`), JSON.stringify(run))
  writeFileSync(join(logs, 'usage-codex.jsonl'), [
    { type: 'session_meta', timestamp: run.started, payload: { id: run.id, cwd: run.worktree } },
    entry('2026-10-15T10:01:00Z', 20, 33.2),
    entry('2026-10-15T10:04:30Z', 22, 33.7),
  ].map((line) => JSON.stringify(line)).join('\n'))
  assert.equal((await call('/runs')).status, 200)
  assert.deepEqual(await call('/runs/usage?id=usage-codex'), { status: 200, body: { fiveHour: 2, week: 0.5 } })
})

test('order routes are writes, so they need the page token, and take only order branches', async () => {
  for (const route of ['/orders/check', '/orders/run', '/orders/send']) assert.equal((await call(route, undefined, 'POST')).status, 403, route)
  assert.deepEqual((await send('/orders/check', {})).body.orders, [])
  const bad = await send('/orders/run', { repo: join(root, 'shop'), branch: 'main', tool: 'Claude Code' })
  assert.deepEqual([bad.status, bad.body.error], [400, "That isn't an order branch."])
  assert.equal((await send('/orders/send', { repo: join(root, 'plain'), branch: 'omni/orders/x' })).status, 404)
  assert.equal((await send('/orders/nope', {})).status, 404)
})

test('starting a run takes only the tool, task and model from the request', async () => {
  const { body } = await send('/runs', { repo: join(root, 'shop'), tool: 'Claude Code', task: 'x', branch: 'omni/orders/x' })
  assert.match(body.error, /no commits yet/)
})

test('only opens folders found under the roots', async () => {
  const listed = await call('/repos')
  assert.equal(listed.status, 200)
  assert.deepEqual(listed.body.repos.map((r: { name: string }) => r.name), ['shop'])

  for (const path of [root, join(root, 'plain'), 'C:\\Windows', '']) {
    for (const route of ['/repo', '/setup']) assert.equal((await call(`${route}?path=${encodeURIComponent(path)}`)).status, 404, `${route} ${path}`)
  }
  assert.equal((await call('/nope')).status, 404)
})

test('a bad agent name is a clear error', async () => {
  const path = encodeURIComponent(join(root, 'shop'))
  const { status, body } = await call(`/catchup?path=${path}&agent=..%2Fmain`)
  assert.equal(status, 400)
  assert.match(body.error, /Agent names use/)
})

test('agent writes need the page token', async () => {
  for (const route of ['/agents/save', '/agents/create', '/agents/delete', '/agents/install']) assert.equal((await call(route, undefined, 'POST')).status, 403, route)
})

test('an agent save in an unknown folder is refused', async () => {
  const fields = { description: 'd', model: '', effort: '', tools: [], instructions: 'x' }
  for (const [route, body] of [
    ['/agents/save', { scope: 'project', repo: 'C:/elsewhere', name: 'x', tool: 'Codex', fields, create: true }],
    ['/agents/delete', { scope: 'project', repo: 'C:/elsewhere', name: 'x', tool: 'Codex', stamp: '1:1' }],
    ['/agents/install', { name: 'reviewer', scope: 'project', repo: 'C:/elsewhere', tools: ['Codex'] }],
  ] as const) {
    const { status, body: reply } = await send(route, body)
    assert.deepEqual([status, reply.error], [404, 'That folder is not a repo in this workspace.'], route)
  }
  assert.ok(!existsSync('C:/elsewhere'))
})

// A repo with a commit, outside the roots listing above, for runs that need a real worktree. Made on first use.
let live = ''
async function liveRepo() {
  if (live) return live
  live = join(root, 'live')
  mkdirSync(live)
  await git(live, 'init', '-b', 'main')
  writeFileSync(join(live, 'a.txt'), 'a\n')
  await git(live, 'add', '.')
  await git(live, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'First')
  return live
}
const node = (code: string): [string, string[]] => [process.execPath, ['-e', code]]
const hang = 'setInterval(()=>{},1000)'

async function waitFor(done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 50))
  assert.ok(done(), 'timed out')
}

test('type and resize need the token, and only a run with a terminal takes them', async () => {
  for (const route of ['/runs/type', '/runs/resize']) assert.equal((await call(route, undefined, 'POST')).status, 403, route)
  const headless = await startRun(await liveRepo(), { tool: 'Claude Code', task: 'x' }, 'http://127.0.0.1:1/api', node(hang))
  try {
    const reply = await send('/runs/type', { id: headless.id, data: 'x' })
    assert.deepEqual([reply.status, reply.body.error], [404, 'That run has no terminal.'])
  } finally {
    stopRun(headless.id)
    await waitFor(() => getRun(headless.id).status !== 'running')
  }
})

test('type checks its data and the run status, resize checks its size', async () => {
  const run = await startRun(await liveRepo(), { tool: 'Claude Code', task: 'x', interactive: true }, 'http://127.0.0.1:1/api', node(hang))
  const long = await send('/runs/type', { id: run.id, data: 'x'.repeat(10_001) })
  assert.equal(long.status, 400)
  assert.equal((await send('/runs/type', { id: run.id, data: 5 })).status, 400)
  assert.equal((await send('/runs/type', { id: run.id, data: '' })).status, 400)
  assert.equal((await send('/runs/type', { id: run.id, data: 'ok' })).status, 200)
  const size = await send('/runs/resize', { id: run.id, cols: 0, rows: 24 })
  assert.deepEqual([size.status, size.body.error], [400, 'Bad size.'])
  assert.equal((await send('/runs/resize', { id: run.id, cols: 100, rows: 30 })).status, 200)
  stopRun(run.id)
  await waitFor(() => getRun(run.id).status !== 'running')
  const ended = await send('/runs/type', { id: run.id, data: 'x' })
  assert.deepEqual([ended.status, ended.body.error], [400, 'That run has ended.'])
})

test('the terminal stream starts with the screen, then output', async () => {
  const run = await startRun(await liveRepo(), { tool: 'Claude Code', task: 'x', interactive: true }, 'http://127.0.0.1:1/api',
    node('console.log("ready");process.stdin.on("data",d=>process.stdout.write("got "+d))'))
  const server = createServer((req, res) => api(req, res))
  const abort = new AbortController()
  // The route must call off when the viewer leaves, or a closed page keeps a listener on the pty.
  const term = getTerm(run.id)
  const attach = term.attach
  let offCalled = false
  term.attach = async (fn) => {
    const attached = await attach(fn)
    return { ...attached, off: () => { offCalled = true; attached.off() } }
  }
  try {
    // Wait until the pty has printed, so the first event has something to show.
    for (let i = 0; i < 200 && !/ready/.test(await term.snapshot()); i++) await new Promise((r) => setTimeout(r, 50))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const res = await realFetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/runs/terminal?id=${run.id}`, { signal: abort.signal })
    assert.equal(res.headers.get('content-type'), 'text/event-stream')
    const reader = res.body!.getReader()
    const events: any[] = []
    let text = ''
    const next = async () => {
      while (!text.includes('\n\n')) {
        const { value, done } = await reader.read()
        assert.ok(!done)
        text += new TextDecoder().decode(value)
      }
      const end = text.indexOf('\n\n')
      events.push(JSON.parse(text.slice(0, end).replace(/^data: /, '')))
      text = text.slice(end + 2)
    }
    await next()
    assert.match(events[0].screen, /ready/)
    await send('/runs/type', { id: run.id, data: 'hi\r' })
    while (!events.some((e) => e.out?.includes('got'))) await next()
    assert.equal((await call(`/runs/terminal?id=nope`)).status, 404)
  } finally {
    abort.abort()
    server.close()
    try {
      await waitFor(() => offCalled)
    } finally {
      stopRun(run.id)
      await waitFor(() => getRun(run.id).status !== 'running')
    }
  }
})

test('POST /runs with interactive true starts an interactive run', async () => {
  const before = process.env.OMNI_CLAUDE
  // A command that is no agent: the run starts, then ends at once, which is enough to see the flag.
  process.env.OMNI_CLAUDE = process.execPath
  try {
    const { body } = await send('/runs', { repo: await liveRepo(), tool: 'Claude Code', task: 'x', interactive: true })
    assert.equal(body.interactive, true)
    await waitFor(() => getRun(body.id).status !== 'running')
  } finally {
    if (before === undefined) delete process.env.OMNI_CLAUDE
    else process.env.OMNI_CLAUDE = before
  }
})

test('a device is turned on, shown and turned off through the local write token', async (t) => {
  const [repo, remote] = [join(root, 'device-api'), join(root, 'device-api.git')]
  await git(root, 'init', '-q', '--bare', '-b', 'main', remote)
  await git(root, 'init', '-q', '-b', 'main', repo)
  await git(repo, 'remote', 'add', 'origin', remote)
  t.after(() => [repo, remote].forEach((dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })))
  await git(repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'First')
  await git(repo, 'push', '-q', '-u', 'origin', 'main')
  const url = '/devices?' + new URLSearchParams({ path: repo })
  assert.deepEqual((await call(url)).body, { name: '', error: '', devices: [] })
  assert.equal((await call('/devices/on', undefined, 'POST', JSON.stringify({ repo, name: 'Desktop' }))).status, 403)
  assert.equal((await send('/devices/on', { repo: join(root, 'plain'), name: 'Desktop' })).status, 404)
  assert.equal((await send('/devices/on', { repo, name: 'Desktop' })).status, 200)
  // A push has no hook, so reading the page is what reports it.
  await git(repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--allow-empty', '-m', 'Second')
  const { body } = await call(url)
  assert.deepEqual([body.name, body.error, body.devices[0].report.unpushed], ['Desktop', '', 1])
  assert.deepEqual((await send('/devices/off', { repo })).body, { gone: true })
  assert.equal((await call(url)).body.name, '')
})

test('templates are gone', async () => {
  assert.equal((await call('/templates')).status, 404)
})
