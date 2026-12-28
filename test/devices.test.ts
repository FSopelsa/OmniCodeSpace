import assert from 'node:assert/strict'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { deviceName, devices, forgetDevice, nameDevice, report } from '../server/devices.ts'
import { git, rev } from '../server/git.ts'

// Also what a report must never show: git prefers these over any configured name.
Object.assign(process.env, { GIT_AUTHOR_NAME: 'Private Person', GIT_AUTHOR_EMAIL: 'private@example.com', GIT_COMMITTER_NAME: 'Private Person', GIT_COMMITTER_EMAIL: 'private@example.com' })
const root = mkdtempSync(join(tmpdir(), 'omni-devices-'))
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

const commit = (repo: string, subject: string, ...args: string[]) => git(repo, 'commit', '-q', '--allow-empty', '-m', subject, ...args)
const log = (name: string) => `refs/omni/status/${name}`

// A bare remote and two clones of it, on main with one commit.
async function pair(named = true) {
  const dir = mkdtempSync(join(root, 'pair-'))
  const [remote, desktop, laptop] = ['remote.git', 'desktop', 'laptop'].map((n) => join(dir, n))
  await git(dir, 'init', '-q', '--bare', '-b', 'main', remote)
  await git(dir, 'init', '-q', '-b', 'main', desktop)
  await git(desktop, 'remote', 'add', 'origin', remote)
  await commit(desktop, 'First')
  await git(desktop, 'push', '-q', '-u', 'origin', 'main')
  await git(dir, 'clone', '-q', remote, laptop)
  if (named) {
    await nameDevice(desktop, 'Desktop')
    await nameDevice(laptop, 'Laptop')
    await report(desktop, 'app')
    await report(laptop, 'app')
  }
  return { remote, desktop, laptop }
}
async function seen(repo: string, name: string) {
  const { devices: all, error } = await devices(repo, true)
  assert.equal(error, '')
  const device = all.find((d) => d.name === name)
  assert.ok(device, `${name} is listed`)
  return device
}

