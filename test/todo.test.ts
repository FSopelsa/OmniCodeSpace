import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { catchup, git, markSeen } from '../server/git.ts'
import { applyChange, changeTodo, codeTodos, readTodo, shareState, shareTodo } from '../server/todo.ts'
import { commentTask, pickedTask } from '../src/project-tasks.ts'

test('Projects follows a unique task across unrelated edits, never a different task on its old line', () => {
  const task = { section: 'Now', line: 1, text: 'Read logs', done: false, ordered: false }
  const other = { ...task, section: 'Later', line: 3 }
  const list = { ref: '', label: 'main', revision: 'a', items: [task, other] }
  const picked = { list, task }
  const shifted = { ...task, line: 2, ordered: true, position: 1 }
  const next = { ...list, revision: 'b', items: [{ ...task, text: 'New' }, shifted, other] }
  assert.equal(pickedTask(next, picked), shifted)
  assert.equal(pickedTask({ ...next, items: [other] }, picked), undefined)
  assert.equal(pickedTask({ ...next, ref: 'refs/heads/topic' }, picked), undefined)
  assert.equal(pickedTask({ ...next, label: 'master' }, picked), undefined)
  const duplicates = { ...list, items: [task, shifted] }
  assert.equal(pickedTask(duplicates, picked), task)
  assert.equal(pickedTask({ ...duplicates, revision: 'b' }, picked), undefined)
  assert.equal(pickedTask(next, { list: duplicates, task }), undefined)
})

test('a code comment becomes one task with a source location and fits the list even when long', () => {
  const comment = { file: 'app.ts', line: 42, tag: 'FIXME', text: 'retry   on timeout' }
  const text = commentTask(comment)
  assert.equal(text, 'app.ts:42 FIXME — retry on timeout')
  assert.equal(applyChange('## Later\n', { op: 'add', text }), '- [ ] ' + text + '\n## Later\n')
  const long = commentTask({ ...comment, text: 'x'.repeat(280) + '🚀'.repeat(20) })
  assert.equal(long, 'app.ts:42 FIXME — ' + 'x'.repeat(280) + '…')
  assert.ok(applyChange('', { op: 'add', text: long }).includes(long))
})

