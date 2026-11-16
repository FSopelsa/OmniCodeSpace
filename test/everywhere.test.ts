import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { ownerOf, readState, skip, turnOff, turnOn } from '../server/everywhere.ts'
import { git } from '../server/git.ts'

const work = mkdtempSync(join(tmpdir(), 'omni-everywhere-'))
const repo = join(work, 'shop')

async function makeRepo(dir: string) {
  mkdirSync(dir)
  await git(dir, 'init', '-b', 'main')
  await git(dir, 'config', '--local', 'user.name', 'Test')
  await git(dir, 'config', '--local', 'user.email', 'test@example.com')
  await git(dir, 'config', '--local', 'commit.gpgsign', 'false')
}

before(() => makeRepo(repo))
// The retries cover the timed-out commit's signer script, which can outlive its test for a moment.
after(() => rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 }))

test('reads the owner from GitHub URLs only', () => {
  assert.equal(ownerOf('https://github.com/FSopelsa/OmniCodeSpace.git'), 'FSopelsa')
  assert.equal(ownerOf('git@github.com:Loamasa/us-mobile.git'), 'Loamasa')
  assert.equal(ownerOf('ssh://git@github.com/FSopelsa/x'), 'FSopelsa')
  assert.equal(ownerOf('ssh://git@github.com:22/FSopelsa/x'), 'FSopelsa')
  assert.equal(ownerOf('https://gitlab.com/FSopelsa/x.git'), '')
  // github.com must be the host, not part of another host or of a path.
  assert.equal(ownerOf('https://notgithub.com/FSopelsa/x.git'), '')
  assert.equal(ownerOf('https://github.com.evil.example/FSopelsa/x'), '')
  assert.equal(ownerOf('https://evil.example/github.com/FSopelsa/x'), '')
})

test('without an origin, the first remote decides whose repo it is', async () => {
  const other = join(work, 'upstream-only')
  await makeRepo(other)
  await git(other, 'remote', 'add', 'upstream', 'https://github.com/FSopelsa/shop.git')
  assert.equal((await readState(other, 'FSopelsa')).own, true)
  await git(other, 'remote', 'set-url', 'upstream', 'git@github.com:Loamasa/shop.git')
  assert.equal((await readState(other, 'FSopelsa')).own, false)
})

test('a repo is on, off or skipped, and whose it is', async () => {
  // fresh repo, no remotes
  assert.deepEqual(await readState(repo, 'FSopelsa'), { state: 'off', own: true })
  await git(repo, 'remote', 'add', 'origin', 'https://github.com/fsopelsa/shop.git')
  assert.equal((await readState(repo, 'FSopelsa')).own, true) // case ignored
  await git(repo, 'remote', 'set-url', 'origin', 'git@github.com:Loamasa/shop.git')
  assert.equal((await readState(repo, 'FSopelsa')).own, false)
  await git(repo, 'config', '--local', 'omni.skip', 'true')
  assert.equal((await readState(repo)).state, 'skipped')
  await git(repo, 'config', '--local', 'alias.omni', '!node x')
  assert.equal((await readState(repo)).state, 'on') // on wins over skipped
})

const commitCount = (dir: string) => git(dir, 'rev-list', '--count', 'HEAD').then(Number)

test('turn on commits only the notes, including new files, in a repo with no commits yet', async () => {
  const dir = join(work, 'unborn')
  await makeRepo(dir)
  writeFileSync(join(dir, 'other.txt'), 'mine')
  const done = await turnOn(dir)
  assert.equal(done.committed, true)
  assert.equal(done.reason, '')
  assert.deepEqual((await git(dir, 'log', '-1', '--name-only', '--format=')).split('\n').sort(), ['AGENTS.md', 'CLAUDE.md'])
  assert.match(await git(dir, 'log', '-1', '--format=%B'), /^Agent: OmniCodeSpace$/m)
  assert.equal(await git(dir, 'status', '--porcelain'), '?? other.txt')
  assert.equal(await git(dir, 'config', '--local', 'omni.orders'), 'true')
  assert.equal((await readState(dir)).state, 'on')
})

