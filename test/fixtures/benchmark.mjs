import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { once } from 'node:events'

function test() {
  assert.equal(process.env.NODE_ENV, 'test')
  assert.equal(process.env.OMNI_GRAFANA_TOKEN, undefined)
}

async function serve() {
  const server = createServer((req, res) => res.end('ok'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}
