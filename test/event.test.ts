import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { EVENT_SCRIPT, eventsFile } from '../server/event.ts'
import { git } from '../server/git.ts'

// The native realpath, because git reports the long form of a shortened Windows temp path, which only it expands.
const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'omni-event-')))
const repo = join(work, 'shop')
const home = join(work, 'home')

before(async () => {
  mkdirSync(join(repo, 'src', 'deep'), { recursive: true })
  await git(repo, 'init', '-b', 'main')
  writeFileSync(join(repo, 'file.txt'), 'x\n')
  await git(repo, 'add', '.')
  await git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'First')
})
after(() => rmSync(work, { recursive: true, force: true }))

const hook = (input: string | object) =>
  spawnSync(process.execPath, [EVENT_SCRIPT], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' })

test('finds the common git dir from a subfolder, a linked worktree and a submodule-style .git file', async () => {
  const main = join(repo, '.git', 'omni', 'events.jsonl')
  assert.equal(eventsFile(join(repo, 'src', 'deep'), home), main)

  await git(repo, 'worktree', 'add', join(work, 'wt'))
  assert.equal(eventsFile(join(work, 'wt'), home), main)

  const sub = join(work, 'sub')
  mkdirSync(join(work, 'real-gitdir'), { recursive: true })
  mkdirSync(sub)
  writeFileSync(join(sub, '.git'), 'gitdir: ../real-gitdir\n')
  assert.equal(eventsFile(sub, home), join(work, 'real-gitdir', 'omni', 'events.jsonl'))
})

test('falls back to ~/.omni outside a repo', () => {
  const outside = join(work, 'plain')
  mkdirSync(outside)
  assert.equal(spawnSync('git', ['rev-parse', '--git-dir'], { cwd: outside }).status, 128, 'the temp folder must not be inside a repo')
  assert.equal(eventsFile(outside, home), join(home, '.omni', 'events.jsonl'))
})

test('the script appends one line with only the allowed fields', () => {
  const file = join(repo, '.git', 'omni', 'events.jsonl')
  rmSync(file, { force: true })
  const ask = hook({ session_id: 's1', cwd: repo, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'secret', prompt: 'secret' })
  assert.equal(ask.status, 0)
  const [line] = readFileSync(file, 'utf8').trimEnd().split('\n')
  assert.ok(!line.includes('secret'))
  const event = JSON.parse(line)
  assert.deepEqual(Object.keys(event), ['time', 'session', 'event', 'type'])
  assert.deepEqual([event.session, event.event, event.type], ['s1', 'Notification', 'permission_prompt'])
  assert.ok(!isNaN(Date.parse(event.time)))

  assert.equal(hook({ session_id: 's1', cwd: repo, hook_event_name: 'Stop', last_assistant_message: 'secret' }).status, 0)
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n')
  assert.equal(lines.length, 2)
  assert.deepEqual(Object.keys(JSON.parse(lines[1])), ['time', 'session', 'event'])

  // Inside a subagent, the hook names it, since its log is where an answered prompt shows up.
  assert.equal(hook({ session_id: 's1', cwd: repo, hook_event_name: 'PermissionRequest', agent_id: 'a1', tool_input: { command: 'secret' } }).status, 0)
  const sub = readFileSync(file, 'utf8').trimEnd().split('\n')[2]
  assert.deepEqual(JSON.parse(sub), { ...JSON.parse(sub), session: 's1', event: 'PermissionRequest', agent: 'a1' })
  assert.deepEqual(Object.keys(JSON.parse(sub)), ['time', 'session', 'event', 'agent'])
  assert.ok(!sub.includes('secret'))
})

test('an event is stamped when the hook starts, not when it writes', async () => {
  const file = join(repo, '.git', 'omni', 'events.jsonl')
  const started = Date.now()
  const child = spawn(process.execPath, [EVENT_SCRIPT], { stdio: ['pipe', 'ignore', 'ignore'] })
  // A slow stdin stands in for Node's startup: whatever delays the write must not delay the time.
  await new Promise((done) => setTimeout(done, 1500))
  child.stdin.end(JSON.stringify({ session_id: 'slow', cwd: repo, hook_event_name: 'Stop' }))
  await new Promise((done) => child.on('exit', done))
  const line = readFileSync(file, 'utf8').trimEnd().split('\n').find((l) => l.includes('"slow"'))!
  assert.ok(Date.parse(JSON.parse(line).time) - started < 1000)
})

test('the script exits 0 and writes nothing for bad input or a broken .git file', () => {
  const broken = join(work, 'broken')
  mkdirSync(broken)
  writeFileSync(join(broken, '.git'), 'garbage\n')
  // A worktree whose repo was moved still points at the old path, which must not be created again.
  const moved = join(work, 'moved')
  mkdirSync(moved)
  writeFileSync(join(moved, '.git'), 'gitdir: ../gone/repo/.git/worktrees/wt\n')
  const before = readdirSync(work)
  assert.equal(hook('not json').status, 0)
  assert.equal(hook({ session_id: 's2', cwd: broken, hook_event_name: 'Stop' }).status, 0)
  assert.equal(hook({ cwd: repo, hook_event_name: 'Stop' }).status, 0)
  assert.equal(hook({ session_id: 's3', cwd: moved, hook_event_name: 'Stop' }).status, 0)
  assert.throws(() => eventsFile(moved, home), /missing/)
  assert.deepEqual(readdirSync(work), before)
  assert.ok(!existsSync(join(broken, 'omni')))
  assert.ok(!readFileSync(join(repo, '.git', 'omni', 'events.jsonl'), 'utf8').includes('"s2"'))
})
