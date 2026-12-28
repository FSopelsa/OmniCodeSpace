import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { after, test } from 'node:test'
import { git } from '../server/git.ts'
import { overlaps } from '../server/overlaps.ts'
import { readClaude } from '../server/sessions.ts'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'omni-overlaps-')))
after(() => rmSync(root, { recursive: true, force: true }))
const ident = ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false']

// A chat's log, read the way the Roster reads it, so editedFiles knows what it edited.
async function chat(id: string, cwd: string, files: string[], parent?: string, timestamp = new Date().toISOString()) {
  const file = join(root, 'logs', `${id}.jsonl`)
  const content = files.map((file_path) => ({ type: 'tool_use', name: 'Edit', input: { file_path } }))
  writeFileSync(file, JSON.stringify({ type: 'assistant', sessionId: id, cwd, timestamp, message: { id, content } }) + '\n')
  return { ...(await readClaude(file)), ...(parent && { parent }) }
}

test('a file changed in two worktrees, or by two chats in one, is an overlap', async () => {
  const repo = join(root, 'shop')
  const side = join(root, 'shop.worktrees', 'side')
  mkdirSync(repo, { recursive: true })
  mkdirSync(join(root, 'logs'))
  await git(repo, 'init', '-q', '-b', 'main')
  for (const name of ['a.txt', 'b.txt', 'c.txt', 'old.txt']) writeFileSync(join(repo, name), `${name}\n`)
  await git(repo, 'add', '.')
  await git(repo, ...ident, 'commit', '-q', '-m', 'First')
  await git(repo, 'worktree', 'add', '-q', '-b', 'side', side)

  // side commits a change to a.txt and renames old.txt. main changes a.txt, b.txt and c.txt without committing.
  writeFileSync(join(side, 'a.txt'), 'side\n')
  await git(side, 'mv', 'old.txt', 'new.txt')
  await git(side, ...ident, 'commit', '-q', '-am', 'Side work')
  for (const name of ['a.txt', 'b.txt', 'c.txt']) writeFileSync(join(repo, name), 'main\n')

  const sessions = [
    await chat('one', repo, [join(repo, 'a.txt'), join(repo, 'b.txt'), join(repo, 'c.txt')]),
    // A subagent's edit counts for the chat that started it, so c.txt has one chat, not two.
    await chat('agent-x', repo, [join(repo, 'c.txt')], 'one'),
    await chat('two', repo, [join(repo, 'b.txt')]),
    // An edit from before main's last commit is already committed, so it can't mix with one's edit to c.txt.
    await chat('early', repo, [join(repo, 'c.txt')], undefined, new Date(Date.now() - 3_600_000).toISOString()),
    await chat('three', side, [join(side, 'a.txt')]),
  ]
  const found = await overlaps(repo, sessions)
  const tidy = found.map((o) => ({ file: o.file, places: o.places.map((p) => [p.branch, p.chats]) }))
  assert.deepEqual(tidy, [
    { file: 'a.txt', places: [['main', ['one']], ['side', ['three']]] },
    { file: 'b.txt', places: [['main', ['one', 'two']]] },
  ])

  // main committing its work doesn't end it: side still meets main's a.txt at the merge. b.txt and c.txt now meet nothing.
  await git(repo, ...ident, 'commit', '-q', '-am', 'Main work')
  const shape = async () => (await overlaps(repo, [])).map((o) => ({ file: o.file, places: o.places.map((p) => [p.branch, basename(p.path)]) }))
  assert.deepEqual(await shape(), [{ file: 'a.txt', places: [['main', 'shop'], ['side', 'side']] }])

  // With main checked out nowhere, it is still a place, with no folder.
  await git(repo, 'switch', '-q', '-c', 'other')
  assert.deepEqual(await shape(), [{ file: 'a.txt', places: [['main', ''], ['side', 'side']] }])

  // Merging side into main settles it.
  await git(repo, 'switch', '-q', 'main')
  await git(repo, ...ident, 'merge', '-q', '-X', 'ours', 'side')
  assert.deepEqual(await shape(), [])
})
