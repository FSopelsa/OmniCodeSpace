import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const { mcpTotals } = await import(pathToFileURL('src/datasets.ts'))
const rows = Array.from({ length: 1000 }, (_, i) => [
  { day: 0, client: 'Codex', server: 'files', tool: 'read', calls: 5, failures: 0, ms: 30, timed: 4 },
  { day: 0, client: 'Codex', server: 'git', tool: i % 2 ? 'log' : 'diff', calls: 2, failures: 1, ms: 12, timed: 2 },
]).flat()

function test() {
  assert.deepEqual(mcpTotals(rows, 'server'), [
    { server: 'git', tool: '', calls: 2000, failures: 1000, ms: 12000, timed: 2000 },
    { server: 'files', tool: '', calls: 5000, failures: 0, ms: 30000, timed: 4000 },
  ])
}

async function serve() {
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/') return res.writeHead(404).end()
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(mcpTotals(rows, 'server')))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}
