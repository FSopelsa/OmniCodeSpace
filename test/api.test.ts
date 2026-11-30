import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { api, token } from '../server/api.ts'
import type { Run } from '../server/runs.ts'

const root = mkdtempSync(join(tmpdir(), 'omni-root-'))
mkdirSync(join(root, 'shop', '.git'), { recursive: true })
mkdirSync(join(root, 'plain'))
process.env.OMNI_ROOTS = root
process.env.OMNI_RATINGS = join(root, 'ratings.json')
after(() => rmSync(root, { recursive: true, force: true }))

function call(url: string, headers: Record<string, string> = { host: '127.0.0.1:5173' }, method = 'GET', text = '') {
  return new Promise<{ status: number; body: any }>((resolve) => {
    let status = 0
    const res = {
      writeHead: (code: number) => { status = code },
      end: (text: string) => resolve({ status, body: JSON.parse(text) }),
    }
    // The body, read the way a real request is.
    const body = async function* () {
      if (text) yield text
    }
    api({ url, headers, method, [Symbol.asyncIterator]: body } as unknown as IncomingMessage, res as unknown as ServerResponse)
  })
}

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

test('templates are gone', async () => {
  assert.equal((await call('/templates')).status, 404)
})
