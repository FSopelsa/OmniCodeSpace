import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, describe, test } from 'node:test'
import { deviceName, devices, turnOffDevice, turnOnDevice } from '../server/devices.ts'
import { disable, enable } from '../server/enable.ts'
import { git, rev } from '../server/git.ts'

Object.assign(process.env, { GIT_AUTHOR_NAME: 'Private Person', GIT_AUTHOR_EMAIL: 'private@example.com', GIT_COMMITTER_NAME: 'Private Person', GIT_COMMITTER_EMAIL: 'private@example.com' })
const CLI = join(import.meta.dirname, '..', 'server', 'cli.ts')
const root = mkdtempSync(join(tmpdir(), 'omni-device-hooks-'))
// A background report can still hold a file for a moment.
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }))

const commit = (repo: string, subject: string, ...args: string[]) => git(repo, 'commit', '-q', '--allow-empty', '-m', subject, ...args)
const body = (repo: string, ref = 'HEAD') => git(repo, 'log', '-1', '--format=%B', ref)
const hook = (repo: string, name: string) => join(repo, '.git', 'hooks', name)
const log = 'refs/omni/status/Desktop'

async function clones() {
  const dir = mkdtempSync(join(root, 'pair-'))
  const [remote, desktop, laptop] = ['remote.git', 'desktop', 'laptop'].map((n) => join(dir, n))
  await git(dir, 'init', '-q', '--bare', '-b', 'main', remote)
  await git(dir, 'init', '-q', '-b', 'main', desktop)
  await git(desktop, 'remote', 'add', 'origin', remote)
  await commit(desktop, 'First')
  await git(desktop, 'push', '-q', '-u', 'origin', 'main')
  await git(dir, 'clone', '-q', remote, laptop)
  return { remote, desktop, laptop }
}
// Reports run in the background, so wait for the remote to have one about this commit. Generous, because the full suite keeps every core busy.
async function reported(remote: string, name: string, head: string) {
  for (const end = Date.now() + 90_000; Date.now() < end; await sleep(200)) {
    const text = await git(remote, 'log', '-1', '--format=%B', `refs/omni/status/${name}`).catch(() => '')
    if (text && JSON.parse(text).head === head) return JSON.parse(text)
  }
  assert.fail(`no report about ${head} arrived`)
}