test('turn on leaves the notes uncommitted when you had edits in them', async () => {
  const dir = join(work, 'edited')
  await makeRepo(dir)
  writeFileSync(join(dir, 'AGENTS.md'), '# Mine\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-m', 'first')
  writeFileSync(join(dir, 'AGENTS.md'), '# Mine\n\nedited\n')
  const done = await turnOn(dir)
  assert.equal(done.committed, false)
  assert.match(done.reason, /uncommitted changes of yours/)
  assert.equal(await commitCount(dir), 1)
})

// Signing is the one step of a commit that these repos can make fail or stall without a hook.
async function signWith(dir: string, script: string) {
  const file = join(work, `signer-${dir.split(/[\\/]/).pop()}`)
  writeFileSync(file, `#!/bin/sh\n${script}\n`)
  chmodSync(file, 0o755)
  await git(dir, 'config', '--local', 'gpg.program', file)
  await git(dir, 'config', '--local', 'commit.gpgsign', 'true')
}

test('turn on commits even when the repo has a failing pre-commit hook', async () => {
  const dir = join(work, 'hooked')
  await makeRepo(dir)
  const hooks = join(work, 'failing-hooks')
  mkdirSync(hooks)
  writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(hooks, 'pre-commit'), 0o755)
  await git(dir, 'config', '--local', 'core.hooksPath', hooks)
  assert.equal((await turnOn(dir)).committed, true)
})

test('turn on reports a failing commit and keeps the repo on', async () => {
  const dir = join(work, 'unsigned')
  await makeRepo(dir)
  await signWith(dir, 'exit 1')
  // Makes git print a line-ending warning first, as it does on Windows, so the reason must skip it.
  await git(dir, 'config', '--local', 'core.autocrlf', 'true')
  const done = await turnOn(dir)
  assert.equal(done.committed, false)
  assert.match(done.reason, /^git commit failed: (error|fatal): /)
  assert.doesNotMatch(done.reason, /warning|Command failed/)
  assert.equal((await readState(dir)).state, 'on')
})

test('turn on says so when the commit takes too long', async () => {
  const dir = join(work, 'slow')
  await makeRepo(dir)
  await signWith(dir, 'sleep 3')
  const done = await turnOn(dir, 500)
  assert.equal(done.committed, false)
  assert.match(done.reason, /timed out after 0\.5 s.*index\.lock/)
  assert.doesNotMatch(done.reason, /Command failed/)
})

test('turn on leaves the notes uncommitted on a detached HEAD', async () => {
  const dir = join(work, 'detached')
  await makeRepo(dir)
  await git(dir, 'commit', '--allow-empty', '-m', 'first')
  await git(dir, 'checkout', '--detach')
  const done = await turnOn(dir)
  assert.equal(done.committed, false)
  assert.match(done.reason, /detached/)
  assert.equal(await commitCount(dir), 1)
})

test('turn off commits the removal and is remembered as skipped', async () => {
  const dir = join(work, 'off')
  await makeRepo(dir)
  await turnOn(dir)
  const done = await turnOff(dir)
  assert.equal(done.committed, true)
  assert.equal(await git(dir, 'log', '-1', '--format=%s'), 'Turn off OmniCodeSpace')
  assert.deepEqual((await git(dir, 'log', '-1', '--name-only', '--format=')).split('\n').sort(), ['AGENTS.md', 'CLAUDE.md'])
  assert.equal(await git(dir, 'status', '--porcelain'), '')
  assert.deepEqual(await readState(dir), { state: 'skipped', own: true })
})

test('turn on clears a skip', async () => {
  const dir = join(work, 'unskip')
  await makeRepo(dir)
  await skip(dir)
  assert.equal((await readState(dir)).state, 'skipped')
  await turnOn(dir)
  assert.equal((await readState(dir)).state, 'on')
})
