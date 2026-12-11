import assert from 'node:assert/strict'
import headless from '@xterm/headless'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { openTerminal, type Term } from '../server/terminal.ts'

// Programs still running at the end are killed, so a failed test can't keep the file from exiting.
const running = new Set<Term>()
after(() => running.forEach(t => t.kill()))
const open = async (script: string) => {
  const t = await openTerminal(process.execPath, ['-e', script], { cwd: process.cwd(), env: process.env })
  running.add(t)
  t.onExit(() => running.delete(t))
  return t
}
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
// node-pty on Windows holds typed text until the program first prints, so an echo prints ready and the test waits for it.
const echo = async (prefix: string) => {
  const t = await open(`process.stdout.write('ready\\r\\n');process.stdin.on('data', d => process.stdout.write('${prefix}' + d))`)
  await waitFor(t, 'ready')
  return t
}

test('a program that ended is never killed again by its old pid, which Windows may have given to another process', async () => {
  const killed: number[] = []
  const real = process.kill
  process.kill = ((pid: number, signal?: string | number) => (killed.push(pid), real.call(process, pid, signal))) as typeof process.kill
  try {
    const t = await open('0')
    await exited(t)
    // node-pty's own fallback kill came 5 seconds after exit.
    await new Promise(resolve => setTimeout(resolve, 5500))
    assert.ok(!killed.includes(t.pid), `killed the old pid ${t.pid}`)
  } finally {
    process.kill = real
  }
})

test('snapshot redraws what was printed', async () => {
  const t = await open(`process.stdout.write('hello\r\n');${WAIT}`)
  await waitFor(t, 'hello')
  assert.ok((await t.snapshot()).includes('hello'))
  t.kill()
})

test('typed input reaches the program', async () => {
  const t = await echo('got:')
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

test('a resize queued before the program printed never runs after it ends', async () => {
  // On Windows node-pty holds the resize until the first print, which may only come as the program is torn down.
  const t = await open(WAIT)
  t.resize(100, 30)
  const done = exited(t)
  t.kill()
  await done
  // A queued resize that ran now would throw "Cannot resize a pty that has already exited" and fail this test.
  await new Promise(resolve => setTimeout(resolve, 1000))
})

test('kill ends the program', async () => {
  const t = await open(`setInterval(() => {}, 1000)`)
  const done = exited(t)
  t.kill()
  await done
})

test('snapshot after exit still redraws the last screen', async () => {
  const t = await open(`process.stdout.write('bye\r\n')`)
  await exited(t)
  assert.ok((await t.snapshot()).includes('bye'))
  t.resize(80, 24)
})

test('kill after exit does nothing and onExit fires once', async () => {
  const t = await open('process.exit(0)')
  let n = 0
  t.onExit(() => n++)
  await exited(t)
  t.kill()
  t.kill()
  await new Promise(r => setTimeout(r, 200))
  assert.equal(n, 1)
})

test('a throwing listener does not starve others and unsubscribe stops data', async () => {
  const t = await echo('x')
  t.onData(() => {
    throw new Error('boom')
  })
  let got = ''
  const off = t.onData(c => (got += c))
  const first = waitFor(t, 'xa')
  t.write('a\r')
  await first
  off()
  const len = got.length
  const second = waitFor(t, 'xb')
  t.write('b\r')
  await second
  assert.ok(len > 0)
  assert.equal(got.length, len)
  t.kill()
})

test('attach gives a screen and later chunks that add up to the terminal, with none lost or doubled', async () => {
  // One line: a newline inside an argument gets mangled by the Windows command line.
  const t = await open(`let n = 0; const timer = setInterval(() => { process.stdout.write('line ' + ++n + '\\r\\n'); if (n === 200) { clearInterval(timer); process.stdout.write('done\\r\\n'); process.stdin.resume() } }, 1)`)
  await waitFor(t, 'line 30')
  const chunks: string[] = []
  let finish = () => {}
  const finished = new Promise<void>(resolve => (finish = resolve))
  const { screen, off } = await t.attach(c => {
    chunks.push(c)
    if (chunks.join('').includes('done')) finish()
  })
  await finished
  off()
  const replay = new headless.Terminal({ cols: 100, rows: 30, scrollback: 2000, allowProposedApi: true })
  await new Promise<void>(resolve => replay.write(screen + chunks.join(''), resolve))
  // ConPTY sometimes repaints a line padded with real spaces, which translateToString(true) keeps.
  const lines = Array.from({ length: replay.buffer.active.length }, (_, i) => replay.buffer.active.getLine(i)!.translateToString(true).trimEnd())
  assert.deepEqual(lines.filter(l => l.startsWith('line ')), Array.from({ length: 200 }, (_, i) => `line ${i + 1}`))
  replay.dispose()
  t.kill()
})

test('off stops what attach delivers', async () => {
  const t = await echo('x')
  const got: string[] = []
  const { off } = await t.attach(c => void got.push(c))
  off()
  const seen = waitFor(t, 'xa')
  t.write('a\r')
  await seen
  assert.deepEqual(got, [])
  t.kill()
})

test('a bare program name runs on Windows, where node-pty ignores PATHEXT', { skip: process.platform !== 'win32' }, async () => {
  const t = await openTerminal('node', ['-e', "process.stdout.write('bare-ok')"], { cwd: process.cwd(), env: process.env })
  await waitFor(t, 'bare-ok')
  t.kill()
})

test('without node-pty an interactive run says why and makes no folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-nopty-'))
  try {
    spawnSync('git', ['init', '-q', '-b', 'main', dir])
    spawnSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'Initial'])
    const runs = pathToFileURL(join(import.meta.dirname, '..', 'server', 'runs.ts')).href
    // node is the command, so a run that starts anyway runs nothing.
    const script = `import { registerHooks } from 'node:module'
registerHooks({ resolve: (s, c, next) => { if (s === 'node-pty') throw new Error("Cannot find package 'node-pty'"); return next(s, c) } })
const { startRun } = await import(${JSON.stringify(runs)})
await startRun(${JSON.stringify(dir)}, { tool: 'Claude Code', task: 'x', interactive: true }, 'http://127.0.0.1:1/api', [process.execPath, ['-e', '']])
  .then(() => console.log('started'), (e) => console.log(e.message))`
    const { stdout } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 })
    assert.match(stdout, /Interactive runs need node-pty, which didn't load: Cannot find package 'node-pty'/)
    assert.equal(existsSync(`${dir}.worktrees`), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(`${dir}.worktrees`, { recursive: true, force: true })
  }
})
