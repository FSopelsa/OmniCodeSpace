import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('renamed standalone CMD groups listeners and only asks for missing project details', { skip: process.platform !== 'win32' }, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'server manager '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const file = 'My Servers.cmd'
  const source = readFileSync(new URL('../launch.cmd', import.meta.url), 'utf8')
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }))
  // Substitute the OS readings only. Never stop a real server in this test.
  const snapshot = source.replace(/^    \$rows = .*netstat\.exe.*$/m, () => `    $rows = @(
    'TCP 127.0.0.1:5173 0.0.0.0:0 LISTENING ${process.pid}'
    'TCP [::1]:5173 [::]:0 LISTENING ${process.pid}'
    'TCP [::]:8080 [::]:0 LISTENING ${process.pid}'
    'TCP 127.0.0.1:5174 127.0.0.1:60000 ESTABLISHED ${process.pid}'
    'TCP 127.0.0.1:4000 127.0.0.1:60000 TIME_WAIT 0'
    'UDP 127.0.0.1:3000 *:* ${process.pid}'
    )`)
  function launch(line: string, input: string) {
    const script = snapshot.replace(/^    \$line = .*Get-CimInstance.*$/m, () => '    $line = ' + line)
    writeFileSync(join(cwd, file), script)
    return execFileSync(process.env.ComSpec!, ['/d', '/c', file], { cwd, input, encoding: 'utf8', timeout: 15000, windowsHide: true })
  }
  const restart = launch('Join-Path $PWD.Path "node_modules\\vite\\bin\\vite.js"', 'r\r\nn\r\n\r\n')
  assert.equal(restart.match(/\[K\] Kill/g)?.length, 1)
  assert.match(restart, /TCP 5173, 8080\r?\n/)
  assert.match(restart, /Restart in .* with npm\.cmd run dev/)
  assert.doesNotMatch(restart, /Project folder:|Stopped PID|Grafana/)
  const kill = launch("''", 'k\r\nn\r\n\r\n')
  assert.match(kill, /Stop the whole process/)
  assert.doesNotMatch(kill, /Project folder:|Stopped PID/)
  const manual = launch("''", 'r\r\nm\r\n.\r\nnpm run missing\r\n\r\n')
  assert.match(manual, /Missing npm script/)
  assert.doesNotMatch(manual, /Stop the whole process/)
  const java = launch("''", 'm\r\n.\r\nmvnw.cmd spring-boot:run\r\n\r\n')
  assert.match(java, /Missing mvnw\.cmd/)
})