// Mostly waiting for git, so a few run side by side.
describe('devices', { concurrency: 2 }, () => {
  test('two devices on the newest commit are up to date', async () => {
    const { desktop, laptop } = await pair()
    assert.equal(await deviceName(laptop), 'Laptop')
    for (const repo of [desktop, laptop]) {
      const d = await seen(repo, 'Laptop')
      assert.equal(d.self, repo === laptop)
      assert.equal(d.target, 'origin/main')
      assert.equal(d.behind, 0)
      assert.equal(d.report.unpushed, 0)
      assert.deepEqual(d.missing, [])
      assert.deepEqual(d.others, [{ name: 'Desktop', behind: 0, unpushed: 0 }])
    }
  })

  test('a device that has not pulled is behind GitHub, with the titles it lacks', async () => {
    const { desktop, laptop } = await pair()
    await commit(desktop, 'Add cart')
    await commit(desktop, 'Add checkout')
    await git(desktop, 'push', '-q')
    await report(desktop, 'app')
    const d = await seen(laptop, 'Laptop')
    assert.equal(d.behind, 2)
    assert.deepEqual(d.missing, ['Add checkout', 'Add cart'])
    assert.deepEqual(d.others, [{ name: 'Desktop', behind: 2, unpushed: 0 }])
  })

  test('unpushed commits are counted but never named', async () => {
    const { desktop, laptop } = await pair()
    await commit(desktop, 'Secret plan')
    await report(desktop, 'commit')
    const other = await seen(laptop, 'Desktop')
    assert.equal(other.report.unpushed, 1)
    assert.equal(other.behind, 0)
    assert.deepEqual((await seen(laptop, 'Laptop')).others, [{ name: 'Desktop', behind: 1, unpushed: 1 }])
    assert.doesNotMatch(await git(laptop, 'log', '--format=%B', 'refs/omni/devices/Desktop'), /Secret/)
  })

  test('a push counts without a new report, once the commits are fetched', async () => {
    const { desktop, laptop } = await pair()
    await commit(desktop, 'Add cart')
    await report(desktop, 'commit')
    await git(desktop, 'push', '-q')
    assert.equal((await seen(laptop, 'Desktop')).report.unpushed, 0)
  })

  test('a device can be behind and have unpushed commits', async () => {
    const { desktop, laptop } = await pair()
    await commit(desktop, 'Add cart')
    await git(desktop, 'push', '-q')
    await commit(laptop, 'Add search')
    await report(laptop, 'commit')
    const d = await seen(laptop, 'Laptop')
    assert.equal(d.behind, 1)
    assert.equal(d.report.unpushed, 1)
  })

  test('a report made offline is sent by the next one', async () => {
    const { remote, desktop } = await pair()
    const sent = await rev(remote, log('Desktop'))
    renameSync(remote, `${remote}.away`)
    await commit(desktop, 'Add cart')
    await report(desktop, 'commit')
    assert.notEqual((await devices(desktop, true)).error, '')
    renameSync(`${remote}.away`, remote)
    assert.equal(await rev(remote, log('Desktop')), sent)
    await report(desktop, 'pull')
    assert.equal(await rev(remote, log('Desktop')), await rev(desktop, log('Desktop')))
    assert.notEqual(await rev(remote, log('Desktop')), sent)
  })

  test('nothing is recorded when nothing changed', async () => {
    const { desktop } = await pair()
    const before = await rev(desktop, log('Desktop'))
    await report(desktop, 'pull')
    assert.equal(await rev(desktop, log('Desktop')), before)
  })

  test('two reports at once keep one unbroken log', async () => {
    const { desktop, remote } = await pair()
    await commit(desktop, 'Add cart')
    await Promise.all([report(desktop, 'commit'), report(desktop, 'app')])
    assert.equal(await git(desktop, 'rev-list', '--count', log('Desktop')), '2')
    assert.equal(await rev(remote, log('Desktop')), await rev(desktop, log('Desktop')))
  })

  test('a commit made during a report never gives a mixed or outdated log', async () => {
    const { desktop } = await pair()
    const work: Promise<unknown>[] = []
    for (let i = 0; i < 8; i++) {
      work.push(report(desktop, 'app'))
      await sleep(i * 15)
      await commit(desktop, `Commit ${i}`)
      work.push(report(desktop, 'commit'))
    }
    await Promise.all(work)
    const entries = (await git(desktop, 'log', '--format=%B', log('Desktop'))).split('\n').filter(Boolean).map((l) => JSON.parse(l))
    for (const e of entries) assert.equal(e.unpushed, Number(await git(desktop, 'rev-list', '--count', `origin/main..${e.head}`)))
    // Newest first, and history only grows here, so the counts only go down.
    assert.deepEqual(entries.map((e) => e.unpushed), entries.map((e) => e.unpushed).toSorted((a, b) => b - a))
    assert.equal(entries[0].head, await rev(desktop, 'HEAD'))
    // Reports that overtook each other on the way to GitHub leave no error behind.
    await report(desktop, 'app')
    assert.equal((await devices(desktop, true)).error, '')
  })

  test('a name another device uses is refused, unless replaced', async () => {
    const { remote, desktop, laptop } = await pair(false)
    await nameDevice(desktop, 'Desktop')
    await report(desktop, 'app')
    const first = await rev(remote, log('Desktop'))
    for (const name of ['Desktop', 'desktop']) await assert.rejects(nameDevice(laptop, name), /That name is already used by another device\. Choose another\./)
    assert.equal(await deviceName(laptop), '')
    assert.equal(await rev(remote, log('Desktop')), first)

    await nameDevice(laptop, 'Desktop', true)
    await report(laptop, 'app')
    assert.equal(await git(remote, 'merge-base', '--is-ancestor', first, log('Desktop')), '')
    assert.notEqual(await rev(remote, log('Desktop')), first)
    // The one that lost its name is told, and can't overwrite the new owner's log or delete it.
    const taken = await rev(remote, log('Desktop'))
    await commit(desktop, 'Add cart')
    await report(desktop, 'commit')
    assert.match((await devices(desktop, true)).error, /Another device now uses the name Desktop/)
    await forgetDevice(desktop)
    assert.equal(await rev(remote, log('Desktop')), taken)
  })

  test('bad names are refused', async () => {
    const { desktop } = await pair(false)
    for (const name of ['', '-x', 'a b', 'a/b', 'x'.repeat(31), '../x']) await assert.rejects(nameDevice(desktop, name), /letters, digits and dashes/)
  })

  test('a new name replaces the old one', async () => {
    const { remote, desktop } = await pair()
    await nameDevice(desktop, 'Tower')
    await report(desktop, 'app')
    assert.equal(await rev(remote, log('Desktop')), '')
    assert.notEqual(await rev(remote, log('Tower')), '')
  })

  // Writes a report by hand onto the remote, as another version of the app or anyone with push access could.
  async function forge(repo: string, name: string, message: string) {
    const sha = await git(repo, 'commit-tree', `${await rev(repo, 'HEAD')}^{tree}`, '-m', message)
    await git(repo, 'push', '-q', 'origin', `${sha}:${log(name)}`)
  }
  const unknown = { id: 'x', branch: 'main', head: 'a'.repeat(40), base: 'b'.repeat(40), unpushed: 0, event: 'app', at: '2026-12-28T10:00:00Z' }

  test('a commit this clone does not have counts as unknown', async () => {
    const { desktop } = await pair()
    await forge(desktop, 'Tablet', JSON.stringify(unknown))
    const d = await seen(desktop, 'Tablet')
    assert.equal(d.behind, null)
    assert.deepEqual(d.others.map((o) => o.behind), [null, null])
    assert.equal((await seen(desktop, 'Desktop')).others.find((o) => o.name === 'Tablet')?.behind, null)
  })

  test('a pushed commit this clone never fetched counts as unknown, not up to date', async () => {
    const { remote, desktop, laptop } = await pair()
    await commit(desktop, 'Elsewhere')
    await git(desktop, 'push', '-q', 'origin', 'HEAD:refs/heads/other')
    await report(desktop, 'app')
    await git(remote, 'branch', '-q', '-D', 'other')
    const d = await seen(laptop, 'Desktop')
    assert.equal(d.behind, null)
    assert.deepEqual(d.others, [{ name: 'Laptop', behind: null, unpushed: 0 }])
    assert.equal((await seen(laptop, 'Laptop')).others[0].behind, null)
  })

  test('a device can take its name back', async () => {
    const { remote, desktop, laptop } = await pair()
    await nameDevice(laptop, 'Desktop', true)
    await report(laptop, 'app')
    await nameDevice(desktop, 'Desktop', true)
    await report(desktop, 'app')
    assert.equal(await rev(remote, log('Desktop')), await rev(desktop, log('Desktop')))
    assert.equal((await devices(desktop, true)).error, '')
  })

  test('a malformed report is skipped', async () => {
    const { desktop } = await pair()
    await forge(desktop, 'A', 'not json')
    await forge(desktop, 'B', JSON.stringify({ ...unknown, head: '--output=x' }))
    await forge(desktop, 'C', JSON.stringify({ ...unknown, unpushed: '1' }))
    await forge(desktop, 'D', 'null')
    assert.deepEqual((await devices(desktop, true)).devices.map((d) => d.name), ['Desktop', 'Laptop'])
  })

  test('a branch that is not on GitHub, or no branch, compares with main', async () => {
    const { desktop, laptop } = await pair()
    await git(desktop, 'switch', '-q', '-c', 'cart')
    await commit(desktop, 'Add cart')
    await report(desktop, 'commit')
    const branch = await seen(laptop, 'Desktop')
    assert.equal(branch.target, 'origin/main')
    assert.equal(branch.report.branch, 'cart')
    assert.equal(branch.report.unpushed, 1)
    await git(desktop, 'switch', '-q', '--detach')
    await report(desktop, 'app')
    const detached = await seen(laptop, 'Desktop')
    assert.equal(detached.target, 'origin/main')
    assert.equal(detached.report.branch, '')
  })

  test('a report holds no name, email or file', async () => {
    const { remote, desktop } = await pair()
    writeFileSync(join(desktop, 'private.txt'), 'x')
    await report(desktop, 'app')
    const raw = await git(remote, 'cat-file', 'commit', log('Desktop'))
    assert.doesNotMatch(raw, /private/i)
    assert.match(raw, /^author OmniCodeSpace <omni@localhost>/m)
    assert.match(raw, /^committer OmniCodeSpace <omni@localhost>/m)
    assert.equal(await git(remote, 'ls-tree', '-r', log('Desktop')), '')
  })

  test('a linked worktree reports the main checkout', async () => {
    const { desktop } = await pair()
    const before = await rev(desktop, log('Desktop'))
    const tree = join(desktop, '..', 'tree')
    await git(desktop, 'worktree', 'add', '-q', '-b', 'side', tree)
    await commit(tree, 'Side work')
    await report(tree, 'commit')
    assert.equal(await rev(desktop, log('Desktop')), before)
  })

  test('forgetting removes only this device, and the others stop listing it', async () => {
    const { remote, desktop, laptop } = await pair()
    await seen(laptop, 'Desktop')
    assert.equal(await forgetDevice(desktop), true)
    assert.equal(await deviceName(desktop), '')
    assert.equal(await rev(desktop, log('Desktop')), '')
    assert.equal(await rev(remote, log('Desktop')), '')
    assert.notEqual(await rev(remote, log('Laptop')), '')
    assert.deepEqual((await devices(laptop, true)).devices.map((d) => d.name), ['Laptop'])
  })

  test('forgetting offline still forgets here, and says the report remains', async () => {
    const { remote, desktop } = await pair()
    renameSync(remote, `${remote}.away`)
    assert.equal(await forgetDevice(desktop), false)
    assert.equal(await deviceName(desktop), '')
    assert.equal(await rev(desktop, log('Desktop')), '')
  })

  test('checking the devices leaves branches, files and FETCH_HEAD alone', async () => {
    const { desktop, laptop } = await pair()
    await commit(desktop, 'Add cart')
    await git(desktop, 'push', '-q')
    const before = await rev(laptop, 'HEAD')
    await devices(laptop, true)
    assert.equal(await rev(laptop, 'HEAD'), before)
    assert.equal(await rev(laptop, 'FETCH_HEAD'), '')
  })

  test('without a name, or without a remote, nothing is fetched or recorded', async () => {
    const { desktop } = await pair(false)
    await report(desktop, 'app')
    assert.deepEqual(await devices(desktop, true), { name: '', error: '', devices: [] })
    assert.equal(await git(desktop, 'for-each-ref', 'refs/omni'), '')
    await git(desktop, 'remote', 'remove', 'origin')
    await assert.rejects(nameDevice(desktop, 'Desktop'), /no GitHub remote named origin/)
  })
})