describe('device hooks', { concurrency: 2 }, () => {
  test('a commit names its device beside the other trailers, and is reported', async () => {
    const { remote, desktop } = await clones()
    await turnOnDevice(desktop, 'Desktop')
    await commit(desktop, 'Add cart', '-m', 'Agent: Claude Code\nWhy: a reason')
    assert.equal(await body(desktop), 'Add cart\n\nAgent: Claude Code\nWhy: a reason\nDevice: Desktop')
    assert.equal((await reported(remote, 'Desktop', await rev(desktop, 'HEAD'))).event, 'commit')
    // Through a real hook, which hands down git's own author settings.
    assert.doesNotMatch(await git(remote, 'cat-file', 'commit', log), /private/i)
  })

  test('a divider line in the message does not misplace the device', async () => {
    const { desktop } = await clones()
    await turnOnDevice(desktop, 'Desktop')
    await commit(desktop, 'Add cart', '-m', 'Before\n---\nAfter')
    assert.equal(await body(desktop), 'Add cart\n\nBefore\n---\nAfter\n\nDevice: Desktop')
  })

  test('an amended commit keeps the device it was made on', async () => {
    const { desktop } = await clones()
    await turnOnDevice(desktop, 'Desktop')
    await commit(desktop, 'Add cart', '-m', 'Device: Laptop')
    await git(desktop, 'commit', '-q', '--allow-empty', '--amend', '--no-edit')
    assert.equal(await body(desktop), 'Add cart\n\nDevice: Laptop')
  })

  test('closing the editor without a message still cancels the commit', async () => {
    const { desktop } = await clones()
    await turnOnDevice(desktop, 'Desktop')
    const head = await rev(desktop, 'HEAD')
    writeFileSync(join(desktop, 'a.txt'), 'a\n')
    await git(desktop, 'add', '.')
    for (const args of [[], ['-v']]) await assert.rejects(git(desktop, '-c', 'core.editor=true', 'commit', ...args), /empty commit message/)
    assert.equal(await rev(desktop, 'HEAD'), head)
    // With a message, the diff that -v adds below it doesn't get in the way.
    await git(desktop, '-c', 'core.editor=true', 'commit', '-v', '-e', '-m', 'Add a')
    assert.equal(await body(desktop), 'Add a\n\nDevice: Desktop')
  })

  test('closing the editor cancels a signed-off or template commit too', async () => {
    const { desktop } = await clones()
    await turnOnDevice(desktop, 'Desktop')
    const head = await rev(desktop, 'HEAD')
    writeFileSync(join(desktop, 'a.txt'), 'a\n')
    await git(desktop, 'add', '.')
    for (const args of [['-s'], ['-s', '-v']]) await assert.rejects(git(desktop, '-c', 'core.editor=true', 'commit', ...args), /empty commit message/)
    const template = join(desktop, '..', 'template.txt')
    writeFileSync(template, 'Subject\n\n# Say why\nWhy:\n')
    await git(desktop, 'config', 'commit.template', template)
    for (const args of [[], ['-s']]) await assert.rejects(git(desktop, '-c', 'core.editor=true', 'commit', ...args), /did not edit the message/)
    assert.equal(await rev(desktop, 'HEAD'), head)
    await git(desktop, 'commit', '-q', '-s', '-m', 'Add a')
    assert.match(await body(desktop), /^Add a\n\nSigned-off-by: .*\nDevice: Desktop$/)
  })

  test('rebased and cherry-picked commits made elsewhere do not gain this device', async () => {
    const { remote, desktop } = await clones()
    await git(desktop, 'switch', '-q', '-c', 'cloud')
    for (const n of ['one', 'two']) {
      writeFileSync(join(desktop, `${n}.txt`), n)
      await git(desktop, 'add', '.')
      await commit(desktop, n)
    }
    await git(desktop, 'switch', '-q', 'main')
    await commit(desktop, 'Move main on')
    await turnOnDevice(desktop, 'Desktop')
    await git(desktop, 'cherry-pick', 'cloud~1')
    assert.equal(await body(desktop), 'one')
    await git(desktop, 'reset', '-q', '--hard', 'HEAD~1')
    await git(desktop, 'switch', '-q', 'cloud')
    await git(desktop, 'rebase', '-q', 'main')
    assert.equal(await body(desktop), 'two')
    assert.equal(await body(desktop, 'HEAD~1'), 'one')
    assert.equal((await reported(remote, 'Desktop', await rev(desktop, 'HEAD'))).event, 'rebase')
  })

  test('a pull is reported as a pull, and a local merge as a merge', async () => {
    const { remote, desktop, laptop } = await clones()
    await turnOnDevice(laptop, 'Laptop')
    await commit(desktop, 'Add cart')
    await git(desktop, 'push', '-q')
    await git(laptop, 'pull', '-q')
    const report = await reported(remote, 'Laptop', await rev(desktop, 'HEAD'))
    assert.deepEqual([report.event, report.unpushed], ['pull', 0])
    await git(laptop, 'branch', 'side')
    await git(laptop, 'switch', '-q', 'side')
    await git(laptop, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--allow-empty', '-m', 'Side')
    await git(laptop, 'switch', '-q', 'main')
    await git(laptop, 'merge', '-q', 'side')
    assert.equal((await reported(remote, 'Laptop', await rev(laptop, 'HEAD'))).event, 'merge')
  })

  test('a commit in a linked worktree is labelled, but the device stays where its main checkout is', async () => {
    const { remote, desktop } = await clones()
    await turnOnDevice(desktop, 'Desktop')
    const tree = join(desktop, '..', 'tree')
    await git(desktop, 'worktree', 'add', '-q', '-b', 'side', tree)
    await commit(tree, 'Side work')
    assert.match(await body(tree), /^Device: Desktop$/m)
    // Its own report follows the worktree's, so by then a wrong one would show.
    await commit(desktop, 'Main work')
    await reported(remote, 'Desktop', await rev(desktop, 'HEAD'))
    const reports = (await git(remote, 'log', '--format=%B', log)).split('\n').filter(Boolean).map((l) => JSON.parse(l))
    assert.deepEqual(reports.map((r) => r.branch), ['main', 'main'])
  })

  test("another tool's hook keeps running, and is restored exactly", async () => {
    const { remote, desktop, laptop } = await clones()
    const theirs = '#!/bin/sh\necho "é ran" > merged.txt\nexit 0\n'
    writeFileSync(hook(laptop, 'post-merge'), theirs)
    chmodSync(hook(laptop, 'post-merge'), 0o755)
    await turnOnDevice(laptop, 'Laptop')
    await turnOnDevice(laptop, 'Laptop')
    assert.equal(readFileSync(hook(laptop, 'post-merge'), 'utf8').split('>>> omni device >>>').length, 2)
    await commit(desktop, 'Add cart')
    await git(desktop, 'push', '-q')
    await git(laptop, 'pull', '-q')
    assert.equal(readFileSync(join(laptop, 'merged.txt'), 'utf8'), 'é ran\n')
    // Theirs exits early, and ours still reported.
    await reported(remote, 'Laptop', await rev(desktop, 'HEAD'))
    assert.equal(await turnOffDevice(laptop), true)
    assert.equal(readFileSync(hook(laptop, 'post-merge'), 'utf8'), theirs)
    for (const name of ['post-commit', 'post-rewrite', 'commit-msg']) assert.equal(existsSync(hook(laptop, name)), false, name)
    assert.equal(await deviceName(laptop), '')
  })

  test('git works as before when the report cannot run', async () => {
    const { remote, desktop } = await clones()
    await turnOnDevice(desktop, 'Desktop')
    renameSync(remote, `${remote}.away`)
    await commit(desktop, 'Offline')
    const file = hook(desktop, 'post-commit')
    writeFileSync(file, readFileSync(file, 'utf8').replace('cli.ts', 'gone.ts'))
    const done = spawnSync('git', ['-C', desktop, 'commit', '-q', '--allow-empty', '-m', 'No Omni'], { encoding: 'utf8' })
    assert.deepEqual([done.status, done.stdout, done.stderr], [0, '', ''])
  })

  test('a project with its own hooks folder, or a hook that is no shell script, is left alone', async () => {
    const { desktop } = await clones()
    const config = join(desktop, '.git', 'config')
    await git(desktop, 'config', 'core.hooksPath', '.husky')
    const before = readFileSync(config, 'utf8')
    await assert.rejects(turnOnDevice(desktop, 'Desktop'), /This project uses its own hooks folder, so Omni left it alone\./)
    assert.equal(readFileSync(config, 'utf8'), before)
    await git(desktop, 'config', '--unset', 'core.hooksPath')
    writeFileSync(hook(desktop, 'commit-msg'), '#!/usr/bin/env python\nprint(1)\n')
    await assert.rejects(turnOnDevice(desktop, 'Desktop'), /commit-msg hook isn't a shell script/)
    assert.equal(await deviceName(desktop), '')
    assert.equal(existsSync(hook(desktop, 'post-commit')), false)
  })

  test('the command turns it on, and disable turns it off', async () => {
    const { remote, desktop, laptop } = await clones()
    const omni = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })
    assert.equal(omni('device', '--repo', desktop).status, 2)
    assert.equal(omni('report', '--event', 'nonsense', '--repo', desktop).status, 2)
    const on = omni('device', 'Desktop', '--repo', desktop)
    assert.equal(on.status, 0, on.stderr)
    assert.match(on.stdout, /Desktop/)
    assert.equal(omni('device', 'Desktop', '--repo', laptop).status, 1)
    assert.equal(omni('device', 'Desktop', '--replace', '--repo', laptop).status, 0)
    assert.deepEqual((await devices(laptop, true)).devices.map((d) => d.name), ['Desktop'])

    await enable(laptop)
    assert.ok((await disable(laptop)).changed.includes('device Desktop'))
    assert.equal(await rev(remote, log), '')
    assert.equal(existsSync(hook(laptop, 'commit-msg')), false)
    assert.deepEqual((await disable(laptop)).changed, [])
  })

  test('disable without GitHub finishes here and says what is left', async () => {
    const { remote, desktop } = await clones()
    await turnOnDevice(desktop, 'Desktop')
    renameSync(remote, `${remote}.away`)
    const { changed } = await disable(desktop)
    assert.ok(changed.includes("device Desktop (GitHub couldn't be reached, so its last report is still there)"), changed.join())
    assert.equal(await git(desktop, 'for-each-ref', 'refs/omni'), '')
  })
})
