import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { git } from '../server/git.ts'
import { draftProfile, editProjectTodo, project, projectList, saveProject, todoLists } from '../server/project.ts'

Object.assign(process.env, { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' })
const root = mkdtempSync(join(tmpdir(), 'omni-project-'))
after(() => rmSync(root, { recursive: true, force: true }))

test('profile, tree and committed snapshot stay consistent', async () => {
  await git(root, 'init', '-q', '-b', 'main')
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src/app.ts'), 'export const x = 1\n')
  writeFileSync(join(root, 'TODO.md'), '## Now\n1. [ ] First\n2. [ ] Second\n')
  await git(root, 'add', '.')
  await git(root, 'commit', '-q', '-m', 'Initial')
  let view = await project(root)
  assert.equal(view.tree.find((entry) => entry.name === 'src')?.count, 1)
  assert.equal(view.lists[0].items[0].ordered, true)
  view = await saveProject(root, { title: 'Project', subtitle: 'Build', status: 'Early', summary: 'A plan', usp: 'Simple', revision: view.revision })
  assert.equal(view.title, 'Project')
  await assert.rejects(saveProject(root, { title: 'Other', subtitle: '', status: '', summary: '', usp: '', revision: '' }), (error: any) => error.status === 409)
  assert.equal((await project(root, true)).exists, false)
  await git(root, 'add', '.omni/project.md')
  await git(root, 'commit', '-q', '-m', 'Profile')
  assert.equal((await project(root, true)).title, 'Project')
  writeFileSync(join(root, 'staged.txt'), 'staged\n')
  await git(root, 'add', 'staged.txt')
  assert.equal((await project(root, true)).tree.some((entry) => entry.name === 'staged.txt'), false)
  writeFileSync(join(root, '.omni/project.md'), readFileSync(join(root, '.omni/project.md'), 'utf8').replace('Project', 'Changed'))
  assert.equal((await project(root, true)).title, 'Project')
  const withNotes = readFileSync(join(root, '.omni/project.md'), 'utf8') + '\n## Notes\nKeep this section.\n'
  writeFileSync(join(root, '.omni/project.md'), withNotes)
  const current = await project(root)
  await saveProject(root, { title: 'Edited', subtitle: '', status: '', summary: 'Updated', usp: '', revision: current.revision })
  assert.match(readFileSync(join(root, '.omni/project.md'), 'utf8'), /## Notes\nKeep this section\./)
})

test('project list edits reject stale revision and preserve section order', async () => {
  const initial = projectList('## Now\n1. [ ] First\n2. [ ] Second\n', '', 'General', true)
  assert.equal(initial.sections[0].title, 'Now')
  const changed = await editProjectTodo(root, { op: 'move', line: 1, expect: 'First', to: 2, revision: initial.revision })
  assert.deepEqual(changed.lists[0].items.map((item) => item.text), ['Second', 'First'])
  await assert.rejects(editProjectTodo(root, { op: 'move', line: 1, expect: 'First', to: 2, revision: initial.revision }), (error: any) => error.status === 409)
})

test('branch lane shows changed occurrences from a linked worktree', async () => {
  writeFileSync(join(root, 'TODO.md'), '## Now\n- [ ] Same\n- [ ] Same\n')
  await git(root, 'add', 'TODO.md')
  await git(root, 'commit', '-q', '-m', 'General duplicates')
  const branch = join(root, 'branch')
  await git(root, 'worktree', 'add', '-q', '-b', 'feature', branch)
  writeFileSync(join(branch, 'TODO.md'), '## Now\n- [ ] Same\n- [ ] Same\n- [ ] Same\n- [ ] Extra\n')
  const view = await project(root)
  const lane = view.lists.find((list) => list.ref === 'refs/heads/feature')!
  // The To-do tab gets the same lists as the Projects view.
  assert.deepEqual(await todoLists(root), view.lists)
  assert.equal(lane.writable, false)
  assert.deepEqual(lane.items.map((item) => item.text), ['Same', 'Extra'])
  await assert.rejects(editProjectTodo(root, { branch: lane.ref, revision: lane.revision, op: 'add', text: 'Bad' }), /read-only/)
  const collect = { op: 'collect', source: lane.ref, sourceRevision: lane.revision, revision: view.lists[0].revision }
  await assert.rejects(editProjectTodo(root, { ...collect, sourceRevision: '' }), /changed/)
  const updated = await editProjectTodo(branch, collect)
  assert.equal(updated.lists.length, 1)
  assert.match(readFileSync(join(root, 'TODO.md'), 'utf8'), /## Branch: feature\n- \[ \] Same\n- \[ \] Extra/)
  const feature = await editProjectTodo(branch, { revision: updated.lists[0].revision, op: 'add', text: 'Later', newSection: 'Search' })
  assert.equal(feature.lists[0].sections.at(-1)?.title, 'Search')
  assert.match(readFileSync(join(root, 'TODO.md'), 'utf8'), /## Search\n- \[ \] Later/)
  assert.doesNotMatch(readFileSync(join(branch, 'TODO.md'), 'utf8'), /Later|## Branch:/)
  await assert.rejects(editProjectTodo(branch, collect), /changed/)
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
  const lists = await todoLists(dir)
  assert.deepEqual(lists.map((list) => list.label), ['main', 'side'])
  // Old and Long are as the branch found them, so its copies are stale. Open was done on the branch, which is news.
  assert.deepEqual(lists[1].items.map((item) => [item.text, item.done]), [['Open', true], ['New', false]])
})

test('the first to-do added to a repo without TODO.md creates it', async () => {
  const fresh = join(root, 'fresh')
  mkdirSync(fresh)
  await git(fresh, 'init', '-q', '-b', 'main')
  await git(fresh, 'commit', '-q', '--allow-empty', '-m', 'Initial')
  const [general] = await todoLists(fresh)
  await editProjectTodo(fresh, { revision: general.revision, op: 'add', text: 'First' })
  assert.match(readFileSync(join(fresh, 'TODO.md'), 'utf8'), /- \[ \] First/)
})

test('a drafted profile is copied from the run worktree unless the checkout changed or the agent left it alone', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'omni-draft-'))
  const worktree = `${repo}-run`
  after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(worktree, { recursive: true, force: true }) })
  await git(repo, 'init', '-q', '-b', 'main')
  mkdirSync(join(repo, '.omni'))
  writeFileSync(join(repo, '.omni/project.md'), '---\ntitle: "Old"\n---\n\n## Summary\nOld summary\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-q', '-m', 'Initial')
  const base = await git(repo, 'rev-parse', 'HEAD')
  await git(repo, 'worktree', 'add', '-q', '-b', 'omni/draft', worktree)
  const run = { status: 'finished', worktree, base }
  const draft = '---\ntitle: "Shop"\nsubtitle: "Sells things"\nstatus: "Early"\n---\n\n## Summary\nA small shop.\n\n## USP\nFast.\n\n## More information\n- [README](README.md): setup\n\n## Key files\n- `src/app.ts`: entry point\n'

  // Left alone by the agent: the checkout's unsaved edit stays.
  writeFileSync(join(repo, '.omni/project.md'), '---\ntitle: "Mine"\n---\n')
  await (await draftProfile(repo))(run)
  assert.equal((await project(repo)).title, 'Mine')

  // Drafted: the fields land in the checkout.
  const end = await draftProfile(repo)
  writeFileSync(join(worktree, '.omni/project.md'), draft)
  await end({ ...run, status: 'failed' })
  assert.equal((await project(repo)).title, 'Mine')
  await end(run)
  const view = await project(repo)
  assert.deepEqual([view.title, view.subtitle, view.status, view.summary, view.usp, view.more, view.files], ['Shop', 'Sells things', 'Early', 'A small shop.', 'Fast.', '- [README](README.md): setup', '- `src/app.ts`: entry point'])
  // A save that leaves the extra sections out keeps them.
  await saveProject(repo, { title: 'Shop', subtitle: '', status: 'Active', summary: 'A small shop.', usp: 'Fast.', revision: view.revision })
  assert.equal((await project(repo)).files, '- `src/app.ts`: entry point')

  // Edited in the checkout during the run: nothing is overwritten and the error says where the draft is.
  const stale = await draftProfile(repo)
  writeFileSync(join(repo, '.omni/project.md'), '---\ntitle: "Edited"\n---\n')
  await assert.rejects(stale(run), /stays in the run's folder: Project profile changed/)
  assert.equal((await project(repo)).title, 'Edited')
})
