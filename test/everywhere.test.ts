import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { ownerOf, readState } from '../server/everywhere.ts'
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
after(() => rmSync(work, { recursive: true, force: true }))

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
