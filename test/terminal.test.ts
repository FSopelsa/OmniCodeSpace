import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openTerminal, type Term } from '../server/terminal.ts'

const open = (script: string) => openTerminal(process.execPath, ['-e', script], { cwd: process.cwd(), env: process.env })
const waitFor = (t: Term, text: string) =>
  new Promise<string>((resolve, reject) => {
    let seen = ''
    const timer = setTimeout(() => reject(new Error(`never saw ${text}: ${seen}`)), 10000)
    const off = t.onData(chunk => {
      seen += chunk
      if (seen.includes(text)) {
        clearTimeout(timer)
        off()
        resolve(seen)
      }
    })
  })
const exited = (t: Term) => new Promise<number>(resolve => t.onExit(resolve))
const WAIT = "process.stdin.resume()"

test('snapshot redraws what was printed', async () => {
  const t = await open(`process.stdout.write('hello\r\n');${WAIT}`)
  await waitFor(t, 'hello')
  assert.ok((await t.snapshot()).includes('hello'))
  t.kill()
})

test('typed input reaches the program', async () => {
  const t = await open(`process.stdin.on('data', d => process.stdout.write('got:' + d))`)
  const seen = waitFor(t, 'got:abc')
  t.write('abc\r')
  assert.ok((await seen).includes('abc'))
  t.kill()
})

test('onExit gives the exit code', async () => {
  const t = await open('process.exit(3)')
  assert.equal(await exited(t), 3)
})

test('resize rejects 0, NaN, 100000 and 1.5', async () => {
  const t = await open(WAIT)
  for (const [c, r] of [[0, 24], [NaN, 24], [100000, 24], [80, 1.5], [80, 201]]) assert.throws(() => t.resize(c, r), /Bad size/)
  t.resize(80, 24)
  t.kill()
})

test('kill ends the program', async () => {
  const t = await open(`setInterval(() => {}, 1000)`)
  const done = exited(t)
  t.kill()
  await done
})