test('only Suggested headings ignore case and surrounding spaces when adding tasks', () => {
  const file = '##   SuGgEsTeD  \n- [ ] One\n## Later\n'
  assert.equal(applyChange(file, { op: 'add', newSection: 'suggested', text: 'Two' }), file.replace('## Later', '- [ ] Two\n## Later'))
  assert.match(applyChange(file, { op: 'add', newSection: 'later', text: 'Two' }), /## later\n- \[ \] Two/)
})

test('moving an existing task keeps its state, headings, numbering and line endings', () => {
  const file = '## A\r\n1. [x] Done\r\n2. [ ] Next\r\n## B\r\n1. [ ] First\r\n'
  const moved = applyChange(file, { op: 'relocate', line: 1, section: 'B' })
  assert.equal(moved, '## A\r\n1. [ ] Next\r\n## B\r\n1. [ ] First\r\n2. [x] Done\r\n')
  assert.throws(() => applyChange(file, { op: 'add', newSection: 'Bad\n## Heading', text: 'Task' }), /single line/)
})

test('ordered section stays numbered through add, move and remove', () => {
  const first = '## Now\r\n- [ ] A\r\n- [ ] B\r\n## Later\r\n- [ ] C\r\n'
  const ordered = applyChange(first, { op: 'add', section: 'Now', text: 'D', ordered: true })
  assert.match(ordered, /1\. \[ \] A\r\n2\. \[ \] B\r\n3\. \[ \] D/)
  const added = applyChange(ordered, { op: 'add', section: 'Now', text: 'E' })
  assert.match(added, /4\. \[ \] E\r\n## Later\r\n- \[ \] C/)
  const moved = applyChange(added, { op: 'move', line: 1, to: 2 })
  assert.match(moved, /1\. \[ \] B\r\n2\. \[ \] A/)
  const removed = applyChange(moved, { op: 'remove', line: 1 })
  assert.match(removed, /1\. \[ \] A\r\n2\. \[ \] D\r\n3\. \[ \] E\r\n## Later\r\n- \[ \] C/)
})

Object.assign(process.env, { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' })
const root = mkdtempSync(join(tmpdir(), 'omni-todo-'))
after(() => rmSync(root, { recursive: true, force: true }))
// Built from parts, so scanning OmniCodeSpace itself doesn't list these fixtures.
const TAG = 'TO' + 'DO'
const FIX = 'FIX' + 'ME'

test('edits change one line and keep the rest of the file', () => {
  const file = '# Shop\r\n\r\nNotes stay.\r\n\r\n- [ ] Fix login\r\n- [x] Add cart\r\n\r\nMore notes.\r\n'
  const added = applyChange(file, { op: 'add', text: '  Write\n the   docs ' })
  assert.equal(added, '# Shop\r\n\r\nNotes stay.\r\n\r\n- [ ] Fix login\r\n- [x] Add cart\r\n- [ ] Write the docs\r\n\r\nMore notes.\r\n')
  const ticked = applyChange(added, { op: 'toggle', line: 4 })
  assert.match(ticked, /- \[x\] Fix login\r\n/)
  assert.match(applyChange(ticked, { op: 'toggle', line: 5 }), /- \[ \] Add cart\r\n/)
  assert.equal(applyChange(ticked, { op: 'remove', line: 6 }), file.replace('[ ] Fix', '[x] Fix'))

  assert.equal(applyChange('', { op: 'add', text: 'First' }), '# To-do\n\n- [ ] First\n')
  assert.equal(applyChange('# Plans\n', { op: 'add', text: 'First' }), '# Plans\n\n- [ ] First\n')
})

test('edits refuse a stale line and empty or long text', () => {
  const file = '- [ ] One\n- [ ] Two\n'
  assert.throws(() => applyChange(file, { op: 'remove', line: 2 }), (e: any) => e.status === 409)
  assert.throws(() => applyChange(file, { op: 'toggle', line: '0' }), (e: any) => e.status === 409)
  assert.throws(() => applyChange(file, { op: 'add', text: '   ' }), /Write what needs doing/)
  assert.throws(() => applyChange(file, { op: 'add', text: 'x'.repeat(301) }), /under 300/)
  assert.throws(() => applyChange(file, { op: 'rename', line: 0 }), /add, toggle or remove/)
})

const shop = join(root, 'shop')
const remote = join(root, 'remote.git')

test('code comments are found, and prose, headings and the list itself are not', async () => {
  await git(root, 'init', '-q', '-b', 'main', shop)
  writeFileSync(join(shop, 'app.ts'), `const ${TAG}_A = 1 // ${TAG}: check a\r\n/* ${FIX}(felix) the leak */\nconst ${TAG}S = 2\n`)
  writeFileSync(join(shop, 'run.py'), `# ${TAG} retry on timeout\nprint("${TAG}")\n`)
  writeFileSync(join(shop, 'README.md'), `## ${TAG}\n\nWe keep a ${TAG} list.\n<!-- ${TAG}: screenshots -->\n`)
  writeFileSync(join(shop, 'TODO.md'), `- [ ] Fix login // ${TAG}: not this\n`)
  await git(shop, 'add', '.')
  await git(shop, 'commit', '-q', '-m', 'First')
  assert.deepEqual(await codeTodos(shop), [
    { file: 'README.md', line: 4, tag: TAG, text: 'screenshots' },
    { file: 'app.ts', line: 1, tag: TAG, text: 'check a' },
    { file: 'app.ts', line: 2, tag: FIX, text: 'the leak' },
    { file: 'run.py', line: 1, tag: TAG, text: 'retry on timeout' },
  ])
})

async function change(repo: string, body: object) {
  const { revision } = (await readTodo(repo)).lists[0]
  await changeTodo(repo, { ...body, revision })
}

test('sharing commits only the list and pushes it, and says what is in the way', async () => {
  writeFileSync(join(shop, 'app.ts'), 'staged but not shared\n')
  await git(shop, 'add', 'app.ts')
  await change(shop, { op: 'add', text: 'Ship it' })
  let view = await readTodo(shop)
  assert.deepEqual(view.lists[0].items.map((i) => i.text), ['Fix login // ' + TAG + ': not this', 'Ship it'])
  assert.equal(view.share!.changed, true)
  assert.equal(view.share!.remote, false)

  // With no remote, a commit is all there is to do.
  await shareTodo(shop)
  assert.equal((await readTodo(shop)).share!.changed, false)
  assert.equal(await git(shop, 'log', '-1', '--format=%s'), 'Update TODO.md')
  assert.equal(await git(shop, 'status', '--porcelain'), 'M  app.ts')

  await git(root, 'init', '-q', '--bare', remote)
  await git(shop, 'remote', 'add', 'origin', remote)
  await change(shop, { op: 'add', text: 'Tell the team' })
  await assert.rejects(shareTodo(shop), /isn't on a remote yet, so push it once yourself: git push -u origin main/)
  await change(shop, { op: 'remove', line: 2 })
  await git(shop, 'commit', '-q', '-m', 'Not yet', '--', 'TODO.md')
  await git(shop, 'push', '-q', '-u', 'origin', 'main')
  await change(shop, { op: 'toggle', line: 1 })
  view = await readTodo(shop)
  assert.equal(view.share!.upstream, 'origin/main')
  await shareTodo(shop)
  view = await readTodo(shop)
  assert.deepEqual(view.share, { changed: false, upstream: 'origin/main', ahead: 0, unpushed: false, incoming: false, remote: true, branch: 'main' })
  assert.match(await git(remote, 'show', 'main:TODO.md'), /- \[x\] Ship it/)
})

test('only fetched changes to the shared file trigger an incoming warning, even on diverged branches', async () => {
  const origin = join(root, 'incoming-source')
  const local = join(root, 'incoming-local')
  await git(root, 'init', '-q', '-b', 'main', origin)
  const commit = async (repo: string, file: string, text: string) => {
    writeFileSync(join(repo, file), text)
    await git(repo, 'add', file)
    await git(repo, 'commit', '-qm', 'Update ' + file)
  }
  await commit(origin, 'TODO.md', '- [ ] Initial\n')
  await git(root, 'clone', '-q', origin, local)
  await commit(local, 'TODO.md', '- [ ] Local\n')
  await commit(origin, 'notes.txt', 'Unrelated')
  await git(local, 'fetch', '-q')
  assert.equal((await shareState(local)).incoming, false)
  await commit(origin, 'TODO.md', '- [ ] Incoming\n')
  assert.equal((await shareState(local)).incoming, false)
  await git(local, 'fetch', '-q')
  const share = (await readTodo(local)).share!
  assert.equal(share.incoming, true)
  assert.equal(share.unpushed, true)
  assert.equal(share.ahead, 1)
  assert.equal(readFileSync(join(local, 'TODO.md'), 'utf8'), '- [ ] Local\n')
  await commit(origin, 'TODO.md', '- [ ] Local\n')
  await git(local, 'fetch', '-q')
  assert.equal((await shareState(local)).incoming, false)
})

test('a returning agent hears what changed on the list', async () => {
  await markSeen(shop, 'tester')
  await change(shop, { op: 'add', text: 'Add search' })
  await change(shop, { op: 'remove', line: 0 })
  await git(shop, 'commit', '-q', '-m', 'Plan search', '--', 'TODO.md')
  const { text } = await catchup(shop, 'tester')
  assert.match(text, /## To-do changes in TODO\.md\nOthers wrote these too\.\n```diff\n-- \[ \] Fix login.*\n\+- \[ \] Add search\n```/)
  assert.equal(readFileSync(join(shop, 'TODO.md'), 'utf8'), '- [x] Ship it\n- [ ] Add search\n')
})

test('shared list changes use the whole revision and preserve section order', async () => {
  const repo = join(root, 'ordered')
  await git(root, 'init', '-q', '-b', 'main', repo)
  writeFileSync(join(repo, 'TODO.md'), '## Now\n1. [ ] First\n2. [ ] Second\n## Later\n')
  const shared = async () => (await readTodo(repo)).lists[0]
  const initial = await shared()
  assert.equal(initial.sections[0].title, 'Now')
  assert.equal(initial.items[0].ordered, true)
  const move = { op: 'move', line: 1, to: 2, revision: initial.revision }
  await changeTodo(repo, move)
  assert.deepEqual((await shared()).items.map((item) => item.text), ['Second', 'First'])
  await assert.rejects(changeTodo(repo, move), { status: 409, message: 'TODO.md changed. Reload the list.' })
  await change(repo, { op: 'edit', line: 2, text: 'Renamed' })
  await change(repo, { op: 'toggle', line: 2 })
  await change(repo, { op: 'relocate', line: 2, section: 'Later' })
  await change(repo, { op: 'order', section: 'Later', ordered: true })
  assert.deepEqual((await shared()).items[1], { line: 3, text: 'Renamed', done: true, section: 'Later', ordered: true, position: 1 })
  await change(repo, { op: 'remove', line: 3 })
  assert.equal((await shared()).items.length, 1)
})

test('0022: a selected section follows its heading after reload and cannot resurrect a deleted heading', async () => {
  const repo = join(root, 'picker')
  await git(root, 'init', '-q', '-b', 'main', repo)
  const file = join(repo, 'TODO.md')
  writeFileSync(file, '## A\n## B\n')
  const section = (await readTodo(repo)).lists[0].sections[1].title
  writeFileSync(file, '## B\n## A\n## B\n')
  const add = { op: 'add', section, text: 'Moved' }
  await change(repo, add)
  assert.equal(readFileSync(file, 'utf8'), '## B\n- [ ] Moved\n## A\n## B\n')
  assert.deepEqual((await readTodo(repo)).lists[0].sections.map((s) => s.title), ['B', 'A'])
  writeFileSync(file, '## A\n')
  await assert.rejects(change(repo, add), { status: 409, message: 'That section changed. Reload the list.' })
  await assert.rejects(change(repo, { ...add, newSection: section }), { status: 409 })
  await change(repo, { op: 'add', newSection: section, text: 'New' })
  assert.equal(readFileSync(file, 'utf8'), '## A\n\n## B\n- [ ] New\n')
})

test('snapshot shows only the committed list and labels detached HEAD', async () => {
  const repo = join(root, 'snapshot')
  await git(root, 'init', '-q', '-b', 'feature', repo)
  writeFileSync(join(repo, 'TODO.md'), '- [ ] Committed\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-qm', 'Initial')
  await git(repo, 'worktree', 'add', '-qb', 'side', join(root, 'side'))
  writeFileSync(join(repo, 'TODO.md'), '- [ ] Local\n')
  const view = await readTodo(repo, { snapshot: true })
  assert.equal(view.share, null)
  assert.deepEqual(view.code, await codeTodos(repo))
  assert.equal(view.lists.length, 1)
  const [list] = view.lists
  assert.equal(list.label, 'feature')
  assert.equal(list.writable, false)
  assert.equal(list.heading, '')
  assert.ok(!('targets' in list))
  assert.equal(list.items[0].text, 'Committed')
  await git(repo, 'switch', '--detach')
  assert.equal((await readTodo(repo, { snapshot: true })).lists[0].label, 'HEAD')
})

test('branch list shows changed occurrences from a linked worktree', async () => {
  await git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'TODO.md'), '## Now\n- [ ] Same\n- [ ] Same\n')
  await git(root, 'add', 'TODO.md')
  await git(root, 'commit', '-q', '-m', 'General duplicates')
  const branch = join(root, 'branch')
  await git(root, 'worktree', 'add', '-q', '-b', 'feature', branch)
  writeFileSync(join(branch, 'TODO.md'), '## Now\n- [ ] Same\n- [ ] Same\n- [ ] Same\n- [ ] Extra\n')
  const view = await readTodo(root)
  const source = view.lists.find((list) => list.ref === 'refs/heads/feature')!
  assert.equal(source.heading, 'Branch: feature')
  assert.deepEqual(view.lists[0].targets, ['Branch: feature'])
  const hidden = await readTodo(root, { hide: ['feature'] })
  assert.equal(hidden.lists.length, 1)
  assert.deepEqual(hidden.lists[0].targets, [])
  assert.equal(source.writable, false)
  assert.deepEqual(source.items.map((item) => item.text), ['Same', 'Extra'])
  const collect = { op: 'collect', source: source.ref, sourceRevision: source.revision, revision: view.lists[0].revision }
  await assert.rejects(changeTodo(root, { ...collect, sourceRevision: '' }), /changed/)
  await changeTodo(branch, collect)
  const updated = await readTodo(root)
  assert.equal(updated.lists[0].sections.at(-1)?.ref, source.ref)
  assert.deepEqual(updated.lists[0].targets, [])
  assert.equal(updated.lists.length, 1)
  assert.match(readFileSync(join(root, 'TODO.md'), 'utf8'), /## Branch: feature\n- \[ \] Same\n- \[ \] Extra/)
  await changeTodo(branch, { revision: updated.lists[0].revision, op: 'add', text: 'Later', newSection: 'Search' })
  assert.equal((await readTodo(branch)).lists[0].sections.at(-1)?.title, 'Search')
  assert.match(readFileSync(join(root, 'TODO.md'), 'utf8'), /## Search\n- \[ \] Later/)
  assert.doesNotMatch(readFileSync(join(branch, 'TODO.md'), 'utf8'), /Later|## Branch:/)
  await assert.rejects(changeTodo(branch, collect), /changed/)
})

test('collect keeps the remote heading and start ref', async () => {
  const repo = join(root, 'remote-source')
  await git(root, 'init', '-q', '-b', 'main', repo)
  await git(repo, 'commit', '-q', '--allow-empty', '-m', 'Initial')
  await git(repo, 'switch', '-qc', 'feature')
  writeFileSync(join(repo, 'TODO.md'), '- [ ] Remote work\n')
  await git(repo, 'add', 'TODO.md')
  await git(repo, 'commit', '-qm', 'Remote task')
  await git(repo, 'update-ref', 'refs/remotes/origin/feature', 'HEAD')
  await git(repo, 'switch', '-q', 'main')
  const { lists } = await readTodo(repo, { hide: ['feature'] })
  const [, remote] = lists
  assert.equal(remote.heading, 'Remote: origin/feature')
  await changeTodo(repo, { op: 'collect', source: remote.ref, sourceRevision: remote.revision, revision: lists[0].revision })
  const [shared] = (await readTodo(repo)).lists
  assert.equal(shared.sections[0].ref, 'refs/remotes/origin/feature')
  assert.equal(shared.items[0].section, 'Remote: origin/feature')
})

test('a branch list shows only what the branch changed, so merged worktrees and stale copies drop out', async () => {
  const dir = join(root, 'stale')
  mkdirSync(dir)
  await git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'TODO.md'), '- [ ] Old\n- [ ] Open\n- [ ] Long\n')
  await git(dir, 'add', 'TODO.md')
  await git(dir, 'commit', '-q', '-m', 'Tasks')
  await git(dir, 'worktree', 'add', '-q', '-b', 'merged', join(dir, 'merged'))
  await git(dir, 'worktree', 'add', '-q', '-b', 'side', join(dir, 'side'))
  writeFileSync(join(dir, 'side', 'TODO.md'), '- [ ] Old\n- [x] Open\n- [ ] Long\n- [ ] New\n')
  await git(join(dir, 'side'), 'commit', '-q', '-a', '-m', 'Side work')
  writeFileSync(join(dir, 'TODO.md'), '- [x] Old\n- [ ] Open\n- [ ] Long, reworded here\n')
  await git(dir, 'commit', '-q', '-a', '-m', 'Done here')
  const lists = (await readTodo(dir)).lists
  assert.deepEqual(lists.map((list) => list.label), ['main', 'side'])
  // Old and Long are as the branch found them, so its copies are stale. Open was done on the branch, which is news.
  assert.deepEqual(lists[1].items.map((item) => [item.text, item.done]), [['Open', true], ['New', false]])
})

test('the first to-do added to a repo without TODO.md creates it', async () => {
  const fresh = join(root, 'fresh')
  mkdirSync(fresh)
  await git(fresh, 'init', '-q', '-b', 'main')
  await git(fresh, 'commit', '-q', '--allow-empty', '-m', 'Initial')
  const [shared] = (await readTodo(fresh)).lists
  await changeTodo(fresh, { revision: shared.revision, op: 'add', text: 'First' })
  assert.match(readFileSync(join(fresh, 'TODO.md'), 'utf8'), /- \[ \] First/)
})
